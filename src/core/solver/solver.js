// Steady-state solver entry point (specification section 7). Pipeline:
//   prepare (network.js) → [configure devices → analyze (connectivity.js) → newton (newton.js) → review devices]
//   repeated until the device states settle → postprocess (results.js)
// Options (all optional): guess (mass flows to start from, by pipe and element), states (device states to start from),
// dropUnsupplied (a part with an imposed flow and no pressure reference is left without flow instead of being an error:
// the time simulation, docs/time-simulation.md), logsDry (the caller logs the pipes that a reservoir connection above
// the liquid closes, as the time simulation does: no warning for them)
(function (root) {
  const PumpIt = root.PumpIt;
  const S = PumpIt.solver;
  const { t } = PumpIt.i18n;

  function run(eff, opts = {}) {
    // R-10 of the 3D views: the calculation starts from a copy without the drawing fields
    eff = PumpIt.model.stripLayout(eff);
    // the atmospheric pressure, in both regimes: an empty or impossible one gives no result (absolute pressures, NPSH)
    if (!(PumpIt.model.patmOf(eff.system) > 0)) return { ok: false, errors: [t('core.solver.badPatm')], warnings: [] };
    // in both regimes: a pipe or junction id given to two objects (the network is built by id)
    const dup = PumpIt.model.duplicateIds({ pipes: eff.pipes, junctions: eff.junctions });
    if (dup.length) return { ok: false, errors: dup.map(PumpIt.model.duplicateText), warnings: [] };
    // compressible mode (gas): a calculation path of its own, chosen by the regime of the model; the incompressible
    // path below does not change (appendix C of the compressible mode specification)
    if (PumpIt.model.isCompressible(eff)) {
      const Gas = PumpIt.gas;
      if (!Gas || !Gas.solveModelGas) return { ok: false, errors: [t('core.gas.unavailable')], warnings: [] };
      return Gas.solveModelGas(eff, opts);
    }
    let prep;
    try { prep = S.prepare(eff); } catch (e) { return { ok: false, errors: [e.message], warnings: [] }; }
    if (prep.errors.length) return { ok: false, errors: prep.errors, warnings: prep.warnings };
    return solveNetwork(prep, opts);
  }

  function solveNetwork(prep, opts) {
    const { env, links, nodes } = prep;
    const rho = env.rho, g = env.g;
    const sol0 = prep.eff.solution;
    // scales: fixed pressures (boundaries and pressure set points), elevation span and pump shutoff heads
    const Pfix = nodes.filter((n) => n.kind !== 'free').map((n) => n.value)
      .concat(links.filter((l) => l.controlMode === 'pDown' || l.controlMode === 'pUp').map((l) => l.value));
    const zs = nodes.map((n) => n.z);
    let shutoff = 0;
    for (const l of links) if (l.Hof) shutoff += Math.abs(rho * g * l.Hof(0));
    const Pmax = Pfix.length ? Math.max(...Pfix) : env.patm, Pmin = Pfix.length ? Math.min(...Pfix) : env.patm;
    const Pscale = Math.max(1e3, Pmax - Pmin + rho * Math.abs(g) * (Math.max(...zs) - Math.min(...zs)) + shutoff);
    let mRef = 0, nP = 0, mFix = 0;
    for (const l of links) {
      if (l.kind === 'pipe') { mRef += rho * l.P.A * l.P.N; nP++; }
      if (l.mode === 'fixedFlow' || l.controlMode === 'fixedFlow') mFix += Math.abs(l.value);
    }
    const Mscale = Math.max(1e-6, (nP ? mRef / nP : 1) + mFix + nodes.reduce((s, n) => s + Math.abs(n.demand), 0));
    const sc = {
      Pscale, Mscale, Pmean: Pfix.length ? Pfix.reduce((a, b) => a + b, 0) / Pfix.length : env.patm,
      tol: sol0.tolRel, maxIter: sol0.maxIter, relax: sol0.relax, adaptive: sol0.adaptive,
    };

    // initial guess: 1 m/s in the reference direction (or the given one / the previous result)
    const guess = { m: new Map(), P: new Map() };
    for (const l of links) {
      let m0;
      if (l.kind === 'pipe') m0 = rho * l.P.A * l.P.N * 1;
      else if (l.kind === 'elem') m0 = rho * l.Pin.A * l.Pin.N * 1;
      else m0 = l.m0; // discharge links bring their own initial guess
      if (l.mode === 'fixedFlow') m0 = l.value;
      guess.m.set(l, m0);
    }
    if (opts.guess) {
      for (const l of links) {
        const v = l.kind === 'pipe' ? opts.guess.pipes?.[l.pid] : l.kind === 'elem' ? opts.guess.elems?.[l.jid] : undefined;
        if (Number.isFinite(v)) guess.m.set(l, v);
      }
    }

    const allHist = [];
    let totalIt = 0;
    // the device states from st0 on, solved and reviewed until they settle
    function settle(st0) {
      let st = st0, res = null, cycling = false, turns = null, pass = 0, solved = st;
      const seen = new Set();
      for (pass = 0; pass < 50; pass++) {
        S.configure(prep, st);
        const errs = S.analyze(prep, opts);
        if (errs.length) return { errs, st };
        seen.add(JSON.stringify(st));
        // a static imposed pressure with the flow coming out of its pipe: P − ½ρV² = value has a second root, the flow
        // driven the other way by the velocity head itself, where the friction and the K of the pipe are below 1 (and none
        // at 1, a singular system). A first solution with that pressure taken as fixed starts the flows in the direction
        // the pressures drive, and so takes the root of that direction, as the water hammer does (§5.4 of
        // docs/water-hammer.md); without one, the guess of 1 m/s in the drawn direction could take either. A guess given
        // (the flows of the step before, in the time simulation) does not replace it: a pressure and a valve changed at
        // once kept the root of the step before, while the cursor and the steady model took the other (review of
        // d581ce0, H1). The device states given are those of both solutions
        if (pass === 0 && nodes.some((nd) => nd.kind === 'fixedStatic' && !nd.isolated)) {
          const first = S.newton(prep, guess, sc, { staticAsFixed: true });
          if (first.ok && first.converged) {
            first.L.forEach((l, k) => guess.m.set(l, first.m[k]));
            first.N.forEach((nd) => guess.P.set(nd, first.P[nd.ix]));
          }
        }
        res = S.newton(prep, guess, sc);
        if (!res.ok) return { error: res.error, hist: res.hist, st };
        solved = st;
        totalIt += res.it;
        allHist.push(...res.hist.map((h) => Object.assign({ pass }, h)));
        if (!res.converged) {
          // a check valve may be what keeps the solution from converging (a pump driven backwards on its curve): those
          // devices are reviewed anyway, and a change of their state solves again
          const next = S.review(prep, res, st, true);
          if (JSON.stringify(next) === JSON.stringify(st) || seen.has(JSON.stringify(next))) break;
          st = next;
          continue;
        }
        const next = S.review(prep, res, st);
        if (JSON.stringify(next) === JSON.stringify(st)) break;
        if (seen.has(JSON.stringify(next))) {
          // the devices that take turns along the cycle: those whose state is not the same in every state from the one it
          // came back to
          const path = [...seen], cycle = path.slice(path.indexOf(JSON.stringify(next))).map((k) => JSON.parse(k));
          turns = Object.keys(next).filter((k) => cycle.some((c) => String(c[k]) !== String(st[k])));
          cycling = true;
          break;
        }
        st = next;
        // reuse the solution as the next guess
        res.L.forEach((l, k) => guess.m.set(l, res.m[k]));
        res.N.forEach((nd) => guess.P.set(nd, res.P[nd.ix]));
      }
      // the passes all taken with the states still changing: the solution is that of the states it was solved with, which
      // the devices show, with a warning (own review of e4658aa: the new states were shown, the old solution reported)
      const exhausted = pass >= 50;
      if (exhausted) st = solved;
      return { res, st, cycling, turns, exhausted, passes: Math.min(pass + 1, 50) };
    }
    let out = settle(S.initialStates(prep, opts.states));
    // A control that cannot be held fails the solution, a singular system or no convergence: a pressure reducing valve
    // whose set pressure no flow reaches past it, the pipe after it too short (item 54 of the review of ba4ac5e). Its
    // control valves in control are tried fully open, and the states settle again; the trial stands when it converges
    if (out.error || (out.res && !out.res.converged)) {
      const ctl = S.reopenable(prep, out.st, true);
      if (ctl.length) {
        const st1 = Object.assign({}, out.st);
        for (const [k, s] of ctl) st1[k] = s;
        const alt = settle(st1);
        if (alt.res && alt.res.ok && alt.res.converged && !alt.cycling && !alt.exhausted) out = alt;
        else if (!out.error && !out.errs) S.restore(prep, out.st, out.res, opts);
      }
    }
    // A device closed (or controlling) beside a part left without a reference or isolated cannot see what is on the
    // other side, whose pressures are not known, so its review kept it so: a check valve past a withdrawal that stopped
    // and came back, two pumps in series with their check valves shut, an empty tank fed again, a flow control valve
    // that would pass less than its set flow before a withdrawal (items 53, 55, 57 and 66 of the review of ba4ac5e). Those
    // devices are tried open, and the states then settle again: the trial stands when its states settle with less of the
    // network isolated, a solution of its own reviews; otherwise the first one does
    const trial = S.reopenable(prep, out.st);
    if (trial.length && !out.error) {
      const isolatedOf = () => prep.nodes.filter((n) => n.isolated || n.noRef).length;
      const before = isolatedOf();
      const st1 = Object.assign({}, out.st);
      for (const [k, s] of trial) st1[k] = s;
      const alt = settle(st1);
      if (alt.res && alt.res.ok && alt.res.converged && !alt.cycling && !alt.exhausted && isolatedOf() < before) out = alt;
      else S.restore(prep, out.st, out.res, opts);
    }
    // Devices that changed together cut a part off: two check valves in series closed at once against a reverse flow that
    // only the other one let through, and the demand between them was left without a supply; a pump with its check valve
    // closed with the reducing valve after it, whose downstream stood above its setting, where the pump runs against the
    // closed valve; a sustaining valve controlling toward a dead end with no flow, where it is closed (own review of
    // e5b265d). The devices beside the part cut off (and, where the states gave a singular system or no convergence, the
    // valves that control: three sustaining valves around a pump took turns, and the states where they ended did not
    // converge) are tried one at a time in each of their other states, from the states that failed, and from those where
    // such a trial failed in turn, breadth first, up to 40 trials and three times the iterations allowed to a solution
    // (a large network that does not converge takes no more than that again): the first that settles, converged, stands.
    // A trial that converged but alternated has the devices that took turns tried the same way, and before the others:
    // two sustaining valves changed together, each the other way, where one of them alone was the solution; six valves
    // whose consistent states were five changes away took the 40 trials (own review of e5b265d)
    if (out.errs || out.error || (out.res && !out.res.converged)) {
      const expanded = new Set(), tried = new Set([JSON.stringify(out.st)]), queue = [out];
      const it0 = totalIt, spent = () => totalIt - it0 > 3 * sc.maxIter;
      let left = 40, found = null;
      while (queue.length && left > 0 && !found && !spent()) {
        const f = queue.shift(), fk = JSON.stringify(f.st);
        if (expanded.has(fk)) continue;
        expanded.add(fk);
        S.configure(prep, f.st);
        const cut = S.analyze(prep, opts).length > 0;
        for (const [k, s] of S.alternatives(prep, f.st, !cut, f.turns)) {
          const st1 = Object.assign({}, f.st, { [k]: s }), key = JSON.stringify(st1);
          if (tried.has(key)) continue;
          tried.add(key);
          if (left-- <= 0 || spent()) break;
          const alt = settle(st1);
          if (alt.res && alt.res.ok && alt.res.converged && !alt.cycling && !alt.exhausted) { found = alt; break; }
          if (alt.st && !expanded.has(JSON.stringify(alt.st))) { if (alt.res && alt.res.ok && alt.res.converged) queue.unshift(alt); else queue.push(alt); }
        }
      }
      if (found) out = found;
      else S.restore(prep, out.st, out.res, opts);
    }
    // a part left without a reference once a pipe could not draw through a dry connection: the solution asked for
    // is impossible, and those pipes say why
    if (out.errs) return { ok: false, errors: out.errs.concat(dryTexts(prep, out.st)), warnings: prep.warnings };
    if (out.error) return { ok: false, errors: [out.error], warnings: prep.warnings, history: out.hist };
    // the network as the solution kept was solved, its links numbered as in it, whatever was tried after it
    S.restore(prep, out.st, out.res, opts);
    return S.postprocess(prep, out.res, out.st, { cycling: out.cycling, exhausted: out.exhausted, passes: out.passes, totalIt, hist: allHist, logsDry: !!opts.logsDry });
  }

  // the texts of the pipes closed by a reservoir connection above the liquid, one per dry end (network.js)
  function dryTexts(prep, st) {
    const out = [];
    for (const l of prep.links) {
      if (!l.dry || st[l.stateKey] !== 'dry') continue;
      if (l.dry.a) out.push(t('core.solver.dryClosed', { id: l.pid, res: l.dry.ja }));
      if (l.dry.b) out.push(t('core.solver.dryClosed', { id: l.pid, res: l.dry.jb }));
    }
    return out;
  }

  PumpIt.solver = Object.assign(PumpIt.solver || {}, { run, solveNetwork });
})(typeof window !== 'undefined' ? window : globalThis);
