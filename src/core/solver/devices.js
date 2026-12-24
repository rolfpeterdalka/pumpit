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

  // anyway: only the devices reviewed after a solution that did not converge
  function review(prep, sol, st, anyway) {
    const next = Object.assign({}, st);
    for (const lk of prep.links) {
      if (!lk.device || lk.isolated || (anyway && !lk.device.anyway)) continue;
      lk.device.review(lk, sol, st, next, prep.env);
    }
    return next;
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
  // of those that control, a solution that failed; turns: and of those keys, the devices that took turns in a cycle):
  // [key, state] pairs, one device at a time, from the states st
  function alternatives(prep, st, failed = false, turns = null) {
    const out = [];
    const cut = (ix) => prep.nodes[ix].isolated || prep.nodes[ix].noRef;
    for (const lk of prep.links) {
      if (!lk.device || !lk.device.states || lk.fixedClosed) continue;
      const k = keyOf(lk);
      if (!(lk.isolated || cut(lk.a) || cut(lk.b) || (failed && st[k] === 'control') || (turns && turns.includes(String(k))))) continue;
      for (const s of lk.device.states(lk)) if (s !== st[k]) out.push([k, s]);
    }
    return out;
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

  PumpIt.solver = Object.assign(PumpIt.solver || {}, { initialStates, configure, review, reopenable, alternatives, restore });
})(typeof window !== 'undefined' ? window : globalThis);
