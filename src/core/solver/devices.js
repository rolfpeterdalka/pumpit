// Stateful devices (specification section 7). After each hydraulic convergence the solver reviews the
// device states; if any changes, the network is solved again. A link opts in by carrying a `device`
// object provided by its junction type:
//   device.initial(lk)                          → initial state
//   device.resume(lk, state)                    → optional: the state to start from when one is given (the state of the
//                                                 step before, in the time simulation); without it, the given state
//   device.configure(lk, state)                 → sets the link mode for that state
//   device.review(lk, sol, states, next, env)   → writes the next state into `next`
//   device.anyway                               → optional: reviewed also after a solution that did not converge (check
//                                                 valves, whose closing can be what lets it converge)
//   device.trial(lk)                            → optional: the state it is tried in when it closes off a part whose
//                                                 pressures are not known (solver.js), or null
//   device.states(lk)                           → optional: the states it may take, those tried one device at a time
//                                                 when the states found leave a part cut off or do not converge
//                                                 (solver.js)
// The state of a device is kept under the id of its junction, or under lk.stateKey when the link has one (a pipe with an
// end above the liquid of a reservoir: 'P' + its id, src/core/solver/network.js).
(function (root) {
  const PumpIt = root.PumpIt;

  const keyOf = (lk) => (lk.stateKey !== undefined ? lk.stateKey : lk.jid);

  // given: states to start from (opts.states of the solver), by key
  function initialStates(prep, given) {
    const st = {};
    for (const lk of prep.links) {
      if (!lk.device) continue;
      const k = keyOf(lk), s = given ? given[k] : undefined;
      st[k] = s === undefined ? lk.device.initial(lk) : lk.device.resume ? lk.device.resume(lk, s) : s;
    }
    return st;
  }

  function configure(prep, st) {
    for (const lk of prep.links) if (lk.device) lk.device.configure(lk, st[keyOf(lk)]);
  }

  // anyway: only the devices reviewed after a solution that did not converge, and only those open, which may close: the
  // pressures of such a solution cannot tell whether a closed one would open. Two pumps in parallel with their check
  // valves, against more than the head they give at no flow, where no reverse flow balances it, did not converge with
  // either of them running, and the review of the other against those pressures reopened it, so that they took turns
  // and never both shut (own review of 5c9c0b5)
  function review(prep, sol, st, anyway) {
    const next = Object.assign({}, st);
    for (const lk of prep.links) {
      if (!lk.device || lk.isolated || (anyway && (!lk.device.anyway || lk.mode === 'closed'))) continue;
      lk.device.review(lk, sol, st, next, prep.env);
    }
    return next;
  }

  // A check valve (a device reviewed anyway) that closes against a reverse flow changes the pressures the others were
  // reviewed against: where one closes, those closed that would open wait for the review of the next solution. Three
  // pumps in parallel with their check valves, against more than the head they give at no flow: the one running backwards
  // shut and the two shut reopened at once, and they took turns, one or two of them running backwards, where all three
  // shut held (own review of 5c9c0b5)
  function closingsFirst(prep, st, next) {
    const changed = (lk) => next[keyOf(lk)] !== st[keyOf(lk)];
    if (!prep.links.some((lk) => lk.device && lk.device.anyway && !lk.isolated && lk.mode !== 'closed' && changed(lk))) return next;
    const out = Object.assign({}, next);
    for (const lk of prep.links) if (lk.device && lk.device.anyway && lk.mode === 'closed' && changed(lk)) out[keyOf(lk)] = st[keyOf(lk)];
    return out;
  }

  // the devices, by key, to try in their trial state: those beside a part isolated or without a reference (whose
  // pressures, unknown, leave their review with nothing to compare), or isolated themselves, in another state; failed:
  // those that control (a solution that failed)
  function reopenable(prep, st, failed = false) {
    const out = [];
    const cut = (ix) => prep.nodes[ix].isolated || prep.nodes[ix].noRef;
    for (const lk of prep.links) {
      if (!lk.device || !lk.device.trial || lk.fixedClosed) continue;
      const k = keyOf(lk), s = lk.device.trial(lk);
      if (s && s !== st[k] && (failed ? st[k] === 'control' : lk.isolated || cut(lk.a) || cut(lk.b))) out.push([k, s]);
    }
    return out;
  }

  // the other states of the devices beside a part isolated or without a reference, or isolated themselves (failed: and
  // of those that control and those reviewed after a solution that did not converge, check valves, a solution that
  // failed: two pumps in series with their check valves, against more than the head they give together, gave a singular
  // system with both running, which no review follows, own review of 5c9c0b5; turns: and of those keys, the devices that
  // took turns in a cycle;
  // cutOnly: only the devices beside a part without a reference): [key, state] pairs, one device at a time, from the
  // states st. After states that failed or took turns, a check valve (a device reviewed anyway) closed comes first: three
  // pumps in parallel with their check valves, against more than the head they give at no flow, took turns, one of them
  // running backwards and the other two reopened by its review, and the trials that reopened a pump spent the iterations
  // of the search before the one that shut the third (own review of 5c9c0b5)
  function alternatives(prep, st, failed = false, turns = null, cutOnly = false) {
    const out = [], first = [];
    const cut = cutOnly ? (ix) => prep.nodes[ix].noRef : (ix) => prep.nodes[ix].isolated || prep.nodes[ix].noRef;
    for (const lk of prep.links) {
      if (!lk.device || !lk.device.states || lk.fixedClosed) continue;
      const k = keyOf(lk);
      if (!((lk.isolated && !cutOnly) || cut(lk.a) || cut(lk.b) || (failed && (st[k] === 'control' || lk.device.anyway)) || (turns && turns.includes(String(k))))) continue;
      for (const s of lk.device.states(lk)) {
        if (s === st[k]) continue;
        let closes = false;
        if ((failed || turns) && lk.device.anyway) { const c = Object.assign({}, lk); lk.device.configure(c, s); closes = c.mode === 'closed'; }
        (closes ? first : out).push([k, s]);
      }
    }
    return first.concat(out);
  }

  // A solution kept while other states were tried after it: the network configured and analysed for its states again,
  // and its links numbered as in it. Each Newton numbers the links it solves (isolated ones −1), and the results read the
  // flows by those numbers, so a trial that isolated another part left them pointing at the flows of other links (own
  // review of e5b265d)
  function restore(prep, st, res, opts) {
    configure(prep, st);
    PumpIt.solver.analyze(prep, opts);
    if (!res || !res.L) return;
    for (const l of prep.links) l.idx = -1;
    res.L.forEach((l, i) => { l.idx = i; });
  }

  PumpIt.solver = Object.assign(PumpIt.solver || {}, { initialStates, configure, review, closingsFirst, reopenable, alternatives, restore });
})(typeof window !== 'undefined' ? window : globalThis);
