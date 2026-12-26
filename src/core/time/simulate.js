// The time simulation (docs/time-simulation.md; its specification, "Simulação no tempo", version 1.1 of 4 November
// 2026): a sequence of steady states, one per time step. Between two steps the tables of the junctions give their new
// values, events start tables, the volumes of the finite tanks are integrated (with the gas of the closed ones) and the
// tanks close the pipes they uncover; in the compressible mode, the mass and the energy of the finite gas vessels,
// forward or implicitly. The inertia of the fluid and pressure waves are out of its scope.
//
//   PumpIt.time.run(eff, opts) → TimeRun                          at once (tests, Node)
//   PumpIt.time.start(eff, opts) → { N, k, done, step(budgetMs), cancel(), result() }   in slices (the interface)
//   TimeRun = { ok, errors, warnings, N, method, times, steps, series, extremes, totals, events, stopped, snapshot(k) }
//
// The same model gives the same results, bit for bit, in the browser and in Node: nothing depends on the clock of the
// machine (the budget of a slice only decides where it stops).
(function (root) {
  const PumpIt = root.PumpIt;
  const M = PumpIt.model, U = PumpIt.units;
  const types = PumpIt.junctionTypes;
  const { t } = PumpIt.i18n;
  const tr = t; // the texts where a parameter t is a time (solveStep, centralStep)
  const TM = PumpIt.time;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const MAX_STEPS = 100000;
  const MEMORY_LIMIT = 200e6; // bytes of recorded series above which a caution suggests recording fewer steps
  const DAY = 86400;

  const timeDef = (j) => { const d = types.get(j.type); return d && d.time ? d.time : null; };

  // ---------- preparation (§8.1): tables, conditions and tanks in SI, and the clock
  function prepare(eff0) {
    const eff = M.stripLayout(eff0);
    // a pipe or junction id given to two objects: the tables and tanks are found by id
    const dup = M.duplicateIds({ pipes: eff.pipes, junctions: eff.junctions });
    if (dup.length) return { errors: dup.map(M.duplicateText) };
    const tc = eff.solution.time;
    const errors = [];
    const sys = eff.system;
    const gas = M.isCompressible(eff);
    let ctx, fg = null;
    try {
      const patm = U.toSI(sys.patm.value, sys.patm.unit, 'pressure');
      // a gas: its normal density and the temperature of its sources (the steady temperature of a boundary that gives none)
      if (gas) { fg = PumpIt.fluids.evaluateGas(sys); ctx = { patm, rhoN: PumpIt.fluids.normalDensity(fg.MW), T: fg.T }; }
      else ctx = { patm, rho: PumpIt.fluids.evaluate(sys).rho };
    } catch (e) { return { errors: [e.message] }; }
    const si = (x, cat) => U.toSI(x.value, x.unit, cat, ctx);
    let t0, tf, dt;
    try { t0 = si(tc.start, 'time'); tf = si(tc.stop, 'time'); dt = si(tc.step, 'time'); } catch (e) { return { errors: [e.message] }; }
    const N = Math.ceil((tf - t0) / dt - 1e-9);
    if (!(t0 >= 0 && tf > t0 && dt > 0 && dt <= (tf - t0) * (1 + 1e-12) && N >= 1 && N <= MAX_STEPS)) return { errors: [t('core.time.badControl')] };
    // the method: forward or central for the tanks of a liquid; forward or implicit for the vessels of a gas (§11, item 4
    // of D.10). A method of the other regime falls back to the forward one, with a caution
    const method = gas ? (tc.method === 'implicit' ? 'implicit' : 'forward') : (tc.method === 'central' ? 'central' : 'forward');
    const plan = {
      eff, ctx, si, gas, t0, tf, dt, N, timeDef,
      timeOf: (k) => Math.min(t0 + k * dt, tf),
      saveEvery: tc.saveEvery, method, methodAsked: tc.method, relTol: tc.relTol, absTol: si(tc.absTol, 'length'), relax: tc.relax, maxIter: tc.maxIter,
      jts: [], tanks: [], vessels: [], gp: null, warnings: [], tariff: null,
      // the exact time of the events on levels, an option of the forward method
      exact: !!tc.exactEvents && method === 'forward',
    };
    for (const j of eff.junctions) {
      if (!TM.inputs.active(j)) continue;
      try { plan.jts.push(TM.inputs.prepare(j, eff, si, ctx, tc)); } catch (e) { errors.push(t('core.time.badData', { id: j.id, message: e.message })); }
    }
    if (!gas) {
      for (const j of eff.junctions) {
        const tm = timeDef(j);
        if (!(tm && tm.tank && TM.tanks.isFinite(j))) continue;
        const T = TM.tanks.prepare(j, eff, si);
        // a level or a pressure unknown at the start: in the first step the tank is a free node at its lowest connection
        T.free = !(T.known.level && T.known.pressure);
        T.zref = T.conns.length ? Math.min(...T.conns.map((c) => c.z)) : si(j.elevation, 'length');
        plan.tanks.push(T);
      }
    } else {
      // the gas of the model, for its finite vessels
      // cv of Z·R, so that an isentropic vessel keeps P·V^k (G-48)
      const cv = fg.Z * fg.R / (fg.k - 1);
      plan.gp = { R: fg.R, Z: fg.Z, k: fg.k, cv, cp: fg.k * cv, T: fg.T, adiabatic: sys.gasMode === 'adiabatic' };
      for (const j of eff.junctions) {
        const tm = timeDef(j);
        if (!(tm && tm.tank && TM.vessels.isFinite(j))) continue;
        try { plan.vessels.push(TM.vessels.prepare(j, eff, si, plan.gp, { ctx, dataEnd: tc.dataEnd, t0 })); } catch (e) { errors.push(t('core.time.badData', { id: j.id, message: e.message })); }
      }
    }
    plan.tankIndex = new Map(plan.tanks.map((T, i) => [T.jid, i]));
    plan.tariff = TM.cost.prepare(tc.tariff);
    plan.json = JSON.stringify(eff);
    return Object.assign(plan, { errors });
  }

  // the warnings known before the first step (§9.4)
  function initialWarnings(P, R) {
    const W = (level, key, params, obj) => TM.record.warnOnce(R, level, key, params, obj);
    for (const jt of P.jts) {
      // a table by time whose value at the start differs from the steady state jumps between the first two steps (§4.5)
      if (jt.start !== 'time') continue;
      const v = TM.tables.valueAt(jt.tables[0], P.t0, jt.o).v;
      if (differs(v, jt.steady)) W('caution', 'core.time.warn.firstPoint', { id: jt.jid }, 'j:' + jt.jid);
    }
    for (const j of P.eff.junctions) if (j.alwaysControl && j.type && timeDef(j) && timeDef(j).results === 'valves') W('caution', 'core.time.warn.alwaysControl', { id: j.id }, 'j:' + j.id);
    if ((P.method === 'central' || P.method === 'implicit') && P.relax < 0.01) W('caution', 'core.time.warn.relaxation', { r: P.relax });
    if (P.gas && P.methodAsked === 'central') W('caution', 'core.time.warn.gasForward');
    if (!P.gas && P.methodAsked === 'implicit') W('caution', 'core.time.warn.implicitLiquid');
    // (a connection by depth of a tank whose level is found at the start is checked once it is found)
    for (const T of P.tanks) for (const c of T.conns) if (c.z < T.zb - 1e-9 && !(T.free && !T.known.level && Number.isFinite(c.depth))) W('caution', 'core.time.warn.belowBottom', { id: T.jid, pipe: c.pid }, 'p:' + c.pid);
    // a vessel whose volume follows a table that starts away from its volume (rule 1 of D.3, a caution as §4.5)
    for (const Vs of P.vessels) if (Vs.heat && differs(Vs.V0, Vs.Vfield)) W('caution', 'core.time.warn.vesselVolume', { id: Vs.jid }, 'j:' + Vs.jid);
  }
  // two values of a quantity differ (relative difference above 1e-6)
  const differs = (a, b) => a !== b && !(Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b)));

  // the gas of each closed tank at the levels of a solution, with its relief or vent there (null for an open tank)
  const gasOf = (P, st, levels) => P.tanks.map((T, i) => (T.closed ? TM.tanks.gasAt(T, TM.tanks.volumeOf(T, levels[i]), st.C[i], st.pMax[i]) : null));

  // ---------- one steady state at the time t, with the rules of the tanks (§6.4): a pipe whose connection is above the
  // surface may not take liquid out of the tank, so it closes and the same step is solved again; a closed one opens again
  // when the surface covers it, or when the network would push liquid into the tank through it (decision T-09). The
  // steady solver itself applies that rule to every reservoir whose connection is more than 1e-9 m above its surface
  // (review of a952425); this loop adds the finite tanks with a connection at the surface, an empty tank at its bottom
  // among them, and the log takes the pipes closed either way
  // trial: the pressure and the temperature of each gas vessel in the solution (the state of the vessels by default; the
  // implicit method tries others)
  function solveStep(P, st, k, t, levels, prev, sink, trial) {
    P.tanks.forEach((T, i) => {
      const zs = T.zb + levels[i];
      for (const c of T.conns) if (st.closed.has(c.pid) && zs > c.z + 1e-9) st.closed.delete(c.pid);
    });
    // a relief pressure that follows a table takes its value of this step before the gas pressure is found from it: the
    // network saw the relief of the step before (review of d581ce0, H3)
    if (k > 0) {
      for (const jt of P.jts) {
        if (jt.what !== 'pMax' || !P.tankIndex.has(jt.jid) || !TM.inputs.applies(P, jt, k, t)) continue;
        const s = inForce(st).get(jt.jid), tb = TM.inputs.tableOf(jt, s);
        if (tb) st.pMax[P.tankIndex.get(jt.jid)] = TM.tables.valueAt(tb, TM.inputs.tauOf(jt, s, t), jt.o).v;
      }
      // a relief pressure of a table (extrapolated) at or below the inlet pressure, or absolute zero, is no tank: the run
      // stops before the gas or the network take it (the gas showed the inlet pressure while the network took the relief
      // pressure of the table, 70 kPa apart; item 3 of the review of ba4ac5e)
      for (let i = 0; i < P.tanks.length; i++) {
        const T = P.tanks[i], lo = Number.isFinite(T.pMin) ? Math.max(T.pMin, 0) : 0;
        if (T.closed && Number.isFinite(st.pMax[i]) && !(st.pMax[i] > lo)) {
          return { ok: false, errors: [tr('core.time.reliefBelowInlet', { id: T.jid, t: fmtT(t), pMax: fmtP(st.pMax[i]), pMin: fmtP(lo) })] };
        }
      }
    }
    const gas = gasOf(P, st, levels), press = gas.map((g) => (g ? g.P : NaN));
    const vessels = trial || P.vessels.map((Vs, i) => ({ P: st.vP[i], T: st.vT[i] }));
    const shut = new Set();
    for (let pass = 0; pass < 50; pass++) {
      const model = TM.inputs.stepModel(P, { trig: inForce(st), closed: st.closed, press, vessels }, k, t, levels, sink);
      // a gas pressure of a table (extrapolated) at or below absolute zero: the run stops there (−60 kPa(a) at a source
      // was solved; item 8 of the review of ba4ac5e)
      if (P.gas) {
        for (const jt of P.jts) {
          const v = st.used.get(jt.jid);
          if (jt.q && jt.q.cat === 'pressure' && Number.isFinite(v) && !(v > 0)) return { ok: false, errors: [tr('core.time.pressureNotPositive', { id: jt.jid, t: fmtT(t), P: fmtP(v) })] };
          // the temperature of the second column, the same (an extrapolation to 0 K stopped the run as a network without
          // a pressure reference; review of ba4ac5e, TODO)
          const jc = jt.q && jt.q.second ? model.junctions.find((x) => x.id === jt.jid) : null;
          const T = jc && jc.gasT && jc.gasT.unit === 'K' ? jc.gasT.value : NaN;
          if (Number.isFinite(T) && !(T > 0)) return { ok: false, errors: [tr('core.time.temperatureNotPositive', { id: jt.jid, t: fmtT(t), T: PumpIt.solver.util.fmtSI(T) + ' K' })] };
        }
      }
      const json = JSON.stringify(model);
      let sol;
      // a step whose inputs did not change takes the solution of the step before (§8.4); the flows of the step before
      // start the next one (a gas starts from its own first pressures)
      if (prev && prev.json === json) sol = prev.sol;
      else {
        sol = PumpIt.solver.run(model, { guess: prev && !P.gas ? guessOf(prev.sol) : undefined, dirs: prev && P.gas ? dirsOf(guessOf(prev.sol).pipes) : undefined, states: prev ? carried(prev, model) : undefined, dropUnsupplied: true, logsDry: true });
        if (!sol.ok) return { ok: false, errors: sol.errors };
        // a solution that did not converge is no state of the network: the run stops at its time, and no later step
        // takes it as its own (review of b96997b, item 5)
        if (!sol.converged) return { ok: false, errors: [tr('core.time.notConverged', { t: fmtT(t), n: model.solution.maxIter })].concat(sol.failNotes || []) };
      }
      let changed = false;
      P.tanks.forEach((T, i) => {
        if (k === 0 && T.free) return; // a free node in the first step has no surface
        const zs = T.zb + levels[i];
        for (const c of T.conns) {
          if (c.z < zs - 1e-9) continue; // under the surface
          const r = sol.pipes[c.pid];
          if (!r) continue;
          if (!st.closed.has(c.pid)) {
            const into = c.up ? -r.m : r.m;
            if (into < -1e-9 * sol.fluid.rho * r.A * r.N) { st.closed.add(c.pid); shut.add(c.pid); changed = true; }
          } else if (!shut.has(c.pid)) {
            // closed: the grade lines at its two ends say which way the liquid would go. A far end isolated by the closing
            // has no grade line: the connection is tried open, and closes again (for this step) where the liquid would
            // leave the tank (an empty tank fed again by a source beyond it stayed shut, and the source counted as not
            // supplied; item 57 of the review of ba4ac5e)
            const drive = c.up ? r.EGLout - r.EGLin : r.EGLin - r.EGLout;
            if (drive > 1e-9 || !Number.isFinite(drive)) { st.closed.delete(c.pid); changed = true; }
          }
        }
      });
      if (!changed) return { ok: true, sol, model, json, levels: levels.slice(), press, gas, vessels };
    }
    return { ok: false, errors: [tr('core.time.uncoveredLoop', { t: fmtT(t) })] };
  }
  // the flows of the step before, where they are not zero, as the first guess of the next one (§8.4)
  function guessOf(sol) {
    const g = { pipes: {}, elems: {} };
    for (const id in sol.pipes) { const m = sol.pipes[id].m; if (m) g.pipes[id] = m; }
    for (const id in sol.junctions) { const r = sol.junctions[id]; if (r.Q !== undefined && r.m) g.elems[id] = r.m; }
    return g;
  }
  // the direction of the flow of each pipe (gas): a pipe whose ends both drive a flow keeps that of the step before, the
  // same history taking the same way whatever the drawing (item 51 of the review of ba4ac5e)
  function dirsOf(pipes) {
    const d = {};
    for (const id in pipes) if (pipes[id] && Number.isFinite(pipes[id])) d[id] = Math.sign(pipes[id]);
    return d;
  }
  const fmtT = (x) => PumpIt.solver.util.fmtSI(x) + ' s';
  const fmtP = (x) => PumpIt.solver.util.fmtSI(x / 1e3) + ' kPa(a)';

  // net volume flow into a tank in a solution (m³/s), and what enters and leaves through its pipes
  function tankFlows(T, sol) {
    const rho = sol.fluid.rho;
    let qin = 0, qout = 0;
    for (const c of T.conns) {
      const r = sol.pipes[c.pid];
      if (!r || !Number.isFinite(r.m)) continue;
      const into = (c.up ? -r.m : r.m) / rho;
      if (into > 0) qin += into; else qout -= into;
    }
    const jr = sol.junctions[T.jid];
    const Qnet = jr && Number.isFinite(jr.net) ? -jr.net / rho : qin - qout;
    return { Qnet, qin, qout };
  }

  // a volume after an interval, limited to the tank (§6.4): what passes the top overflows, what goes below zero is a
  // deficit the network got without the tank having it
  function limit(T, V) {
    if (V > T.Vmax) return { V: T.Vmax, over: V - T.Vmax, def: 0 };
    if (V < 0) return { V: 0, over: 0, def: -V };
    return { V, over: 0, def: 0 };
  }
  const stateOfV = (T, V) => (V >= T.Vmax * (1 - 1e-12) ? 'full' : V <= T.Vmax * 1e-12 ? 'empty' : 'normal');
  // The connections of a tank above its bottom that the falling surface uncovers while the liquid leaves through them:
  // the interval stops there, and the rest of it is solved with the connection at the surface, dry (T-09). A step that
  // went past it took the liquid below the connection (300 L where 40 L stood above it), and the central method turned
  // between the connection open and shut (item 40 of the review of ba4ac5e). An empty tank keeps its deficit (T-11).
  // outs(T, i): the connections of tank i through which the liquid leaves, in the solution sol
  function leaving(T, sol) {
    const out = [];
    for (const c of T.conns) {
      const r = sol.pipes[c.pid];
      if (!r || !Number.isFinite(r.m) || !(c.z > T.zb + 1e-9)) continue;
      if ((c.up ? -r.m : r.m) < -1e-9 * sol.fluid.rho * r.A * r.N) out.push(c);
    }
    return out;
  }
  // the first time, from the volumes V0 at t0 with the net flows of the solution sol (the forward method), at which a
  // surface reaches such a connection before t1: { t, i, V } (the tank and its volume there), or null
  function uncovering(P, V0, sol, t0, t1) {
    let best = null;
    P.tanks.forEach((T, i) => {
      const Qnet = tankFlows(T, sol).Qnet;
      if (!(Qnet < 0)) return;
      const zs = T.zb + TM.tanks.levelOf(T, V0[i]);
      for (const c of leaving(T, sol)) {
        if (!(c.z < zs - 1e-9)) continue;
        const Vc = TM.tanks.volumeOf(T, c.z - T.zb), t = t0 + (Vc - V0[i]) / Qnet;
        if (t > t0 && t < t1 - 1e-9 * (t1 - t0) && (!best || t < best.t)) best = { t, i, V: Vc };
      }
    });
    return best;
  }

  // the state of the tanks at the end of an interval, found before any of it is taken: their volumes and the gas of the
  // closed ones, or the error that stops the run, a closed tank full of liquid without a relief (§6.5). A run that stops
  // keeps every tank, every vessel and the totals at the start of the interval (review of d581ce0, H6)
  function tanksAfter(P, st, lims, tAt) {
    const gas = [];
    for (let i = 0; i < P.tanks.length; i++) {
      const T = P.tanks[i];
      if (!T.closed) continue;
      const g = TM.tanks.gasAt(T, lims[i].V, st.C[i], st.pMax[i]);
      if (g.full && !(st.pMax[i] < Infinity)) return { error: t('core.time.closedFull', { id: T.jid, t: fmtT(tAt) }) };
      gas[i] = g;
    }
    return { lims, gas };
  }
  // the new volumes of the tanks become the state: the accumulators, the warning of a deficit, the gas of the closed ones
  // and the log of full, empty, relief and vent
  function commit(P, st, R, next, tAt) {
    next.lims.forEach((L, i) => {
      const T = P.tanks[i], o = R.totals.tanks[T.jid];
      st.V[i] = L.V;
      o.over += L.over; o.def += L.def;
      if (L.def > 0) TM.record.warnOnce(R, 'warning', 'core.time.warn.deficit', { id: T.jid }, 'j:' + T.jid);
      const s = stateOfV(T, L.V);
      if (s !== st.tankState[i]) { TM.record.log(R, tAt, 'j:' + T.jid, s === 'normal' ? 'event' : 'warning', 'core.time.log.tank.' + s); st.tankState[i] = s; }
      if (!T.closed) return;
      const g = next.gas[i];
      st.C[i] = g.C;
      logValve(R, tAt, T, st.valve[i], g.valve);
      st.valve[i] = g.valve;
    });
  }
  // a step that cannot be solved while a gas vessel that feeds the network has lost most of its pressure: the vessel is
  // the likely cause, which the error of the solver ("Singular system") does not say (own review of e4658aa)
  function vesselNotes(P, st) {
    const out = [];
    P.vessels.forEach((Vs, i) => {
      const Pk = st.vP[i];
      if (Number.isFinite(Pk) && Vs.P0 > 0 && Pk < 0.5 * Vs.P0) out.push(t('core.time.vesselLow', { id: Vs.jid, p: PumpIt.solver.util.fmtSI(Pk / 1000), pct: Math.round(100 * Pk / Vs.P0) }));
    });
    return out;
  }

  // the gas of the vessels after the interval from tk to tn (forward, §11 and item 1 of D.10): the flows of the step at
  // tk, its heat at tk, and the work of the boundary at the pressure of tk as the volume goes to that of tn. A vessel that
  // would empty in it, or whose table takes its volume to zero, stops the run. All the vessels are found before any is
  // taken (review of d581ce0, H5 and H6)
  const vesselState = (st, i) => ({ M: st.vM[i], U: st.vU[i], T: st.vT[i], P: st.vP[i], V: st.vV[i] });
  function setVessel(st, i, s) { st.vM[i] = s.M; st.vU[i] = s.U; st.vT[i] = s.T; st.vP[i] = s.P; st.vV[i] = s.V; }
  function vesselsAfter(P, st, info, tk, tn) {
    const states = [];
    for (let i = 0; i < P.vessels.length; i++) {
      const Vs = P.vessels[i], end = TM.vessels.heatAt(Vs, tn);
      if (!(end.V > 0)) return { error: t('core.time.vesselNoVolume', { id: Vs.jid, t: fmtT(tn) }) };
      const s = TM.vessels.after(Vs, P.gp, vesselState(st, i), info[i], tn - tk, TM.vessels.heatAt(Vs, tk).Q, end.V);
      if (!s) return { error: t('core.time.vesselEmpty', { id: Vs.jid, t: fmtT(tn) }) };
      states.push(s);
    }
    return { states };
  }

  // the implicit method of the gas vessels (item 4 of D.10): step k is solved with each vessel at the state of the end of
  // its interval [t_k−1, t_k], so the flows of that solution are those of the balance (the tables are those of t_k, with
  // the heat and the volume at t_k, and the gas that leaves and the work of the boundary take the state of the end). That
  // state is found by Newton from the forward prediction: for each vessel, the misfit between the state tried and the
  // one its balance gives with the flows of the solution, and its derivatives by differences, solving the network again
  // with the pressure of the vessel moved and with its temperature moved (only the pressure in an isothermal vessel): one
  // Newton per vessel, with its own derivatives, its step relaxed by relax. It has converged when the misfit of every
  // pressure and temperature is within relTol of its value, and the vessel takes the state of its balance; without
  // convergence in maxIter iterations, or where no step brings the misfit down, the step is taken with the forward
  // method, and the run stops only where that step has no state either
  function implicitStep(P, st, k, tk, prev, sink) {
    const tPrev = P.timeOf(k - 1), dt = tk - tPrev;
    const from = P.vessels.map((Vs, i) => vesselState(st, i));
    const end = P.vessels.map((Vs) => TM.vessels.heatAt(Vs, tk));
    const flat = end.findIndex((e) => !(e.V > 0));
    if (flat >= 0) return { ok: false, errors: [t('core.time.vesselNoVolume', { id: P.vessels[flat].jid, t: fmtT(tk) })] };
    // the forward prediction from the flows of the step before: the state the forward method takes (fw), or that of the
    // balance of the vessel itself where it has none
    const fw = P.vessels.map((Vs, i) => TM.vessels.after(Vs, P.gp, from[i], TM.vessels.flows(Vs, prev.sol), dt, TM.vessels.heatAt(Vs, tPrev).Q, end[i].V));
    let x = P.vessels.map((Vs, i) => {
      const s = fw[i] || TM.vessels.afterSelf(Vs, P.gp, from[i], TM.vessels.flows(Vs, prev.sol), dt, TM.vessels.heatAt(Vs, tPrev).Q, end[i].V);
      return s ? { P: s.P, T: s.T } : { P: from[i].P, T: from[i].T };
    });
    // the solution with the vessels at the states xs, and the state each balance gives
    const tryAt = (xs) => {
      const out = solveStep(P, st, k, tk, [], prev, sink, xs);
      if (!out.ok) return { out };
      const s = P.vessels.map((Vs, i) => TM.vessels.after(Vs, P.gp, from[i], TM.vessels.flows(Vs, out.sol), dt, end[i].Q, end[i].V, xs[i]));
      return { out, s };
    };
    // the unknowns: the pressure of every vessel, and the temperature of those not isothermal
    const keys = [];
    P.vessels.forEach((Vs, i) => { keys.push([i, 'P']); if (Vs.thermal !== 'isothermal') keys.push([i, 'T']); });
    const failed = (n) => ({ ok: false, errors: [t('core.time.implicitFailed', { t: fmtT(tk), n })] });
    const stalled = (n) => ({ ok: false, errors: [t('core.time.implicitStalled', { t: fmtT(tk), n })] });
    // No state that balances the step: no step of the iteration brings the misfit down, or maxIter pass. A vessel whose
    // balance is a sliding one (it drains on one side of a pressure and fills on the other, at rest at none: two branches
    // 0.4 kPa apart, and the run stopped at 22.5 s; own review of 5c9c0b5, TODO), or a valve whose state
    // changes between the solutions of one iteration (a flow control valve closing and opening again, the run stopped at
    // 12.5 to 20 s). The step is taken as the forward method takes it, from the flows of the step before, and a
    // caution tells it; where that step has no state either, the run stops, its message telling which of the two it was
    const forward = (fail) => {
      if (fw.some((v) => !v)) return fail;
      const out = solveStep(P, st, k, tk, [], prev, sink, fw.map((v) => ({ P: v.P, T: v.T })));
      if (!out.ok) return fail;
      fw.forEach((v, i) => setVessel(st, i, v));
      out.forwardStep = true;
      return out;
    };
    const empty = (i) => ({ ok: false, errors: [t('core.time.vesselEmpty', { id: P.vessels[i].jid, t: fmtT(tk) })] });
    // A vessel without a state at its trial: no gas left at the flow its trial pressure drives out, or no energy left after
    // the work of its expansion at that pressure. Where the flow out or the work falls with the pressure, a lower trial
    // pressure has one: a nozzle of 14 mm emptied a vessel at the flow of its first pressure, and a vessel that grows
    // from 1 to 3.51 m³ spent more than its energy at the pressure of its start (items 34 and 35 of the review of
    // ba4ac5e). An imposed withdrawal beyond the mass still empties it
    let lowered = 0, short = null;
    const stuck = () => (short.gone >= 0 ? empty(short.gone) : failed(lowered));
    // The misfit of each unknown, small against what the step does to it: the pressures of two vessels that come to the
    // same one moved by a few pascals at the end, and a misfit of 4 Pa (relative to the pressure) took the flow between
    // them backwards for a step, which an event read (item 68 of the review of ba4ac5e). Loose: relative to the pressure
    // itself, the measure before, taken when the solutions of the network leave nothing better to find
    const misfit = (r, xs) => keys.map(([i, key]) => r.s[i][key] - xs[i][key]);
    const within = (r, F, loose) => keys.every(([i, key], n) => (key === 'P' && !loose
      ? Math.abs(F[n]) <= Math.max(P.relTol * Math.abs(r.s[i].P - from[i].P), 1e-10 * r.s[i].P)
      : Math.abs(F[n]) <= P.relTol * r.s[i][key]));
    const size = (F, xs) => keys.reduce((a, [i, key], n) => a + (F[n] / xs[i][key]) ** 2, 0);
    const accept = (r) => { r.s.forEach((v, i) => setVessel(st, i, v)); return r.out; };
    let r = tryAt(x);
    for (let it = 1; it <= P.maxIter; it++) {
      if (!r.out.ok) return short ? stuck() : r.out;
      if (r.s.some((v) => !v)) {
        // a trial temperature the gas that leaves cannot have is tried again at the temperature of its own balance (item 5
        // of the review of ba4ac5e); then a lower trial pressure
        const none = [];
        x = x.map((v, i) => {
          if (r.s[i]) return v;
          const y = TM.vessels.afterSelf(P.vessels[i], P.gp, from[i], TM.vessels.flows(P.vessels[i], r.out.sol), dt, end[i].Q, end[i].V, v);
          if (!y) none.push(i);
          return y ? { P: y.P, T: y.T } : v;
        });
        if (none.length) {
          short = { gone: none.find((i) => !(from[i].M + dt * TM.vessels.flows(P.vessels[i], r.out.sol).mnet > 0)) ?? -1 };
          if (lowered >= 40 || none.some((i) => !(x[i].P > 1e-9 * from[i].P))) return stuck();
          x = x.map((v, i) => (none.includes(i) ? Object.assign({}, v, { P: v.P / 2 }) : v));
          lowered++;
        }
        r = tryAt(x);
        continue;
      }
      const F = misfit(r, x);
      if (within(r, F, false)) return accept(r);
      // Newton on all the unknowns together: the vessels of one network move each other (each vessel on its own turned
      // about the state of two vessels joined by a pipe; item 68)
      const nK = keys.length, J = new Float64Array(nK * nK);
      let jac = true;
      for (let c = 0; c < nK && jac; c++) {
        const [j, key] = keys[c], h = 1e-7 * x[j][key];
        const xs = x.map((v, n) => (n === j ? Object.assign({}, v, { [key]: v[key] + h }) : v));
        const m = tryAt(xs);
        if (!m.out.ok || m.s.some((v) => !v)) { jac = false; break; }
        keys.forEach(([i, kk], rI) => { J[rI * nK + c] = (m.s[i][kk] - xs[i][kk] - F[rI]) / h; });
      }
      const d = jac ? PumpIt.solver.solveDense(J, F.map((v) => -v), nK) : null;
      // the step, relaxed, and halved while it does not bring the misfit down: the flow of a pipe between two pressures
      // that come together goes as the root of their difference, about which a whole step turns back and forth
      let next = null;
      if (d && d.every(Number.isFinite)) {
        const F0 = size(F, x);
        for (let ls = 0, lam = P.relax; ls < 40 && !next; ls++, lam /= 2) {
          const xs = x.map((v) => Object.assign({}, v));
          // a step that would take a pressure or a temperature below zero goes half way there
          keys.forEach(([i, key], n) => { xs[i][key] = Math.max(x[i][key] + lam * d[n], x[i][key] / 2); });
          // a step far below the tolerance of the states is none (10⁻³ of it, at most 10⁻¹²): a misfit smaller by its noise
          // took it, and two adiabatic vessels at their balance ran 10000 iterations at one state (own review of 5c9c0b5,
          // TODO). At 10⁻³ of a tolerance of 10⁻⁵ two vessels near their balance took a step forward and their flow ran back
          const tiny = Math.max(4 * Number.EPSILON, Math.min(1e-12, 1e-3 * P.relTol));
          if (keys.every(([i, key]) => Math.abs(xs[i][key] - x[i][key]) <= tiny * Math.abs(x[i][key]))) break;
          const m = tryAt(xs);
          if (m.out.ok && m.s.every((v) => v) && size(misfit(m, xs), xs) < F0) next = [xs, m];
        }
      }
      if (!next) return within(r, F, true) ? accept(r) : forward(stalled(it));
      [x, r] = next;
    }
    return forward(failed(P.maxIter));
  }

  // the relief and the vent of a closed tank opening and closing, in the log
  function logValve(R, tAt, T, was, now) {
    if (was === now) return;
    if (was) TM.record.log(R, tAt, 'j:' + T.jid, 'event', 'core.time.log.tank.' + was + 'End');
    if (now) TM.record.log(R, tAt, 'j:' + T.jid, 'event', 'core.time.log.tank.' + now);
  }

  // the level or the pressure of a tank unknown at the start, from the first step (§6.6): its node was free at its lowest
  // connection, so the stagnation pressure solved there gives the surface (level unknown) or the gas (pressure unknown)
  function resolveStart(P, st, R, out) {
    const rho = out.sol.fluid.rho, g = out.sol.g;
    for (let i = 0; i < P.tanks.length; i++) {
      const T = P.tanks[i];
      if (!T.free) continue;
      const jr = out.sol.junctions[T.jid];
      const P0 = jr ? jr.P0in : NaN;
      if (!Number.isFinite(P0)) return t('core.time.startUnknown', { id: T.jid });
      if (!T.known.level) {
        const Ps = T.closed ? T.P0 : P.si(P.eff.junctions.find((x) => x.id === T.jid).surfP, 'pressure');
        const zs = T.zref + (P0 - Ps) / (rho * g);
        if (!(zs >= T.zb - 1e-9 && zs <= T.zb + T.H + 1e-9)) return t('core.time.levelOut', { id: T.jid, z: PumpIt.solver.util.fmtSI(zs) });
        // a closed tank needs room for its gas at the level found, as at a level typed (T-22): full, its gas had a constant
        // of zero, and the pressure went from the relief to zero at each step (item 45 of the review of ba4ac5e)
        if (T.closed && zs >= T.zb + T.H - 1e-9) return t('core.time.levelFull', { id: T.jid, z: PumpIt.solver.util.fmtSI(zs) });
        st.V[i] = Math.min(T.Vmax, Math.max(0, TM.tanks.volumeOf(T, Math.min(T.H, Math.max(0, zs - T.zb)))));
        if (T.closed) st.C[i] = T.P0 * Math.pow(T.Vmax - st.V[i], T.n);
        // the connections by depth hang from the surface found, not from the level typed before (review of d581ce0, H2)
        const zf = T.zb + TM.tanks.levelOf(T, st.V[i]);
        for (const c of T.conns) {
          if (!Number.isFinite(c.depth)) continue;
          c.z = zf - c.depth;
          if (c.z < T.zb - 1e-9) TM.record.warnOnce(R, 'caution', 'core.time.warn.belowBottom', { id: T.jid, pipe: c.pid }, 'p:' + c.pid);
        }
      } else {
        const zs = T.zb + TM.tanks.levelOf(T, st.V[i]);
        const Ps = P0 - rho * g * (zs - T.zref);
        if (!(Ps > 0)) return t('core.time.pressureOut', { id: T.jid });
        st.C[i] = Ps * Math.pow(T.Vmax - st.V[i], T.n);
      }
      const o = R.totals.tanks[T.jid];
      o.V0 = o.Vf = st.V[i];
      st.tankState[i] = stateOfV(T, st.V[i]);
      if (T.closed) {
        const gs = TM.tanks.gasAt(T, st.V[i], st.C[i], st.pMax[i]);
        st.C[i] = gs.C;
        logValve(R, P.t0, T, st.valve[i], gs.valve);
        st.valve[i] = gs.valve;
      }
    }
    // a gas vessel whose state at the start is not known (item 2 of D.10): its node was free, so the stagnation pressure
    // and temperature solved there are those of its gas, which give its mass and its energy
    for (let i = 0; i < P.vessels.length; i++) {
      const Vs = P.vessels[i];
      if (!Vs.free) continue;
      const jr = out.sol.junctions[Vs.jid];
      const P0 = jr ? jr.P0in : NaN, T0 = jr ? jr.T0 : NaN;
      if (!(P0 > 0 && T0 > 0)) return t('core.time.vesselStart', { id: Vs.jid });
      TM.vessels.start(Vs, P.gp, P0, T0);
      setVessel(st, i, { M: Vs.M0, U: Vs.U0, T: T0, P: P0, V: Vs.V0 });
      const o = R.totals.tanks[Vs.jid];
      o.M0 = o.Mf = Vs.M0;
    }
    return null;
  }

  // The vessels whose state at the start was found (T-33), at no net flow: their node was free, of static pressure in the
  // isothermal model (G-07), and the vessel at rest at the stagnation pressure of its inflow took in and let out flows
  // that no longer balanced when its pipes differ (0.176645 in and 0.201728 kg/s out, the pressure 19.8 kPa high, an
  // event fired by it at the start; item 44 of the review of ba4ac5e). Newton on their pressures for no net flow, from the
  // solution of the first step again (out); the best found is kept when it does not converge
  function balanceVessels(P, st, R, idx, out, solve) {
    const states = () => P.vessels.map((Vs, i) => vesselState(st, i));
    const net = (o) => idx.map((i) => TM.vessels.flows(P.vessels[i], o.sol).mnet);
    const size = (o) => idx.reduce((a, i) => { const f = TM.vessels.flows(P.vessels[i], o.sol); return Math.max(a, f.min, f.mout); }, 0);
    const misfit = (F) => F.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    const put = (Pn, o) => {
      idx.forEach((i, n) => {
        const Vs = P.vessels[i], T0 = st.vT[i];
        TM.vessels.start(Vs, P.gp, Pn[n], T0);
        setVessel(st, i, { M: Vs.M0, U: Vs.U0, T: T0, P: Pn[n], V: Vs.V0 });
        const o0 = R.totals.tanks[Vs.jid];
        o0.M0 = o0.Mf = Vs.M0;
      });
      return o;
    };
    let x = idx.map((i) => st.vP[i]), F = net(out), best = { x, out, e: misfit(F) };
    for (let it = 0; it < 50 && best.e > 1e-10 * size(best.out) + 1e-15; it++) {
      const n = idx.length, J = new Float64Array(n * n);
      for (let c = 0; c < n; c++) {
        const h = 1e-7 * x[c], xs = states();
        idx.forEach((i, m) => { xs[i] = { P: x[m] + (m === c ? h : 0), T: st.vT[i] }; });
        const o = solve(xs);
        if (!o.ok) return put(best.x, best.out);
        net(o).forEach((v, r) => { J[r * n + c] = (v - F[r]) / h; });
      }
      const d = PumpIt.solver.solveDense(J, F.map((v) => -v), n);
      if (!d || !d.every(Number.isFinite)) break;
      let moved = false;
      for (let ls = 0, lam = 1; ls < 30 && !moved; ls++, lam /= 2) {
        const xn = x.map((v, m) => Math.max(v + lam * d[m], v / 2)), xs = states();
        idx.forEach((i, m) => { xs[i] = { P: xn[m], T: st.vT[i] }; });
        const o = solve(xs);
        if (!o.ok) continue;
        const Fn = net(o), e = misfit(Fn);
        if (e < best.e) { x = xn; F = Fn; best = { x, out: o, e }; moved = true; }
      }
      if (!moved) break;
    }
    return put(best.x, best.out);
  }

  // the central method (§6.3): the step k is solved with the mean level of its interval, iterating on its final volume;
  // the gas of a closed tank takes the mean level too
  // t0: the start of its interval (the step before, or a connection uncovered within it); fixed: { i, V } the tank whose
  // volume at the end is that of a connection uncovered at t (its mean level fixed), or null. A surface that falls past
  // a connection through which the liquid leaves splits the interval there: { ok, split: { t, i, V } }
  function centralStep(P, st, k, t, prev, sink, t0 = P.timeOf(k - 1), fixed = null) {
    const dt = t - t0;
    const hPrev = P.tanks.map((T, i) => TM.tanks.levelOf(T, st.V[i]));
    const zPrev = P.tanks.map((T, i) => T.zb + hPrev[i]);
    // the forward prediction from the flows of the step before: the first end levels, and the step taken where no level
    // balances it (below)
    const pred = P.tanks.map((T, i) => (fixed && fixed.i === i ? { V: fixed.V, over: 0, def: 0 } : limit(T, st.V[i] + dt * tankFlows(T, prev.sol).Qnet)));
    pred.forEach((L, i) => { L.h = TM.tanks.levelOf(P.tanks[i], L.V); });
    let h = pred.map((L) => L.h);
    // the time the surface of tank i reaches the connection c, from its mean level with c at the surface at the end
    const splitAt = (hbar, i, c) => {
      const T = P.tanks[i], Vc = TM.tanks.volumeOf(T, c.z - T.zb);
      const lv = hbar.slice();
      lv[i] = (hPrev[i] + (c.z - T.zb)) / 2;
      const o = solveStep(P, st, k, t, lv, prev, sink);
      if (!o.ok) return null;
      const Qnet = tankFlows(T, o.sol).Qnet, ts = t0 + (Vc - st.V[i]) / Qnet;
      return Qnet < 0 && ts > t0 && ts < t - 1e-9 * dt ? { t: ts, i, V: Vc } : null;
    };
    // the first such split among the tanks whose connections (those the liquid left by at the start, prev, or at the
    // end, sol) the surface passes: the mean level zbar, or the end level zEnd, at or below it
    const split = (hbar, sol, zEnd) => {
      let best = null;
      P.tanks.forEach((T, i) => {
        if (fixed && fixed.i === i) return;
        const cs = leaving(T, prev.sol).concat(sol ? leaving(T, sol) : []).filter((c) => c.z < zPrev[i] - 1e-9);
        const top = cs.filter((c) => (zEnd ? zEnd[i] < c.z - 1e-9 : T.zb + hbar[i] <= c.z + 1e-9)).sort((a, b) => b.z - a.z)[0];
        const s = top ? splitAt(hbar, i, top) : null;
        if (s && (!best || s.t < best.t)) best = s;
      });
      return best;
    };
    // The other tanks are watched while a step between is solved at the time a connection of one is uncovered: one of
    // them may uncover a connection before it (another tank of the network took 40 L where 25 L stood above its
    // connection; item 5 of the review of 3ceb0df). And the connections the liquid leaves by in the iteration before
    // count too: a withdrawal a table starts left the tank at rest at the start, and the iterations turned between the
    // connection open and shut up to the limit (item 11)
    let sol = null, first = null;
    // The end level of each tank moved by the secant of its misfit (the end level its flows give, less the one tried)
    // where the relaxed move makes no progress or passes the root, and kept between the last levels of opposite misfits
    // (the false position, halved at the end that stays, as Illinois): near the balance of a closed tank on a short wide
    // pipe the slope of the end level against the mean level is far below −1 (the flow of a turbulent pipe grows as the
    // root of a difference that tends to zero, and the gas stiffens the tank), and the relaxed iteration went round two
    // levels, 14.659 and 14.685 m, until it failed in 10000 iterations (own review of 5c9c0b5, TODO)
    const sec = P.tanks.map(() => ({ last: null, pos: null, neg: null, side: 0 }));
    // Those two levels within the tolerance of each other close in on the level of the step, its root or a jump of its
    // misfit: a pump whose operating point on the rising part of its curve vanishes within the step ran at one level and
    // was shut at the next, the levels went round them for 10000 iterations, 3 minutes, and the run stopped;
    // the solution there stands, its end level the one its flows give. Levels that come back to those of two iterations
    // before have no such pair: the step is taken as the forward method takes it, from the flows of the step before, and a
    // caution tells it
    let back2 = null, back1 = null;
    const forward = () => {
      if (!first) return null;
      const s = split(first.hbar, first.out.sol, pred.map((L, i) => P.tanks[i].zb + L.h));
      if (s) return { ok: true, split: s };
      first.out.lims = pred;
      first.out.forwardStep = true;
      return first.out;
    };
    for (let it = 1; it <= P.maxIter; it++) {
      const hbar = h.map((x, i) => (hPrev[i] + x) / 2);
      const s0 = split(hbar, sol, null);
      if (s0) return { ok: true, split: s0 };
      const out = solveStep(P, st, k, t, hbar, prev, sink);
      if (!out.ok) return out;
      sol = out.sol;
      if (!first) first = { out, hbar };
      let conv = true;
      const ok = [];
      const within = (i) => ok[i];
      const lims = P.tanks.map((T, i) => {
        const Vend = st.V[i] + dt * tankFlows(T, out.sol).Qnet;
        // (the volume of the connection uncovered: the surface there, below it a deficit as below the bottom, T-11)
        const L = fixed && fixed.i === i ? (Vend < fixed.V ? { V: fixed.V, over: 0, def: fixed.V - Vend } : limit(T, Vend)) : limit(T, Vend);
        L.h = TM.tanks.levelOf(T, L.V);
        const d = Math.abs(L.h - h[i]);
        ok[i] = d <= P.absTol || d <= P.relTol * Math.abs(L.h);
        if (!(fixed && fixed.i === i) && !ok[i]) conv = false;
        return L;
      });
      // the solution of the step, its end levels those its flows give (a connection uncovered on the way first)
      const finish = () => {
        const s = split(hbar, out.sol, lims.map((L, i) => P.tanks[i].zb + L.h));
        if (s) return { ok: true, split: s };
        // the step between: what left the tank by then is what stood above the connection. Its time was found with the
        // flows at the end of the interval; a table that takes more at the time of the step between (20 L/s, where 10 L/s
        // at the end gave 4 s) uncovers it sooner, at the time that volume gives with those flows (2 s; 80 L went out
        // where 40 L stood, 40 L of them a deficit; item 6 of the review of 3ceb0df)
        if (fixed) {
          const i = fixed.i, T = P.tanks[i], Q = tankFlows(T, out.sol).Qnet, Vend = st.V[i] + dt * Q;
          const d = TM.tanks.levelOf(T, fixed.V) - TM.tanks.levelOf(T, Math.max(Vend, 0));
          if (Q < 0 && Vend < fixed.V && !(d <= P.absTol || d <= P.relTol * Math.abs(lims[i].h))) {
            const ts = t0 + (fixed.V - st.V[i]) / Q;
            if (ts > t0 && ts < t) return { ok: true, split: { t: ts, i, V: fixed.V } };
          }
        }
        out.lims = lims;
        return out;
      };
      if (conv) return finish();
      // the next end levels; a tank whose levels of opposite misfits are within the tolerance of each other has its level
      // (closed): its root, or the jump of its misfit, lies between them
      const hn = h.map((x, i) => {
        if (fixed && fixed.i === i) return x;
        const F = lims[i].h - x, c = sec[i], o = c.last;
        c.last = { h: x, F };
        if (F > 0) { if (c.side > 0 && c.neg) c.neg.F /= 2; c.pos = { h: x, F }; c.side = 1; }
        else if (F < 0) { if (c.side < 0 && c.pos) c.pos.F /= 2; c.neg = { h: x, F }; c.side = -1; }
        c.closed = false;
        if (c.pos && c.neg) {
          const w = Math.abs(c.pos.h - c.neg.h);
          if (w <= P.absTol || w <= P.relTol * Math.abs(x)) { c.closed = true; return x; }
          const y = c.pos.h - c.pos.F * (c.neg.h - c.pos.h) / (c.neg.F - c.pos.F);
          return Number.isFinite(y) ? y : (c.pos.h + c.neg.h) / 2;
        }
        if (o && o.h !== x && Math.abs(F) >= Math.abs(o.F)) {
          const sl = (F - o.F) / (x - o.h);
          if (sl < 0) return x - F / sl;
        }
        return x + P.relax * F;
      });
      // every tank within the tolerance or closed in on its level: the solution of this iteration stands, its end levels
      // those of its flows
      if (P.tanks.every((T, i) => (fixed && fixed.i === i) || sec[i].closed || within(i))) return finish();
      const same = (a, b) => a && b && a.every((x, i) => x === b[i]);
      if (same(hn, back1) || same(hn, back2)) return forward() || { ok: false, errors: [tr('core.time.centralFailed', { t: fmtT(t), n: it })] };
      back2 = back1; back1 = h; h = hn;
    }
    return forward() || { ok: false, errors: [tr('core.time.centralFailed', { t: fmtT(t), n: P.maxIter })] };
  }

  // ---------- what each step shows, logs and records
  // the tanks at the time of a step: the level shown, the surface, the volume, the flows of the solution and, in a closed
  // tank, the volume and the pressure of the gas
  function tankInfo(P, st, out) {
    return P.tanks.map((T, i) => {
      const V = st.V[i], h = TM.tanks.levelOf(T, V);
      const f = tankFlows(T, out.sol);
      const x = { jid: T.jid, closed: T.closed, h, zs: T.zb + h, V, M: V * out.sol.fluid.rho, Qnet: f.Qnet, mnet: f.Qnet * out.sol.fluid.rho, qin: f.qin, qout: f.qout, state: st.tankState[i] };
      // the surface pressure of the step (a table may drive it), or the gas over the liquid
      if (T.closed) { x.Vg = T.Vmax - V; x.Pg = x.Ps = TM.tanks.gasAt(T, V, st.C[i], st.pMax[i]).P; }
      else x.Ps = P.si(out.model.junctions.find((j) => j.id === T.jid).surfP, 'pressure');
      return x;
    });
  }

  // the gas vessels at the time tk of a step: the pressure, the temperature, the mass, the density, the volume and the
  // internal energy of the gas, the heat it takes, and its flows (the surface pressure of a condition is that of the
  // vessel)
  function vesselInfo(P, st, out, tk) {
    return P.vessels.map((Vs, i) => {
      const f = TM.vessels.flows(Vs, out.sol);
      return {
        jid: Vs.jid, vessel: true, Pv: st.vP[i], Ps: st.vP[i], Tv: st.vT[i], M: st.vM[i], rho: st.vM[i] / st.vV[i], V: st.vV[i], U: st.vU[i],
        Qh: TM.vessels.heatAt(Vs, tk).Q, mnet: f.mnet, min: f.min, mout: f.mout, hin: f.hin,
      };
    });
  }

  // the states of a step that the log follows: of the junctions with states, of the pumps under control and of the check
  // valves, the pipes the tanks closed (by this simulation or by the steady solver, sol.dry) and the junctions without
  // supply
  function infoOf(P, st, out) {
    const states = new Map(), control = new Map(), check = new Map();
    for (const j of out.model.junctions) {
      const tm = timeDef(j);
      if (tm && tm.stateOf && tm.log) states.set(j.id, tm.stateOf(j, out.sol));
      if (tm && tm.checkOf) { const c = tm.checkOf(j, out.sol); if (c) check.set(j.id, c); }
      const pr = out.sol.pumps[j.id];
      if (pr && pr.control) control.set(j.id, pr.control);
    }
    return { states, control, check, closed: new Set([...st.closed, ...(out.sol.dry || [])]), unsup: new Set((out.sol.unsupplied || []).map((u) => u.jid)) };
  }
  // A device whose state changes at nearly every step, four changes within six steps: the step is too long for the
  // balance it holds, and its states take turns (a reducing valve fully open between two vessels at nearly one pressure,
  // closed by the flow back and open again at the next step, twelve times in eight seconds; a flow control valve at the
  // edge of its range, open and controlling by turns; own review of 5c9c0b5, TODO). A caution, once for each device, from
  // the first of those changes
  function swing(P, R, tk, id) {
    const S = R.swings || (R.swings = new Map());
    const xs = (S.get(id) || []).filter((x) => x > tk - 6 * P.dt * (1 + 1e-9));
    xs.push(tk);
    S.set(id, xs);
    if (xs.length >= 4) TM.record.warnOnce(R, 'caution', 'core.time.warn.stateSwing', { id, t: fmtT(xs[0]) }, 'j:' + id);
  }
  // The flow of a gas vessel whose direction changes at every step, four steps in a row, with the forward method: the
  // steps go back and forth past the balance, and each swing mixes the gas of the vessels it joins (two adiabatic vessels
  // at 1000 and 200 kPa(a) ended at 293 and 304 K, where their balance is about 241 and 342 K; own review of e5b265d,
  // TODO). A flow that moves less than 10⁻⁹ of the gas of the vessel in a step is none
  function swingVessels(P, R, tk, tanks) {
    const S = R.vswing || (R.vswing = new Map());
    for (const x of tanks) {
      if (!x.vessel) continue;
      const tiny = 1e-9 * Math.abs(x.M) / P.dt;
      const sg = x.mnet > tiny ? 1 : x.mnet < -tiny ? -1 : 0;
      const o = S.get(x.jid) || { sg: 0, n: 0, t: tk };
      if (sg && sg === -o.sg) o.n++;
      else { o.n = 0; o.t = tk; }
      o.sg = sg;
      S.set(x.jid, o);
      if (o.n >= 3) TM.record.warnOnce(R, 'caution', 'core.time.warn.vesselSwing', { id: x.jid, t: fmtT(o.t) }, 'j:' + x.jid);
    }
  }
  function logChanges(P, R, tk, was, now, model) {
    const L = (obj, kind, key, params) => TM.record.log(R, tk, obj, kind, key, params);
    if (was.states) {
      for (const [id, s] of now.states) {
        const j = model.junctions.find((x) => x.id === id);
        if (was.states.has(id) && was.states.get(id) !== s && s !== undefined) { L('j:' + id, 'event', 'core.time.log.' + timeDef(j).log + '.' + s); swing(P, R, tk, id); }
      }
      for (const [id, c] of now.control) {
        const b = was.control.get(id);
        if (b && b !== c && (b === 'ok' || c === 'ok')) L('j:' + id, c === 'ok' ? 'event' : 'warning', c === 'ok' ? 'core.time.log.pump.regained' : 'core.time.log.pump.lost');
      }
      // the check valve of a pump closing and opening again (§7.4)
      for (const [id, c] of now.check) {
        const b = was.check.get(id);
        if (b && b !== c) { L('j:' + id, 'event', 'core.time.log.check.' + c); swing(P, R, tk, id); }
      }
    }
    for (const pid of now.closed) if (!was.closed.has(pid)) L('p:' + pid, 'event', 'core.time.log.pipe.closed');
    for (const pid of was.closed) if (!now.closed.has(pid)) L('p:' + pid, 'event', 'core.time.log.pipe.reopened');
    for (const id of now.unsup) if (!was.unsup.has(id)) L('j:' + id, 'warning', 'core.time.log.demand.unsupplied');
    for (const id of was.unsup) if (!now.unsup.has(id)) L('j:' + id, 'event', 'core.time.log.demand.supplied');
  }

  // the conditions watched now, on the state of step k; a table that starts applies from the next step (§5.3)
  function fireEvents(P, st, R, out, tk, tanks) {
    const byTank = new Map(tanks.map((x) => [x.jid, x]));
    for (const jt of P.jts) {
      // a junction whose event of this step of the clock waits for the next one (st.held): its next condition is not
      // watched before its table is in force (the second condition of a sequence read the flow before the first table,
      // and its table took the place of the first one; item 38 of the review of ba4ac5e)
      if (st.held && st.held.has(jt.jid)) continue;
      const s = st.trig.get(jt.jid);
      const e = TM.events.armed(jt, s);
      if (e < 0) continue;
      const S = { t: tk, ta: s.ta, sol: out.sol, model: out.model, si: P.si, tank: (id) => byTank.get(id) };
      if (TM.events.holds(jt.conds[e], S)) fire(P, st, R, jt, e, tk);
    }
  }
  // event e of a junction fires at the time t: its table starts, in the log with the jump from the value in use (§4.5).
  // With resume 'current' (item 5 of D.10) the table starts at the first time τ* where it takes the value in use, or at
  // its first point when it never does; the log gives τ*
  function fire(P, st, R, jt, e, t) {
    const tb = jt.tables[e], from = st.used.get(jt.jid);
    let tau0 = 0;
    if (jt.resume === 'current') {
      const x = TM.tables.timeOfValue(tb, from, jt.o);
      if (x !== null) tau0 = x;
    }
    st.trig.set(jt.jid, TM.events.after(e, t, tau0));
    TM.record.log(R, t, 'j:' + jt.jid, 'event', 'core.time.log.table.started', { n: e + 1 });
    if (tau0 > 0) TM.record.log(R, t, 'j:' + jt.jid, 'info', 'core.time.log.table.resumed', { n: e + 1, tau: tau0 });
    const to = TM.tables.valueAt(tb, tau0, jt.o).v;
    if (differs(to, from)) TM.record.log(R, t, 'j:' + jt.jid, 'info', 'core.time.log.table.jump', { from, to, cat: jt.q.cat });
  }

  // the exact time of an event on the level or the volume of a tank (§5.3; an option of the forward method): where the
  // watched condition, false at tk, becomes true before tn (the volumes Vn at tn, limited to the tank). Over the step the
  // volume changes at the constant rate of its flows (tanks: Qnet), so the time is the one where the volume reaches that
  // of the threshold, t = tk + (V_threshold − V_k)/Qnet: a level is first turned into its volume, since the level of a
  // tank whose section changes with the height is not a straight line in time (T-29). Every condition that crosses at
  // that earliest time, within 10⁻⁹ of the step, fires there together ({ t, fired: [{ jt, e }] }), or null
  const LEVELS = ['tankLevel', 'surfaceElev', 'tankVolume'];
  // the device states of the step before for the model of this one: a junction whose special condition changed starts
  // again from its initial state (a PDCV held open by its special condition stayed open once a table of its drop took
  // over, and never controlled; item 14 of the review of ba4ac5e)
  function carried(prev, model) {
    const states = prev.sol.states;
    if (!states || !prev.model) return states;
    const was = new Map(prev.model.junctions.map((j) => [j.id, j.special || 'none']));
    let out = states;
    for (const j of model.junctions) {
      if (!was.has(j.id) || was.get(j.id) === (j.special || 'none') || !(j.id in states)) continue;
      if (out === states) out = Object.assign({}, states);
      delete out[j.id];
    }
    return out;
  }
  // the triggers in force for the model of a step: an event seen at a step of the clock takes effect at the next one
  // (T-07), so a step between two of the clock, at the exact time of a crossing, keeps it as it was (a clock event of
  // another network took effect at the crossing at 3 s instead of 4 s; item 4 of the review of ba4ac5e)
  function inForce(st) {
    if (!st.held || !st.held.size) return st.trig;
    const m = new Map(st.trig);
    for (const [id, x] of st.held) m.set(id, x);
    return m;
  }
  // a named event of a single comparison, under any number of negations, as that comparison (a negated one with the
  // opposite operator; review of b26d626, item 18, and item 64 of the review of ba4ac5e: "not below 0.32 m" was seen at
  // the next step of the clock only, and 80 L went in beyond the level), or null
  const NOT_OP = { '<': '>=', '<=': '>', '>': '<=', '>=': '<' };
  function single(n, neg = false) {
    if (n.cond) return !neg ? n.cond : NOT_OP[n.cond.op] ? Object.assign({}, n.cond, { op: NOT_OP[n.cond.op] }) : null;
    return n.op === 'not' && Array.isArray(n.of) && n.of.length === 1 ? single(n.of[0], !neg) : null;
  }
  function crossing(P, st, Vn, tk, tn, tanks, sol, model) {
    const found = [], tol = 1e-9 * (tn - tk);
    // a comparison on the level or the volume of a tank over the step: its truth at tk and, where it changes before tn,
    // the time and its truth after; null for another one, which the step reads as it is
    const leaf = (pc) => {
      if (!pc || pc.node || pc.second || !LEVELS.includes(pc.q) || !P.tankIndex.has(pc.id)) return null;
      const i = P.tankIndex.get(pc.id), T = P.tanks[i];
      const val = (V) => (pc.q === 'tankVolume' ? V : (pc.q === 'surfaceElev' ? T.zb : 0) + TM.tanks.levelOf(T, V));
      // the two ends compared as the events compare (valueOf): a level of 0.30000000000000004 m is not above 0.30 m, and
      // 0.7999999999999999 m reaches 0.8 m (items 41 and 63 of the review of ba4ac5e)
      const a = TM.events.snap(val(st.V[i]), pc.v), b = TM.events.snap(val(Vn[i]), pc.v);
      const at = TM.events.compare(pc.op, a, pc.v), after = TM.events.compare(pc.op, b, pc.v);
      if (a === b || at === after) return { at };
      // the volume of the threshold (a level within the tank, since the comparison changes between V_k and Vn)
      const Vth = pc.q === 'tankVolume' ? pc.v : TM.tanks.volumeOf(T, Math.min(T.H, Math.max(0, pc.v - (pc.q === 'surfaceElev' ? T.zb : 0))));
      const Q = tanks[i].Qnet;
      if (!(Q !== 0)) return { at };
      const t = tk + (Vth - st.V[i]) / Q;
      // at the step of the clock itself too: its tables then hold from it on (review of b26d626, item 19: the step there
      // was solved with the tables before, and a whole step of flow went in beyond the level)
      // (and at tk itself, a level that stands at the threshold of a strict comparison and moves through it: it was left
      // to the next step of the clock, and a tank took 4 m³ beyond its level; item 25 of the review of f1e1e59)
      if (!(t >= tk - tol && t <= tn + tol)) return { at };
      // a time within the rounding of an end of the interval is that end: a level reached at the step of the clock was
      // logged at 6.999999999999998 s, and one just after the start of a step added a step of its own at
      // 10.000000000000282 s (own review of 5c9c0b5, TODO)
      const tc = Math.min(Math.max(t, tk), tn);
      return { at, after, t: tc - tk <= tol ? tk : tn - tc <= tol ? tn : tc };
    };
    const byTank = new Map(tanks.map((x) => [x.jid, x]));
    for (const jt of P.jts) {
      if (st.held && st.held.has(jt.jid)) continue; // (its table waits for the next step of the clock: fireEvents)
      const s = st.trig.get(jt.jid), e = TM.events.armed(jt, s);
      const c0 = e < 0 ? null : jt.conds[e];
      if (!c0) continue;
      const pc = c0.node ? single(c0.node) : c0;
      if (pc && !pc.node) {
        // one comparison: the time its level reaches the threshold, the comparison false at tk and true at tn
        const x = leaf(pc);
        if (x && x.t !== undefined && x.after) found.push({ t: x.t, jt, e });
        continue;
      }
      if (!c0.node) continue;
      // an event of and, or and not on levels: the times its levels cross their thresholds, in order, and the first at
      // which the whole event holds, in three values, its other comparisons as the step reads them. Only an event of one
      // comparison was followed, so "A or B" fired at the next step of the clock and 80 L went into each tank beyond the
      // level of A (item 7 of the review of 3ceb0df)
      const S = { t: tk, ta: s.ta, sol, model, si: P.si, tank: (id) => byTank.get(id) };
      const parts = new Map();
      const walk = (n) => { if (n.cond) parts.set(n.cond, leaf(n.cond)); else (n.of || []).forEach(walk); };
      walk(c0.node);
      const holdsAt = (n, t) => {
        if (n.cond) { const x = parts.get(n.cond); return !x ? TM.events.truth(n.cond, S) : x.t !== undefined && t >= x.t ? x.after : x.at; }
        return TM.events.join(n.op, n.of.map((y) => holdsAt(y, t)));
      };
      const times = [...new Set([...parts.values()].filter((x) => x && x.t !== undefined).map((x) => x.t))].sort((p, q) => p - q);
      const t = times.find((x) => holdsAt(c0.node, x) === true);
      if (t !== undefined) found.push({ t, jt, e });
    }
    if (!found.length) return null;
    const t = Math.min(...found.map((x) => x.t));
    return { t, fired: found.filter((x) => x.t - t <= tol).map(({ jt, e }) => ({ jt, e })) };
  }

  // ---------- the run
  function start(eff, opts = {}) {
    const P = prepare(eff);
    if (P.errors.length) {
      const res = { ok: false, errors: P.errors, warnings: [] };
      return { N: 0, k: 0, done: true, step: () => ({ done: true, k: 0, N: 0 }), cancel() {}, result: () => res };
    }
    const R = TM.record.create(P);
    const st = {
      V: P.tanks.map((T) => T.V0),
      tankState: P.tanks.map((T) => stateOfV(T, T.V0)),
      // the gas of the closed tanks: its constant, the valve open (relief or vent) and the relief pressure in use
      C: P.tanks.map((T) => (T.closed ? T.C0 : NaN)),
      valve: P.tanks.map(() => ''),
      pMax: P.tanks.map((T) => (T.closed ? T.pMax : Infinity)),
      // the gas of the finite vessels: mass, internal energy, temperature, pressure and volume
      vM: P.vessels.map((Vs) => Vs.M0), vU: P.vessels.map((Vs) => Vs.U0), vT: P.vessels.map((Vs) => Vs.T0), vP: P.vessels.map((Vs) => Vs.P0), vV: P.vessels.map((Vs) => Vs.V0),
      trig: new Map(P.jts.map((jt) => [jt.jid, TM.events.initial(jt, P.t0)])),
      closed: new Set(),
      // the value each junction with time data uses: at the start, that of the model, its special condition included
      used: new Map(P.jts.map((jt) => [jt.jid, jt.inUse])),
    };
    for (const T of P.tanks) R.totals.tanks[T.jid] = { V0: T.V0, Vf: T.V0, Vin: 0, Vout: 0, over: 0, def: 0, sumQ: 0 };
    for (const Vs of P.vessels) R.totals.tanks[Vs.jid] = { vessel: true, M0: Vs.M0, Mf: Vs.M0, Min: 0, Mout: 0, sumM: 0 };
    initialWarnings(P, R);
    // what the tables gave in a step: the value in use, and the warnings of data that end or are extrapolated; the relief
    // pressure of a closed tank that follows a table becomes the one of the tank
    const sink = {
      value(jt, v, past) {
        st.used.set(jt.jid, v);
        if (jt.what === 'pMax' && P.tankIndex.has(jt.jid)) st.pMax[P.tankIndex.get(jt.jid)] = v;
        if (past === 'held') TM.record.warnOnce(R, 'caution', 'core.time.warn.dataEnd', { id: jt.jid }, 'j:' + jt.jid);
        if (past === 'extrapolated') TM.record.warnOnce(R, 'warning', 'core.time.warn.extrapolated', { id: jt.jid }, 'j:' + jt.jid);
      },
    };
    let k = 0, prev = null, info = { states: null, control: null, check: null, closed: new Set(), unsup: new Set() }, wasOn = null;
    let done = false, result = null;
    const job = { N: P.N, k: 0, done: false };

    function finish(stopped) {
      done = true; job.done = true;
      result = makeRun(P, R, st, stopped);
    }

    // the step solved now: k of the clock, or the exact time of an event between k and k + 1 (sub, at tSub)
    // redo: the first step solved again at its own time with the tables of the events of a crossing there (k = 0.5), its
    // sample still that of step 0: as a step between, run.indexOf(0) and run.snapshot(0) found no step 0 (review of
    // 3ceb0df, TODO)
    let sub = false, tSub = NaN, redo = false;
    // the phases seen at the crossings solved again at one time: a phase seen twice there is a cycle that never moves the
    // time on (two levels of on and off equal: each table makes the other condition true at once, and the run turned
    // forever at 2 s; item 32 of the review of ba4ac5e)
    let loopT = NaN, loopSeen = null;
    // the time of the last step taken (the start of the interval of the central method) and the connection uncovered at
    // the step between solved now (centralStep)
    let tLast = P.t0, fixedEnd = null;
    function advance() {
      if (!sub && !redo) st.held = null;
      const tk = sub ? tSub : P.timeOf(k);
      const kk = sub || redo ? k + 0.5 : k; // a step between two of the clock is never the first one
      const central = P.method === 'central' && k > 0, implicit = P.method === 'implicit' && k > 0;
      const levels = P.tanks.map((T, i) => TM.tanks.levelOf(T, st.V[i]));
      let out = central ? centralStep(P, st, k, tk, prev, sink, tLast, sub ? fixedEnd : null) : implicit ? implicitStep(P, st, k, tk, prev, sink) : solveStep(P, st, kk, tk, levels, prev, sink);
      if (!out.ok) return finish({ k, t: tk, reason: 'error', errors: out.errors.concat(vesselNotes(P, st)) });
      if (out.forwardStep) TM.record.warnOnce(R, 'caution', central ? 'core.time.warn.centralForward' : 'core.time.warn.implicitForward', { t: fmtT(tk) });
      // a connection uncovered within the interval of the central method: the step between, at that time, comes first
      if (out.split) { sub = true; tSub = out.split.t; fixedEnd = out.split; return; }
      if (k === 0 && !sub && !redo) {
        const err = resolveStart(P, st, R, out);
        if (err) return finish({ k, t: tk, reason: 'error', errors: [err] });
        // the first step again, with the tanks and vessels at the state found (own review of 8d6f206): their free node
        // joined every pipe at one elevation, so a pipe connected higher up (by elevation or by depth) had the pressure
        // of its end off by the column between them, at the start and in its extremes (0.49 bar for 5 m of water), and a
        // connection above the surface found was wet. The flows stay those found while every connection is under that
        // surface; the forward method starts from the flows of the step. The snapshot of the step takes the same model
        if (P.tanks.some((T) => T.free) || P.vessels.some((Vs) => Vs.free)) {
          const freeV = P.vessels.map((Vs, i) => (Vs.free ? i : -1)).filter((i) => i >= 0);
          for (const T of P.tanks) T.free = false;
          for (const Vs of P.vessels) Vs.free = false;
          const lv = P.tanks.map((T, i) => TM.tanks.levelOf(T, st.V[i]));
          out = solveStep(P, st, 0, tk, lv, out, sink);
          if (!out.ok) return finish({ k, t: tk, reason: 'error', errors: out.errors.concat(vesselNotes(P, st)) });
          if (freeV.length) out = balanceVessels(P, st, R, freeV, out, (xs) => solveStep(P, st, 0, tk, lv, out, sink, xs));
        }
      }
      // the forward method: a relief or a vent that acts at tk (a relief pressure a table lowered there) lets the gas out
      // at tk, so the interval starts from the gas the step was solved with, and the log tells it at tk (review of b96997b,
      // item 4). A step that only confirms the valve of the interval before changes nothing
      if (P.method === 'forward' && (k > 0 || sub || redo)) {
        out.gas.forEach((g, i) => {
          if (!g || !g.valve) return;
          st.C[i] = g.C;
          logValve(R, tk, P.tanks[i], st.valve[i], g.valve);
          st.valve[i] = g.valve;
        });
      }
      if (central) {
        const nx = tanksAfter(P, st, out.lims, tk);
        if (nx.error) return finish({ k, t: tk, reason: 'error', errors: [nx.error] });
        commit(P, st, R, nx, tk);
      }
      const last = k === P.N && !sub;
      const tanks = tankInfo(P, st, out).concat(vesselInfo(P, st, out, tk));
      const now = infoOf(P, st, out);
      logChanges(P, R, tk, info, now, out.model);
      if (P.method === 'forward') swingVessels(P, R, tk, tanks);
      info = now;
      // the phases the step was solved with, then the events seen on it (§5.3)
      const raw = [...st.trig].map(([id, s]) => [id, Object.assign({}, s)]);
      const trig = [...inForce(st)].map(([id, s]) => [id, Object.assign({}, s)]);
      const logN = R.events.length;
      if (!last) fireEvents(P, st, R, out, tk, tanks);
      // the events seen at a step of the clock wait for the next one also through the steps between
      if (!sub && !redo) {
        st.held = new Map();
        for (const [id, x] of raw) if (JSON.stringify(st.trig.get(id)) !== JSON.stringify(x)) st.held.set(id, x);
      }
      // the end of the interval this step stands for: the next step of the clock, or with the exact time of events the
      // crossing of a level before it (forward method)
      let tn = last ? tk : P.timeOf(k + 1), cross = null, uncover = null;
      // a connection of a tank uncovered before the end of the interval (the forward method): the interval stops there
      // (item 40 of the review of ba4ac5e). It comes first, so that the crossings of the events are sought within that
      // interval, at the volumes it reaches: the level was taken on below the connection, and a level "below" the
      // connection, which it never was, fired there (item 8 of the review of 3ceb0df)
      if (P.method === 'forward' && !last) {
        uncover = uncovering(P, st.V, out.sol, tk, tn);
        if (uncover) tn = uncover.t;
      }
      if (P.exact && !last) {
        const Vn = P.tanks.map((T, i) => limit(T, st.V[i] + (tn - tk) * tanks[i].Qnet).V);
        cross = crossing(P, st, Vn, tk, tn, tanks, out.sol, out.model);
        // a crossing before the connection is uncovered comes first (the connection is sought again after it)
        if (cross) { if (uncover && cross.t < tn - 1e-9 * (tn - tk)) uncover = null; tn = cross.t; }
        // the crossing at tk itself: its events fire there, and the step at tk is solved again with their tables before
        // the interval (nothing of this step is recorded yet)
        if (cross && tn <= tk) {
          // only the events of the crossing apply at tk: the others seen at tk wait for the next step as ever, so they are
          // seen again when tk is solved again (a clock event of another network took effect at tk and halved its
          // volume; item 4 of the review of ba4ac5e)
          st.trig = new Map(raw.map(([id, x]) => [id, Object.assign({}, x)]));
          R.events.length = logN;
          for (const x of cross.fired) fire(P, st, R, x.jt, x.e, tk);
          if (loopT !== tk) { loopT = tk; loopSeen = new Set(); }
          const seen = JSON.stringify([...st.trig].map(([id, x]) => [id, x.phase]));
          if (loopSeen.has(seen)) {
            const ids = [...new Set(cross.fired.map((x) => x.jt.jid))].map((id) => 'J' + id).join(', ');
            return finish({ k, t: tk, reason: 'error', errors: [tr('core.time.eventLoop', { ids, t: fmtT(tk) })] });
          }
          loopSeen.add(seen);
          // (the step of the clock stays one: solved again as itself, its sample not an exact one; the first step with the
          // tables of those events, which a first step never takes)
          if (!sub && k === 0) redo = true;
          return;
        }
      }
      // the interval this step stands for: [t_k, t_k+1] with the forward method, [t_k−1, t_k] with the central and the
      // implicit ones (whose first step stands for no interval)
      // the forward method: the state at the end of the interval, all of it found first; when some of it cannot be, the
      // run stops at tk and the interval counts for nothing (review of d581ce0, H6)
      let nextT = null, nextV = null, stop = null;
      if (P.method === 'forward' && !last) {
        nextT = tanksAfter(P, st, P.tanks.map((T, i) => limit(T, st.V[i] + (tn - tk) * tanks[i].Qnet)), tn);
        nextV = nextT.error ? null : vesselsAfter(P, st, tanks.filter((x) => x.vessel), tk, tn);
        stop = nextT.error || nextV.error || null;
      }
      const w = stop ? 0 : central || implicit ? tk - tLast : P.method !== 'forward' ? 0 : tn - tk;
      // A step the central or the implicit method took as the forward method takes it moved its tanks and vessels with the
      // flows of the step before: its interval counts with those flows, as the forward method counts the interval after a
      // step. With the flows of the step itself the totals did not close: a vessel blown down with one iteration a step
      // lost 1.1006 kg and delivered 1.0900 kg (own review of 6d47b58)
      const back = !!out.forwardStep && w > 0 && !!prev && !!prev.tanksInfo;
      if (back) TM.record.recordTotals(R, P, w, prev.sol, prev.model, prev.tanksInfo, wasOn, tk);
      wasOn = TM.record.recordTotals(R, P, back ? 0 : w, out.sol, out.model, tanks, wasOn, tk);
      out.tanksInfo = tanks;
      TM.record.recordExtremes(R, tk, out.sol, tanks);
      TM.record.recordStepWarnings(R, tk, out.sol);
      if (sub || TM.record.isRecorded(k, P.N, P.saveEvery)) {
        // a step between stands between two steps of the clock, the first of them recorded: k and k + 1 with the forward
        // method, k − 1 and k with the central one, whose interval ends at step k (its split of the first interval read
        // between steps 1 and 2; review of 3ceb0df, TODO)
        TM.record.recordSeries(R, sub && central ? k - 1 : k, tk, out.sol, tanks, P.jts.map((jt) => ({ jid: jt.jid, v: st.used.get(jt.jid) })), sub);
        R.snaps.push({ k, sub, again: redo, t: tk, levels: out.levels, press: out.press, vessels: out.vessels, trig, closed: [...st.closed], states: out.sol.states, tanks });
      }
      if (k === 0 && !sub) memoryCheck(P, R, out.sol);
      tLast = tk; redo = false;
      // (a step between of the central method comes before step k, whose interval it splits: k is solved next)
      if (fixedEnd) { fixedEnd = null; sub = false; prev = out; return; }
      if (last) return finish(null);
      if (stop) return finish({ k: k + 1, t: tn, reason: 'error', errors: [stop] });
      if (nextT) {
        commit(P, st, R, nextT, tn);
        nextV.states.forEach((s, i) => setVessel(st, i, s));
      }
      prev = out;
      if (cross) {
        // the events fire at their exact time, and the step there is solved with their tables: a step between two of the
        // clock, or the next step of the clock itself when the crossing falls on it (one sample there)
        for (const x of cross.fired) { if (st.held) st.held.delete(x.jt.jid); fire(P, st, R, x.jt, x.e, tn); }
        if (tn < P.timeOf(k + 1) - 1e-9 * (P.timeOf(k + 1) - tk)) { sub = true; tSub = tn; return; }
      }
      if (uncover) { sub = true; tSub = tn; return; }
      sub = false;
      k++;
      job.k = k;
    }

    job.step = (budgetMs = Infinity) => {
      const t1 = now();
      while (!done) {
        advance();
        if (now() - t1 >= budgetMs) break;
      }
      return { done, k, N: P.N };
    };
    job.cancel = () => { if (!done) finish({ k, t: sub ? tSub : P.timeOf(k), reason: 'cancel', errors: [] }); };
    job.result = () => result;
    return job;
  }

  // a caution when the recorded series would take more than MEMORY_LIMIT (§8.4)
  function memoryCheck(P, R, sol) {
    const mb = estimateBytes(P.N, P.saveEvery, sol, P.tanks.length + P.vessels.length) / 1e6;
    if (mb * 1e6 > MEMORY_LIMIT) TM.record.warnOnce(R, 'caution', 'core.time.warn.memory', { mb: Math.round(mb) });
  }
  // bytes of the series: recorded steps × numeric fields of the objects × 8
  function estimateBytes(N, every, sol, nTanks) {
    let fields = nTanks * (TM.record.TANK_FIELDS.length + TM.record.GAS_FIELDS.length);
    for (const kind of TM.record.KINDS) for (const id in sol[kind]) for (const f in sol[kind][id]) if (typeof sol[kind][id][f] === 'number') fields++;
    return TM.record.recordedCount(N, every) * fields * 8;
  }

  // the result of a run, complete or stopped
  function makeRun(P, R, st, stopped) {
    const n = R.n;
    const cut = (o) => { for (const k in o) for (const id in o[k]) for (const f in o[k][id]) o[k][id][f] = o[k][id][f].subarray(0, n); return o; };
    P.tanks.forEach((T, i) => {
      const o = R.totals.tanks[T.jid];
      o.Vf = st.V[i]; o.dV = o.Vf - o.V0;
      o.closure = o.sumQ - (o.Vf - o.V0 + o.over - o.def);
    });
    // a gas vessel: its mass balance
    P.vessels.forEach((Vs, i) => {
      const o = R.totals.tanks[Vs.jid];
      o.Mf = st.vM[i]; o.dM = o.Mf - o.M0;
      o.closure = o.sumM - o.dM;
    });
    TM.cost.finish(R.totals, P);
    const cache = new Map();
    // the first guess of guessOf from the series of the recorded step i
    const recordedGuess = (i) => {
      const g = { pipes: {}, elems: {} }, S = R.series;
      for (const id in S.pipes) { const m = S.pipes[id].m ? S.pipes[id].m[i] : NaN; if (m && Number.isFinite(m)) g.pipes[id] = m; }
      for (const id in S.junctions) {
        const f = S.junctions[id], m = f.m ? f.m[i] : NaN;
        if (f.Q && Number.isFinite(f.Q[i]) && m && Number.isFinite(m)) g.elems[id] = m;
      }
      return g;
    };
    const run = {
      ok: n > 0, errors: n > 0 ? [] : (stopped && stopped.errors) || [], N: P.N, method: P.method, saveEvery: P.saveEvery, t0: P.t0, tf: P.tf, dt: P.dt,
      times: R.times.subarray(0, n), steps: R.steps.subarray(0, n), exact: R.exact.subarray(0, n), series: cut(R.series),
      extremes: R.extremes, totals: R.totals, events: R.events, warnings: TM.record.warningsOf(R), stopped: stopped || null,
      tanks: P.tanks.map((T) => ({ jid: T.jid, zb: T.zb, H: T.H, Vmax: T.Vmax, V0: R.totals.tanks[T.jid].V0, closed: T.closed })),
      vessels: P.vessels.map((Vs) => ({ jid: Vs.jid, V: Vs.V0, M0: Vs.M0, thermal: Vs.thermal })), gas: P.gas,
      // the index of the recorded step k of the clock (−1: not recorded)
      indexOf(k) { for (let i = 0; i < n; i++) if (R.steps[i] === k && !R.exact[i]) return i; return -1; },
      // the full steady result of the recorded step k, solved again from its snapshot (§9.1), with the time it stands for
      snapshot(k) { const i = run.indexOf(k); return i < 0 ? null : run.snapshotAt(i); },
      // the same, by the index of the recorded step (a step at the exact time of an event has one too)
      snapshotAt(i) {
        if (cache.has(i)) return cache.get(i);
        const s = R.snaps[i];
        const model = run.modelAt(i);
        if (!model) return null;
        // from the flows the run accepted at that step (its series), so that a model of two roots gives the same one
        // (review of 5929e16, item 6); the compressible mode solves without a guess, as the run does
        const sol = PumpIt.solver.run(model, { guess: P.gas ? undefined : recordedGuess(i), dirs: P.gas ? dirsOf(recordedGuess(i).pipes) : undefined, states: s.states, dropUnsupplied: true, logsDry: true });
        sol.time = { k: s.k, sub: s.sub, t: s.t, tanks: s.tanks };
        cache.set(i, sol);
        if (cache.size > 8) cache.delete(cache.keys().next().value);
        return sol;
      },
      // the model of the recorded step i as it was solved: its tables over time at that time, the levels of its tanks
      // and its closed pipes (a new copy at each call, null for a step without a snapshot). The pump chart draws its
      // curves from it (src/ui/charts/pump-chart.js).
      modelAt(i) {
        const s = R.snaps[i];
        if (!s) return null;
        const view = { trig: new Map(s.trig), closed: new Set(s.closed), press: s.press, vessels: s.vessels };
        return TM.inputs.stepModel(P, view, s.sub || s.again ? s.k + 0.5 : s.k, s.t, s.levels, null);
      },
    };
    return run;
  }

  function run(eff, opts = {}) {
    const job = start(eff, opts);
    job.step(Infinity);
    return job.result();
  }

  // the size of a run before it is made: its steps, the recorded ones and the memory of their series (sol: a steady result
  // of the model, for the fields of its objects)
  function estimate(eff, sol) {
    const tc = eff.solution.time;
    const sec = (x) => U.toSI(x.value, x.unit, 'time');
    let N = NaN;
    try { N = Math.ceil((sec(tc.stop) - sec(tc.start)) / sec(tc.step) - 1e-9); } catch (e) { /* incomplete control: no estimate */ }
    if (!(N >= 1) || !(tc.saveEvery >= 1)) return { N: NaN, recorded: NaN, bytes: NaN };
    const gas = M.isCompressible(eff);
    const nT = eff.junctions.filter((j) => timeDef(j) && timeDef(j).tank && (gas ? TM.vessels.isFinite(j) : TM.tanks.isFinite(j))).length;
    return { N, recorded: TM.record.recordedCount(N, tc.saveEvery), bytes: sol ? estimateBytes(N, tc.saveEvery, sol, nT) : NaN };
  }

  // the checklist item of the time control (§3; src/core/model/validation.js adds it when the simulation is on), with
  // the tariff of the energy cost and the named events of the model
  function checkControl(tc, eff) {
    const out = [];
    const ok = (x) => x && Number.isFinite(x.value) && U.has('time', x.unit);
    const sec = (x) => U.toSI(x.value, x.unit, 'time');
    if (!ok(tc.start) || sec(tc.start) < 0) out.push('start');
    if (!ok(tc.stop) || (ok(tc.start) && !(sec(tc.stop) > sec(tc.start)))) out.push('stop');
    if (!ok(tc.step) || !(sec(tc.step) > 0)) out.push('step');
    else if (ok(tc.start) && ok(tc.stop) && sec(tc.stop) > sec(tc.start)) {
      const span = sec(tc.stop) - sec(tc.start);
      if (sec(tc.step) > span * (1 + 1e-12)) out.push('stepLong');
      else if (Math.ceil(span / sec(tc.step) - 1e-9) > MAX_STEPS) out.push('tooMany');
    }
    if (!(Number.isInteger(tc.saveEvery) && tc.saveEvery >= 1)) out.push('saveEvery');
    if (!M.TIME_METHODS.includes(tc.method)) out.push('method');
    // the parameters of the iterations: of the central method, and of the implicit one (no absolute tolerance)
    if (tc.method === 'central' || tc.method === 'implicit') {
      if (!(tc.relTol > 0)) out.push('relTol');
      if (tc.method === 'central' && !(tc.absTol && Number.isFinite(tc.absTol.value) && tc.absTol.value > 0 && U.has('length', tc.absTol.unit))) out.push('absTol');
      if (!(Number.isInteger(tc.maxIter) && tc.maxIter >= 1)) out.push('maxIter');
    }
    if (!(tc.relax > 0 && tc.relax <= 1)) out.push('relax');
    if (!M.DATA_END.includes(tc.dataEnd)) out.push('dataEnd');
    if (tc.tariff && tc.tariff.use) for (const k of TM.cost.check(tc.tariff)) out.push(k);
    if (eff) for (const k of TM.events.checkNamed(eff)) out.push(k);
    return out;
  }

  Object.assign(TM, { MAX_STEPS, DAY, prepare, start, run, estimate, checkControl });
})(typeof window !== 'undefined' ? window : globalThis);
