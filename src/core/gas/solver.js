// Compressible mode: the calculation of a model in the compressible regime (appendix C: PumpIt.solver.run hands the
// model over when its regime is 'compressible'). The pipeline is the one of the incompressible mode:
//   prepare (network.js) → [configure devices → analyze (connectivity.js) → pressures (newton.js; in the adiabatic model
//   inside the loop of the node temperatures, §10.3) → review devices] until the device states settle → postprocess
// The first pressures come from the linear theory of gas networks on P² (a few passes with linearised links).
(function (root) {
  const PumpIt = root.PumpIt;
  const S = PumpIt.solver, Gas = PumpIt.gas;
  const { t } = PumpIt.i18n;
  const keyOf = (lk) => (lk.stateKey !== undefined ? lk.stateKey : lk.jid);

  // Control valves that cannot control (a gas issue left open by the review of a952425): with a PRV or a PSV whose
  // supply is below its setting, or an FCV whose flow the network cannot pass, there is no solution with the valve
  // controlling, so the review that would open or close it (as for a liquid) never came. The states with every valve
  // that may leave its control (of the keys `only`, when given) at the first state it may take then (`fail` of its
  // device) that it has not taken yet (`tried`: key → states, updated here), or null when none would change
  function failStates(prep, st, tried, only) {
    let next = null;
    for (const lk of prep.links) {
      if (!lk.device || !lk.device.fail || lk.isolated) continue;
      const k = keyOf(lk);
      if (only && !only.has(String(k))) continue;
      const had = tried.get(String(k)) || new Set();
      const s = (lk.device.fail(lk, st[k], false) || []).find((c) => !had.has(c));
      if (!s) continue;
      tried.set(String(k), had.add(s));
      next = next || Object.assign({}, st); next[k] = s;
    }
    return next;
  }

  // a network without a solution where a valve of "always control" controls: the messages naming the valves that do not
  // control in the solution without the option, or none when it has no solution either
  function alwaysControlErrors(eff, prep, st, opts) {
    const ids = prep.links.filter((lk) => lk.device && lk.device.fail && !lk.isolated && lk.j && lk.j.alwaysControl
      && lk.device.fail(lk, st[keyOf(lk)], true)).map((lk) => lk.jid);
    if (!ids.length) return [];
    const free = Object.assign({}, eff, { junctions: eff.junctions.map((j) => (ids.includes(j.id) ? Object.assign({}, j, { alwaysControl: false }) : j)) });
    const r = solveOnce(free, { raw: true, states: opts.states, noForced: true });
    if (!r.ok || !r.res.converged) return [];
    const state = (s) => t('junctions.states.' + (s === 'open' ? 'fullyOpen' : 'closed'));
    return ids.filter((id) => r.st[id] !== 'control').map((id) => t('core.gas.cannotControl', { id, ctype: eff.junctions.find((j) => j.id === id).ctype, state: state(r.st[id]) }));
  }

  // scales of the residual: pressures [Pa] and mass flows [kg/s]
  function scales(prep) {
    const { cx, nodes, links } = prep;
    const Pfix = nodes.filter((n) => n.kind === 'fixed').map((n) => n.value)
      .concat(links.filter((l) => l.mode === 'pDown' || l.mode === 'pUp' || l.controlMode === 'pDown' || l.controlMode === 'pUp').map((l) => l.value));
    const Pmean = Pfix.length ? Pfix.reduce((a, b) => a + b, 0) / Pfix.length : prep.env.patm;
    const Pmax = Pfix.length ? Math.max(...Pfix) : Pmean, Pmin = Pfix.length ? Math.min(...Pfix) : Pmean;
    const rho = Pmean / (cx.ZR * cx.T);
    let mRef = 0, nP = 0, mFix = 0;
    for (const l of links) {
      if (l.kind === 'pipe') { mRef += rho * l.P.A * l.P.N * 10; nP++; } // 10 m/s, a usual gas velocity
      if (l.mode === 'fixedFlow' || l.controlMode === 'fixedFlow') mFix += Math.abs(l.value || 0);
    }
    for (const n of nodes) if (n.ext) mFix += Math.abs(n.ext.m || 0) + Math.abs((n.ext.Q || 0) * rho);
    return {
      Pmean, Pscale: Math.max(1e3, Pmax - Pmin, 0.01 * Pmean),
      Mscale: Math.max(1e-9, (nP ? mRef / nP : rho * 1e-3) + mFix), rho,
    };
  }

  // A pipe between nodes of two kinds of pressure (static and stagnation) whose losses may fall below one velocity head
  // has its flow as an unknown (network.js). At zero flow its relation is flat, and with its losses below a velocity
  // head it has a second root: the gas carried by its own velocity from the lower pressure to the higher. The linear
  // theory takes it as a loss of F + 1 velocity heads (the velocity head of its static end), and its first flow follows
  // the pressures of its ends through that relation, in the direction they give, as for a liquid (review of a952425)
  const twoKinds = (prep, l) => !!l.marched && prep.nodes[l.a].pk !== prep.nodes[l.b].pk;
  // gas column of a pipe in u = P²: u_b = col2·u_a at rest
  const col2Of = (cx, l) => (l.kind === 'pipe' && l.d && l.d.dz ? Math.exp(-2 * cx.g * l.d.dz / (cx.ZR * cx.T)) : 1);
  // C of a duct link in m² = C·Δu (f = 0.02 when its friction depends on the flow), with `extra` velocity heads, in the
  // direction i (0 forward, 1 reverse)
  function ductC(cx, l, extra, i = 0) {
    const d = l.d, A = d.A[i] * d.N;
    const F = (d.L > 0 ? (d.fm === 'explicit' ? d.fx : d.fm === 'none' ? 0 : 0.02) * d.L / d.D[i] : 0) + d.K[i] + extra;
    return A * A / (cx.ZR * cx.T * Math.max(F, 0.1));
  }

  // first flows of the pipes of two kinds of ends that have none, or none but zero: from the pressures of their ends
  // (those of the guess at the free nodes). A copy of the guess, which may belong to the caller
  function startFlows(prep, guess, sc) {
    const { cx, nodes, links } = prep;
    let m = null;
    const Pof = (ix) => (nodes[ix].kind === 'free' ? guess.P.get(ix) ?? sc.Pmean : nodes[ix].value);
    for (const l of links) {
      if (l.isolated || l.mode === 'closed' || !twoKinds(prep, l) || Math.abs(guess.m.get(l)) > 1e-12 * sc.Mscale) continue;
      const Pa = Pof(l.a), Pb = Pof(l.b);
      if (!(Pa > 0 && Pb > 0)) continue;
      const du = col2Of(cx, l) * Pa * Pa - Pb * Pb;
      m = m || new Map(guess.m);
      m.set(l, Math.sign(du) * Math.sqrt(ductC(cx, l, 1, du < 0 ? 1 : 0) * Math.abs(du)));
    }
    return m ? Object.assign({}, guess, { m }) : guess;
  }

  // pipes whose flow is an unknown, marched from one end, that choked on the way of a Newton method that did not reach
  // a solution: that relation has no value beyond the critical flow. They become ordinary pipes, their flow following
  // their pressures up to the critical flow (choked, the flow goes from the higher pressure to the lower). Whether any did
  // The direction each takes is that of its flow in the first guess, kept while that flow can run (a node of static
  // pressure feeds a flow faster than its rest pressure gives): two pipes in series, choked, took the second backwards
  // when the pressure at their end rose above the static pressure between them, and the network found no solution (item
  // 50 of the review of ba4ac5e). Without a solution so, the directions are let go (free)
  function unmarch(list, guess) {
    let any = false;
    for (const l of list || []) {
      if (!l.marched) continue;
      l.marchSave = { mode: l.mode, value: l.value, con: l.con, conScale: l.conScale, column: l.column };
      Object.assign(l, { mode: 'loss', marched: false, con: undefined, conScale: undefined, column: undefined });
      const g = guess && guess.m ? guess.m.get(l) : 0;
      if (g) l.cache = { dir: Math.sign(g), G: 0, keep: true };
      any = true;
    }
    return any;
  }

  function free(links) {
    const kept = links.filter((l) => l.cache && l.cache.keep);
    for (const l of kept) l.cache = {};
    return kept.length > 0;
  }

  // first pressures: the linear theory on u = P² (isothermal closed form without the acceleration term, f = 0.02),
  // m² = C·Δu linearised as m = (C/|m_ref|)·Δu and repeated a few times with the flows it gives
  function initialGuess(prep, sc) {
    const { cx, nodes, links } = prep;
    const free = nodes.filter((n) => !n.isolated && n.kind === 'free');
    const col = new Int32Array(nodes.length).fill(-1);
    free.forEach((nd, i) => { col[nd.ix] = i; });
    const nF = free.length;
    const P = new Map();
    if (!nF) return { P, m: new Map() };
    const ZRT = cx.ZR * cx.T;
    const live = links.filter((l) => !l.isolated && l.mode !== 'closed');
    // links whose flow follows the pressures in this theory: those of the mode 'loss', and the pipes of two kinds of ends
    const lossy = (l) => l.mode === 'loss' || twoKinds(prep, l);
    // C of every link that carries a flow following the pressures; constraint links tie their nodes strongly
    const Cof = (l) => {
      if (l.rel === 'nozzle') return l.CdA * l.CdA / ZRT;
      if (l.rel === 'duct' && l.d) return ductC(cx, l, twoKinds(prep, l) ? 1 : 0);
      return 1e-6;
    };
    const C = new Map(live.map((l) => [l, Cof(l)]));
    const col2 = (l) => col2Of(cx, l);
    const mref = new Map(live.map((l) => [l, sc.Mscale]));
    // links that impose a relation between the pressures of their nodes, linear in u: a ratio (u_b = r²·u_a), a set
    // pressure (u = set²) or a tie or set difference (u_a − u_b = 2·P̄·ΔP); their flows are unknowns of the system too
    const rel = live.filter((l) => !lossy(l) && (l.mode === 'ratio' || l.mode === 'pDown' || l.mode === 'pUp' || l.mode === 'dP') && (col[l.a] >= 0 || col[l.b] >= 0));
    const nR = rel.length, n = nF + nR;
    let u = new Float64Array(nF).fill(sc.Pmean * sc.Pmean), mrel = new Float64Array(nR);
    const uOf = (ix) => (col[ix] >= 0 ? u[col[ix]] : nodes[ix].value * nodes[ix].value);
    for (let pass = 0; pass < 12; pass++) {
      const A = new Float64Array(n * n), b = new Float64Array(n);
      // rows of the free nodes: Σ c·(u_i − u_j) + flows of the relation links out − in = external flow into i
      for (const l of live) {
        const ia = col[l.a], ib = col[l.b];
        if (l.mode === 'fixedFlow') { if (ia >= 0) b[ia] -= l.value || 0; if (ib >= 0) b[ib] += l.value || 0; continue; }
        if (!lossy(l)) continue;
        const c = C.get(l) / mref.get(l), r2 = col2(l);
        if (ia >= 0) { A[ia * n + ia] += c * r2; if (ib >= 0) A[ia * n + ib] -= c; else b[ia] += c * uOf(l.b); }
        if (ib >= 0) { A[ib * n + ib] += c; if (ia >= 0) A[ib * n + ia] -= c * r2; else b[ib] += c * r2 * uOf(l.a); }
      }
      free.forEach((nd, i) => { if (nd.ext) b[i] += (nd.ext.m || 0) + (nd.ext.Q || 0) * sc.rho; });
      // rows of the relation links
      rel.forEach((l, k) => {
        const r = nF + k, ia = col[l.a], ib = col[l.b];
        if (ia >= 0) A[ia * n + r] += 1;
        if (ib >= 0) A[ib * n + r] -= 1;
        const put = (ix, coef) => { if (col[ix] >= 0) A[r * n + col[ix]] += coef; else b[r] -= coef * uOf(ix); };
        if (l.mode === 'ratio') { const g = l.initRatio > 0 ? l.initRatio : 1; put(l.b, 1); put(l.a, -g * g); }
        else if (l.mode === 'pDown') { put(l.b, 1); b[r] += l.value * l.value; }
        else if (l.mode === 'pUp') { put(l.a, 1); b[r] += l.value * l.value; }
        else if (l.column) { put(l.b, 1); put(l.a, -l.column * l.column); }
        else { put(l.a, 1); put(l.b, -1); b[r] += 2 * sc.Pmean * (l.value || 0); }
        if (!A.subarray(r * n, r * n + n).some((v) => v !== 0)) { A[r * n + r] = 1; b[r] = 0; }
      });
      for (let i = 0; i < n; i++) if (!A.subarray(i * n, i * n + n).some((v) => v !== 0)) { A[i * n + i] = 1; b[i] = i < nF ? sc.Pmean * sc.Pmean : 0; }
      const x = S.solveDense(A, b, n);
      if (!x) break;
      const floor = (0.05 * sc.Pmean) ** 2;
      u = x.slice(0, nF).map((v) => Math.max(v, floor));
      mrel = x.slice(nF);
      for (const l of live) {
        if (!lossy(l)) continue;
        const du = Math.abs(col2(l) * uOf(l.a) - uOf(l.b));
        // the flows swing from one pass to the next: the average of the old and the new one damps them
        mref.set(l, Math.max((mref.get(l) + Math.sqrt(C.get(l) * du)) / 2, 1e-6 * sc.Mscale));
      }
    }
    free.forEach((nd, i) => P.set(nd.ix, Math.sqrt(u[i])));
    return { P, m: new Map(rel.map((l, k) => [l, mrel[k]])) };
  }

  // stagnation temperatures of the free nodes for the given flows (adiabatic model, §10.3): the mass-weighted mix of
  // what flows into each node (upwind); fixed nodes keep the temperature of their source. A link may raise the
  // temperature of what it carries (lk.T0ratio, a compressor), and a pipe on a slope trades it for height: cp·T₀ + g·z
  // is kept along it (G-39). A node nothing flows into holds gas at rest: the column of its neighbour at rest, cp·T₀ + g·z
  // kept as well, from the nodes whose temperature is known, the nearest first (one that none reaches keeps its previous
  // value). It kept its previous value, the temperature of the fluid at the start: a dead end below a line of gas colder
  // than the fluid, or above one hotter, held gas whose column did not meet that of its neighbour, both ends drove a
  // flow, and the solution did not converge (a dead end 1 m below a line fed at 280 K; own review of e5b265d, G-56)
  function mixTemperatures(prep, res, T0old) {
    const { nodes, links } = prep;
    const free = nodes.filter((n) => !n.isolated && n.kind === 'free');
    const col = new Int32Array(nodes.length).fill(-1);
    free.forEach((nd, i) => { col[nd.ix] = i; });
    const n = free.length;
    const T0 = T0old.slice();
    if (!n) return T0;
    const A = new Float64Array(n * n), b = new Float64Array(n), inflow = new Float64Array(n);
    for (const l of links) {
      if (l.isolated || l.idx < 0) continue;
      const m = res.m[l.idx];
      if (!(Math.abs(m) > 0)) continue;
      const [up, dn] = m > 0 ? [l.a, l.b] : [l.b, l.a];
      const i = col[dn];
      if (i < 0) continue;
      const w = Math.abs(m), ratio = l.T0ratio ? l.T0ratio(res, l) : 1;
      const dzf = l.kind === 'pipe' && l.d && l.d.dz ? (m > 0 ? l.d.dz : -l.d.dz) : 0;
      if (dzf) b[i] -= w * prep.cx.g * dzf / prep.cx.cp;
      inflow[i] += w;
      const j = col[up];
      if (j >= 0) A[i * n + j] -= w * ratio;
      else b[i] += w * ratio * (l.Text && nodes[up].role === 'ext' ? l.Text : T0[up]);
    }
    free.forEach((nd, i) => {
      if (nd.ext && nd.ext.T0 !== undefined) {
        const m = nd.ext.m !== undefined ? nd.ext.m : (nd.ext.Q || 0) * res.P[nd.ix] / (prep.cx.ZR * T0old[nd.ix]);
        if (m > 0) { inflow[i] += m; b[i] += m * nd.ext.T0; }
      }
    });
    for (let i = 0; i < n; i++) {
      if (inflow[i] > 0) A[i * n + i] += inflow[i];
      else { for (let j = 0; j < n; j++) A[i * n + j] = 0; A[i * n + i] = 1; b[i] = T0old[free[i].ix]; }
    }
    const x = S.solveDense(A, b, n);
    if (x) free.forEach((nd, i) => { T0[nd.ix] = x[i]; });
    const known = nodes.map((nd, ix) => !nd.isolated && (nd.kind !== 'free' || (col[ix] >= 0 && inflow[col[ix]] > 0)));
    const rest = new Map(), queue = [];
    for (const l of links) {
      if (l.isolated || l.idx < 0 || l.mode === 'closed' || Math.abs(res.m[l.idx]) > 0) continue;
      const dz = l.kind === 'pipe' && l.d && l.d.dz ? l.d.dz : 0;
      if (!rest.has(l.a)) rest.set(l.a, []);
      if (!rest.has(l.b)) rest.set(l.b, []);
      rest.get(l.a).push([l.b, dz]);
      rest.get(l.b).push([l.a, -dz]);
    }
    known.forEach((k, ix) => { if (k) queue.push(ix); });
    for (let q = 0; q < queue.length; q++) {
      const ix = queue[q];
      for (const [jx, dz] of rest.get(ix) || []) {
        if (known[jx] || col[jx] < 0) continue;
        known[jx] = true;
        T0[jx] = T0[ix] - prep.cx.g * dz / prep.cx.cp;
        queue.push(jx);
      }
    }
    return T0;
  }

  // pressures (and, in the adiabatic model, the node temperatures) for the current device states
  function solvePressures(prep, guess, sc, opts) {
    const base = { maxIter: opts.maxIter, Pscale: sc.Pscale, Mscale: sc.Mscale, Pmean: sc.Pmean };
    const T0init = prep.nodes.map((n) => (n.kind === 'fixed' ? n.T0 : prep.env.fluid.T));
    if (prep.cx.iso) return Gas.newton(prep, guess, Object.assign({ T0: T0init }, base));
    // adiabatic: the outer loop of temperatures around the Newton method of the pressures (R-40: 1e-6)
    let T0 = guess.T0 || T0init, res = null, it = 0;
    const hist = [];
    for (let k = 0; k < 50; k++) {
      res = Gas.newton(prep, guess, Object.assign({ T0 }, base));
      it += res.ok ? res.it : 0;
      if (res.hist) hist.push(...res.hist);
      if (!res.ok || !res.converged) break;
      const T1 = mixTemperatures(prep, res, T0);
      let dT = 0;
      prep.nodes.forEach((nd, i) => { if (!nd.isolated && nd.kind === 'free') dT = Math.max(dT, Math.abs(T1[i] - T0[i]) / T0[i]); });
      T0 = T1;
      guess = { P: new Map(res.N.filter((nd) => nd.kind === 'free').map((nd) => [nd.ix, res.P[nd.ix]])), m: new Map(res.L.map((l) => [l, res.m[l.idx]])) };
      if (dT < 1e-6) { res.tLoops = k + 1; break; }
      if (k === 49) res.converged = false;
    }
    if (res && res.ok && res.converged) {
      // the last Newton ran with the temperatures before the last update: one more with the final ones keeps both coherent
      const loops = res.tLoops;
      res = Gas.newton(prep, guess, Object.assign({ T0 }, base));
      if (res.hist) hist.push(...res.hist);
      if (res.ok) { it += res.it; res.tLoops = loops; }
    }
    if (res && res.ok) { res.it = it; res.hist = hist; }
    return res;
  }

  // A part cut off by the states found (a flow control valve set above the withdrawal after it, 121 kg/h before 107 kg/h;
  // a sustaining valve below its setting toward a dead end): the valves beside it are tried one at a time in
  // each of their other states, from the states that failed and from those where such a trial failed in turn, breadth
  // first, up to 40 trials and three times the iterations allowed to a solution, as for a liquid
  // (src/core/solver/solver.js; own review of e5b265d). The first that solves, converged and without alternating, stands;
  // otherwise the first failure is the result
  function solveModelGas(eff, opts = {}) {
    const r0 = solveOnce(eff, opts);
    if (r0.ok || !r0.cut) return r0;
    const expanded = new Set(), tried = new Set([JSON.stringify(r0.cut.st)]), queue = [r0];
    const itOf = (r) => (r.ok ? (opts.raw ? r.res.it : r.iterations) : r.history ? r.history.length : 0) || 0;
    let left = 40, its = 0;
    const spent = () => its > 3 * eff.solution.maxIter;
    while (queue.length && left > 0 && !spent()) {
      const f = queue.shift(), fk = JSON.stringify(f.cut.st);
      if (expanded.has(fk)) continue;
      expanded.add(fk);
      for (const [k, s] of S.alternatives(f.cut.prep, f.cut.st)) {
        const st1 = Object.assign({}, f.cut.st, { [k]: s }), key = JSON.stringify(st1);
        if (tried.has(key)) continue;
        tried.add(key);
        if (left-- <= 0 || spent()) break;
        const r = solveOnce(eff, Object.assign({}, opts, { states: st1, exactStates: true }));
        its += itOf(r);
        if (r.ok && !r.unsettled && (opts.raw ? r.res.converged : r.converged !== false)) return r;
        if (!r.ok && r.cut && !expanded.has(JSON.stringify(r.cut.st))) queue.push(r);
      }
    }
    return r0;
  }

  function solveOnce(eff, opts = {}) {
    let prep;
    try { prep = Gas.prepare(eff); } catch (e) { return { ok: false, errors: [e.message], warnings: [] }; }
    if (prep.errors.length) return { ok: false, errors: prep.errors, warnings: prep.warnings };
    // the direction of the flow of each pipe in the solution before (opts.dirs, by pipe id: a run in time), kept where
    // both ends drive a flow (item 51 of the review of ba4ac5e)
    if (opts.dirs) for (const l of prep.links) if (l.kind === 'pipe' && l.mode === 'loss' && opts.dirs[l.pid]) l.cache = { dir: opts.dirs[l.pid], G: 0, keep: true };
    // adiabatic model: the first pressures are those of the isothermal solution of the same network (§10.3); the nodes
    // are built in the same order, so the pressures of its free nodes carry over by index
    if (!opts.guess && !prep.cx.iso && !opts.isoStart) {
      const isoEff = Object.assign({}, eff, { system: Object.assign({}, eff.system, { gasMode: 'isothermal' }) });
      const iso = solveOnce(isoEff, { raw: true, isoStart: true });
      if (iso.ok && iso.res.converged) {
        const r = iso.res, cx = prep.cx, Fw = PumpIt.gas.flow;
        const guessOf = (Pof) => ({ P: new Map(r.N.filter((nd) => nd.kind === 'free').map((nd) => [nd.ix, Pof(nd)])), m: new Map() });
        // without a solution from the static pressures, the static pressure of each isothermal node of static pressure
        // taken to the stagnation one of the adiabatic node (a junction where pipes meet holds the stagnation one in both, G-53), through the largest Mach number of the ends of its pipes there: a junction
        // between two pipes near Mach 0.5 started at its static pressure, 66 kPa low, where both pipes choked towards it
        // and the system was singular (item 32 of the review of f1e1e59)
        const first = solveOnce(eff, Object.assign({}, opts, { guess: guessOf((nd) => r.P[nd.ix]) }));
        const solvedOk = (x) => x.ok && (opts.raw ? x.res.converged : x.converged !== false);
        if (solvedOk(first)) return first;
        const machAt = (ix) => {
          let Mx = 0;
          for (const l of r.L) {
            if (l.a !== ix && l.b !== ix) continue;
            const x = r.st[l.idx];
            if (!x || !x.s || !x.dir) continue;
            Mx = Math.max(Mx, ((x.dir > 0) === (l.a === ix) ? x.s.M1 : x.s.M2) || 0);
          }
          return Math.min(Mx, 0.99);
        };
        const second = solveOnce(eff, Object.assign({}, opts, { guess: guessOf((nd) => (prep.nodes[nd.ix] && prep.nodes[nd.ix].pk === 'stagnation' && nd.pk !== 'stagnation' ? Fw.p0Of(cx, r.P[nd.ix], machAt(nd.ix)) : r.P[nd.ix])) }));
        return solvedOk(second) ? second : first;
      }
    }
    const sc = scales(prep);
    // states to start from and parts without supply left out: options of the time simulation (as for a liquid)
    // (exactStates: the states given as they are, those of the trials above)
    let st = opts.exactStates ? Object.assign(S.initialStates(prep), opts.states) : S.initialStates(prep, opts.states);
    const seen = new Set();
    // back: the first solution that failed, with its states, while the valves that cannot control try their other
    // states; tried: the states each of them took
    // warm: the guess is the solution of the pass before
    let res = null, cycling = false, pass = 0, totalIt = 0, guess = null, back = null, warm = false, solved = null;
    const tried = new Map();
    const allHist = [];
    const reinstated = new Set(), rewarmed = new Set();
    const warmOf = (r) => ({ P: new Map(r.N.filter((nd) => nd.kind === 'free').map((nd) => [nd.ix, r.P[nd.ix]])), m: new Map(r.L.map((l) => [l, r.m[l.idx]])), T0: r.T0 });
    // the solution of the states trial from the solution r, the pipes taken off their march marched again, when it
    // converges and its review keeps them; otherwise none, and the network as it was
    function trialSolve(trial, r) {
      const off = prep.links.filter((l) => l.marchSave);
      for (const l of off) Object.assign(l, l.marchSave, { marched: true });
      S.configure(prep, trial);
      let out = null;
      if (!S.analyze(prep, opts).length) {
        // a valve that controls a pressure starts with that pressure at the node it holds, and the flows of r scaled down
        // step by step (a valve that controls passes less than it did open; the Newton method needs a start near it)
        for (const k of [1, 0.85, 0.7, 0.55]) {
          const g = warmOf(r);
          for (const l of prep.links) {
            if (!l.device || trial[keyOf(l)] !== 'control' || !(l.value > 0)) continue;
            const ix = l.mode === 'pDown' ? l.b : l.mode === 'pUp' ? l.a : -1;
            if (ix >= 0 && g.P.has(ix)) g.P.set(ix, l.value);
          }
          for (const [l, m] of g.m) g.m.set(l, m * k);
          const x = solvePressures(prep, startFlows(prep, g, sc), sc, { maxIter: eff.solution.maxIter });
          if (x.ok && x.converged && JSON.stringify(S.review(prep, x, trial)) === JSON.stringify(trial)) { out = x; break; }
        }
      }
      if (!out) for (const l of off) Object.assign(l, { mode: 'loss', marched: false, con: undefined, conScale: undefined, column: undefined });
      else for (const l of off) delete l.marchSave;
      return out;
    }
    function reinstate(stNow, resNow) {
      const warmGuess = { P: new Map(resNow.N.filter((nd) => nd.kind === 'free').map((nd) => [nd.ix, resNow.P[nd.ix]])), m: new Map(resNow.L.map((l) => [l, resNow.m[l.idx]])), T0: resNow.T0 };
      let found = null;
      for (const lk of prep.links) {
        if (!lk.device || !lk.device.fail || lk.isolated) continue;
        const k = keyOf(lk);
        if (!tried.has(String(k)) || stNow[k] === 'control' || reinstated.has(String(k))) continue;
        reinstated.add(String(k));
        const trial = Object.assign({}, stNow, { [k]: 'control' });
        if (seen.has(JSON.stringify(trial))) continue;
        S.configure(prep, trial);
        if (S.analyze(prep, opts).length) continue;
        const r = solvePressures(prep, startFlows(prep, warmGuess, sc), sc, { maxIter: eff.solution.maxIter });
        if (r.ok && r.converged && S.review(prep, r, trial)[k] === 'control') { found = trial; break; }
      }
      S.configure(prep, stNow); S.analyze(prep, opts);
      return found;
    }
    for (pass = 0; pass < 50; pass++) {
      S.configure(prep, st);
      const errs = S.analyze(prep, opts);
      if (errs.length) {
        const out = { ok: false, errors: errs, warnings: prep.warnings };
        // the states that cut a part off, and the network with their analysis, for the trials of solveModelGas
        Object.defineProperty(out, 'cut', { value: { st, prep } });
        return out;
      }
      seen.add(JSON.stringify(st));
      if (!guess) guess = opts.guess || initialGuess(prep, sc);
      guess = startFlows(prep, guess, sc);
      res = solvePressures(prep, guess, sc, { maxIter: eff.solution.maxIter });
      // a marched pipe that choked: the same states again with it as an ordinary pipe
      if ((!res.ok || !res.converged) && unmarch(res.choked, guess)) { pass--; continue; }
      if ((!res.ok || !res.converged) && free(prep.links)) { pass--; continue; }
      // a pass that started from the solution of other states and failed: once more from the first pressures (a PSV
      // opened by the review did not converge from the pressures it held controlling)
      if ((!res.ok || !res.converged) && warm) { warm = false; guess = null; continue; }
      if (!res.ok || !res.converged) {
        // no solution with the valves controlling: those that may leave their control take the state they take then,
        // and the review goes on from there; when that fails too, the first failure is the result, as before
        const fb = failStates(prep, st, tried);
        if (fb && !seen.has(JSON.stringify(fb))) { back = back || { res, st }; st = fb; guess = null; continue; }
        if (back) { ({ res, st } = back); S.restore(prep, st, res, opts); }
        const forced = opts.noForced || opts.isoStart ? [] : alwaysControlErrors(eff, prep, st, opts);
        if (forced.length) return { ok: false, errors: forced, warnings: prep.warnings };
      }
      if (!res.ok) return { ok: false, errors: [res.error], warnings: prep.warnings, history: res.hist };
      solved = { res, st };
      totalIt += res.it;
      allHist.push(...res.hist.map((h) => Object.assign({ pass }, h)));
      if (!res.converged) break;
      let next = S.review(prep, res, st);
      if (JSON.stringify(next) === JSON.stringify(st)) {
        // a solution with the valves the failure of the network took out of control: each of them back in control on its
        // own, kept where it then solves and controls. They all left at once, so an FCV whose parallel branch could not
        // control closed with it (item 16 of the review of f1e1e59)
        const alt = reinstate(st, res);
        if (!alt) break;
        next = alt;
      }
      if (back && seen.has(JSON.stringify(next)) && !rewarmed.has(JSON.stringify(next))) {
        // the states the review asks for had no solution from the first pressures: once more from this solution, with the
        // pipes taken off their march by a choke on the way marched again. A PRV that controls 4.6 kg/s came back closed
        // (item 17 of the review of f1e1e59)
        rewarmed.add(JSON.stringify(next));
        const r = trialSolve(next, res);
        if (r) { st = next; seen.delete(JSON.stringify(next)); warm = true; guess = warmOf(r); continue; }
      }
      if (back && seen.has(JSON.stringify(next))) {
        // a valve that left its control sent back to it, where the network had no solution: its next state
        const only = new Set(Object.keys(next).filter((k) => next[k] === 'control' && st[k] !== 'control' && tried.has(k)));
        const alt = only.size ? failStates(prep, next, tried, only) : null;
        if (alt && !seen.has(JSON.stringify(alt))) next = alt;
      }
      if (seen.has(JSON.stringify(next))) { cycling = true; break; }
      st = next;
      // the solution is the next guess
      warm = true;
      guess = {
        P: new Map(res.N.filter((nd) => nd.kind === 'free').map((nd) => [nd.ix, res.P[nd.ix]])),
        m: new Map(res.L.map((l) => [l, res.m[l.idx]])), T0: res.T0,
      };
    }
    // the passes all taken with the states still changing: the solution and the states it was solved with, with a warning
    // (own review of e4658aa)
    const exhausted = pass >= 50;
    if (exhausted && solved) ({ res, st } = solved);
    // the network as the solution kept was solved, its links numbered as in it: the trials of reinstate and trialSolve
    // solve other states after it, and each Newton numbers the links it solves
    S.restore(prep, st, res, opts);
    if (opts.raw) return { ok: true, res, prep, st };
    const out = Gas.postprocess(prep, res, st, { cycling, exhausted, passes: Math.min(pass + 1, 50), totalIt, hist: allHist, sc });
    // states still alternating or changing: no solution for the trials of solveModelGas
    if (cycling || exhausted) Object.defineProperty(out, 'unsettled', { value: true });
    return out;
  }

  Object.assign(Gas, { solveModelGas, scales, initialGuess, mixTemperatures });
})(typeof window !== 'undefined' ? window : globalThis);
