// Post-processing (specification section 8): turns the converged mass flows and node pressures into pipe,
// junction, pump and valve results and collects the warnings. Junction-type specific results come from the
// type definition: nodeResults (single-node types) or elementResults (two-port types).
(function (root) {
  const PumpIt = root.PumpIt;
  const U = PumpIt.units, M = PumpIt.model;
  const types = PumpIt.junctionTypes;
  const { fmtSI } = PumpIt.solver.util;
  const { t } = PumpIt.i18n;

  function postprocess(prep, res, st, meta) {
    const { env, links, nodes, eff, jNodes } = prep;
    const { rho, g, pv, patm } = env;
    const W = prep.warnings.slice();
    const warn = (level, text, obj) => W.push({ level, text, obj });
    if (!res.converged) warn('critical', t('core.solver.notConverged', { n: eff.solution.maxIter }));
    if (meta.cycling) warn('warning', t('core.solver.cycling'));
    if (meta.exhausted) warn('warning', t('core.solver.statePasses'));
    if (eff.solution.relax <= eff.solution.tolRel * 10) warn('critical', t('core.solver.relaxation'));

    const mOf = (l) => (l.isolated || l.idx < 0 ? 0 : res.m[l.idx]);
    const Pn = (ix) => res.P[ix];
    const rg = rho * g;
    const pipes = {}, junctions = {}, pumps = {}, valves = {};
    const dry = []; // the pipes that a dry end closed

    // ---- pipes
    for (const l of links) {
      if (l.kind !== 'pipe') continue;
      const P = l.P, p = P.p;
      const m = mOf(l);
      const lo = prep.pipeLoss(P, m, P.endK);
      const V = lo.V;
      const dyn = rho * V * V / 2;
      const kdyn = (K) => Math.abs(prep.kTerm(K, P, V));
      // the loss of the end the flow enters: into a dry end (a free jet), at least the kinetic energy of the jet, as
      // pipeLoss takes it, so that the static pressure of the jet is not below that of the gas over the liquid
      const kin = (K, jet) => (jet ? Math.max(kdyn(K), dyn) : kdyn(K));
      const Pa = Pn(l.a), Pb = Pn(l.b);
      const nA = nodes[l.a], nB = nodes[l.b];
      const P0jA = Pa + rho * g * (P.zaEff - P.zUp);
      const P0jB = Pb + rho * g * (P.zbEff - P.zDown);
      const P0in = V >= 0 ? P0jA - kdyn(P.pkA.out) : P0jA + kin(P.pkA.in, P.dryA);
      const P0out = V >= 0 ? P0jB + kin(P.pkB.in, P.dryB) : P0jB - kdyn(P.pkB.out);
      const r = {
        m, Q: m / rho, V, Re: lo.Re, f: lo.f,
        regime: t('core.solver.regime.' + (lo.Re < env.reLam ? 'laminar' : lo.Re > env.reTurb ? 'turbulent' : 'transition')),
        P0in, P0out, Pin: P0in - dyn, Pout: P0out - dyn,
        dP0: P0in - P0out, dPfric: lo.dpF, dPfit: lo.dpK, dPend: lo.dpE, dPgrav: rho * g * (P.zDown - P.zUp),
        zin: P.zUp, zout: P.zDown, L: P.L, Dh: P.Dh, A: P.A, N: P.N, K: P.Ksum, eD: P.fm === 'darcy' ? P.eD : NaN,
        hL: (lo.dpF + lo.dpK + lo.dpE) / rg,
        isolated: !!(l.isolated || (nA.isolated && nB.isolated)), closed: P.closed,
      };
      r.HGLin = r.Pin / rg + r.zin; r.HGLout = r.Pout / rg + r.zout;
      r.EGLin = r.P0in / rg + r.zin; r.EGLout = r.P0out / rg + r.zout;
      if (r.isolated) { for (const k of ['P0in', 'P0out', 'Pin', 'Pout', 'dP0', 'HGLin', 'HGLout', 'EGLin', 'EGLout']) r[k] = NaN; }
      pipes[p.id] = r;
      if (!r.isolated && Number.isFinite(pv)) {
        if (r.Pin < pv) warn('warning', t('core.solver.vaporInlet', { id: p.id }), 'p:' + p.id);
        if (r.Pout < pv) warn('warning', t('core.solver.vaporOutlet', { id: p.id }), 'p:' + p.id);
      }
      if (P.L < Math.abs(P.zDown - P.zUp) - 1e-9) warn('caution', t('core.solver.shortPipe', { id: p.id }), 'p:' + p.id);
      // a pipe end above the liquid of a reservoir (dry): the pipe its rule closed (no warning when the caller logs it, as
      // the time simulation does), or a pipe that still takes liquid out of the tank through it, when the states of the
      // devices did not settle (review of a952425: the warning came with the flow into the tank, the free fall)
      const d = l.dry;
      if (d && st[l.stateKey] === 'dry') {
        dry.push(p.id);
        if (!meta.logsDry) for (const jid of [d.a ? d.ja : null, d.b ? d.jb : null]) if (jid !== null) warn('warning', t('core.solver.dryClosed', { id: p.id, res: jid }), 'p:' + p.id);
      } else if (d) {
        const tol = 1e-9 * rho * P.A * P.N;
        if (d.a && m > tol) warn('warning', t('core.solver.aboveLevel', { id: p.id, res: d.ja }), 'p:' + p.id);
        if (d.b && m < -tol) warn('warning', t('core.solver.aboveLevel', { id: p.id, res: d.jb }), 'p:' + p.id);
      }
    }

    // §5 of the compressible mode: a fluid as light as a gas (ρ < 50 kg/m³) in a pipe past Mach 0.3 (sound speed of an
    // ideal gas, √(k·P/ρ), k of the gas of the model) or with a drop above 10 % of its absolute pressure: that mode
    // would be the right one
    if (rho < 50) {
      const fg = eff.system.fluidGas || {}, lib = PumpIt.fluids.gasById && PumpIt.fluids.gasById(fg.gas);
      const k = lib ? lib.k : fg.k > 1 ? fg.k : 1.4;
      const fast = Object.entries(pipes).filter(([, r]) => {
        if (r.isolated || r.closed) return false;
        const Plo = Math.min(r.Pin, r.Pout), Phi = Math.max(r.Pin, r.Pout);
        return (Plo > 0 && Math.abs(r.V) / Math.sqrt(k * Plo / rho) > 0.3) || (Phi > 0 && (Phi - Plo) / Phi > 0.1);
      }).map(([id]) => 'P' + id);
      if (fast.length) warn('caution', t('core.solver.adviceCompressible', { pipes: fast.join(', ') }));
    }

    const pipeOf = (id) => pipes[id];
    const pipeV = (id) => (pipes[id] ? pipes[id].V : 0);
    // what a junction type sees while it adds its own results; refuse(text): the solution is not valid (an element whose
    // law breaks a rule at the operating point), and the calculation gives that error instead of results
    const refused = [];
    const shared = { prep, env, links, st, mOf, Pn, pipeOf, warn, pumps, valves, refuse: (text) => refused.push(text) };

    // ---- junctions
    for (const j of eff.junctions) {
      const jn = jNodes.get(j.id);
      if (!jn) continue;
      const def = types.get(j.type);
      const z = U.toSI(j.elevation.value, j.elevation.unit, 'length');
      const con = M.pipesAt(eff, j.id);
      if (jn.main) {
        // single-node junction
        const nd = jn.main;
        let inflow = 0, outflow = 0, vin = 0, vout = 0;
        for (const p of con) {
          const r = pipeOf(p.id); if (!r) continue;
          const into = p.down === j.id ? r.m : -r.m; // positive = flows into the junction
          if (into >= 0) { inflow += into; vin = Math.max(vin, Math.abs(r.V)); } else { outflow -= into; vout = Math.max(vout, Math.abs(r.V)); }
        }
        let P0 = Pn(nd.ix);
        // a discharge (an exit valve, a spray) has its pipe on its inside whichever way the liquid goes: its inlet static
        // pressure takes the velocity of that pipe both ways, as in the compressible mode. A flow from outside left it at
        // rest, its stagnation pressure, 9.5 kPa above the end of its pipe, which fired an event (item 13 of the review of
        // 3ceb0df)
        if (links.some((l) => l.kind === 'ext' && l.jid === j.id)) vin = Math.max(vin, vout);
        if (nd.isRes) { P0 = nd.value; vin = vout = 0; } // at the liquid surface, at rest
        const zr = nd.isRes ? nd.z : z;
        const jr = {
          type: j.type, P0in: P0, P0out: P0, Pin: P0 - rho * vin * vin / 2, Pout: P0 - rho * vout * vout / 2,
          m: Math.max(inflow, outflow), net: outflow - inflow, z: zr, isolated: nd.isolated,
        };
        if (def.nodeResults) def.nodeResults(j, jr, Object.assign({ nd, P0, con }, shared));
        jr.HGL = jr.Pin / rg + zr;
        if (nd.isolated) Object.assign(jr, { P0in: NaN, P0out: NaN, Pin: NaN, Pout: NaN, HGL: NaN });
        junctions[j.id] = jr;
        continue;
      }
      // two-port junction
      const el = links.find((l) => l.kind === 'elem' && l.jid === j.id);
      const m = mOf(el);
      const P0in = Pn(jn.in.ix), P0out = Pn(jn.out.ix);
      const Vin = pipeV(jn.pin), Vout = pipeV(jn.pout);
      const dP = P0in - P0out;
      // K: the loss along the flow, referred to the velocity of the pipe the flow comes from (a junction drawn against
      // the flow has the same K as drawn with it; a rise, as that of a pump, stays negative)
      // a flow within the rounding of zero (a closed element: −2·10⁻²⁸ kg/s) has no K: it gave 4.8·10⁶⁰ at the cursor
      // (review of b26d626, TODO)
      const Vup = Math.abs(m) > 1e-9 * (el && el.mref > 0 ? el.mref : 0) ? (m < 0 ? Vout : Vin) : 0;
      const jr = {
        type: j.type, m, Q: m / rho, P0in, P0out, Pin: P0in - rho * Vin * Vin / 2, Pout: P0out - rho * Vout * Vout / 2,
        dP, K: Vup ? (m < 0 ? -dP : dP) / (rho * Vup * Vup / 2) : NaN, z, isolated: jn.in.isolated && jn.out.isolated,
      };
      // a reverse flow beyond the rounding of a flow that is zero (10⁻⁹ of the flow at 0.01 m/s): a closed branch left
      // −2·10⁻²⁸ kg/s and a false reverse flow (review of e6b8f15)
      jr.reversed = m < -1e-9 * (el && el.mref > 0 ? el.mref : 0);
      jr.HGL = jr.Pin / rg + z;
      if (jr.isolated) Object.assign(jr, { P0in: NaN, P0out: NaN, Pin: NaN, Pout: NaN, dP: NaN, K: NaN, HGL: NaN });
      junctions[j.id] = jr;
      if (jr.reversed && def.reverseFlowCaution !== false && !jr.isolated) warn('caution', t('core.solver.reverseFlow', { id: j.id }), 'j:' + j.id);
      if (def.elementResults) def.elementResults(j, jr, Object.assign({ el, m, P0in, P0out, dP }, shared));
    }

    // ---- mass balance per junction
    if (eff.solution.checkMass) {
      for (const [nd, b] of res.imb) {
        if (b.err > Math.max(1e-9, eff.solution.tolRel * b.thr)) warn('warning', t('core.solver.massImbalance', { id: nd.jid, err: fmtSI(b.err) }), 'j:' + nd.jid);
      }
    } else warn('critical', t('core.solver.massCheckOff'));

    const order = { critical: 0, warning: 1, caution: 2, info: 3 };
    W.sort((a, b) => order[a.level] - order[b.level]);
    if (refused.length) return { ok: false, errors: refused, warnings: W };
    const out = {
      ok: true, converged: res.converged, iterations: meta.totalIt, passes: meta.passes, history: meta.hist,
      fluid: { name: env.fluid.name, rho, mu: env.mu, pv, T: env.fluid.T }, patm, g,
      pipes, junctions, pumps, valves, states: st, warnings: W,
    };
    // imposed flows left without supply (the solver option dropUnsupplied of the time simulation)
    if (prep.unsupplied) out.unsupplied = prep.unsupplied;
    // the pipes that a dry reservoir connection closed (their ids), which the time simulation logs
    if (dry.length) out.dry = dry;
    return out;
  }

  PumpIt.solver = Object.assign(PumpIt.solver || {}, { postprocess });
})(typeof window !== 'undefined' ? window : globalThis);
