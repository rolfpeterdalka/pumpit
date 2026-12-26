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
  // A part of the network beyond choked pipes, with no pressure of its own, that draws more than they pass at the speed
  // of sound has no steady state: the message names the pipes and the junctions that draw there. A withdrawal of 355 kg/h
  // beyond 426 m of 80 mm from 62.5 kPa(a), where 340 kg/h solves, read "Singular system: check that every section has a
  // path to a pressure reference", and a step in time "did not converge in 500 iterations" (own review of 5c9c0b5,
  // TODO). res: a failed solution of the Newton method, with its choked pipes (chokedNow) and pressures; null where
  // the part beyond has a pressure of its own, or draws no more than they pass
  function chokeLimit(prep, res) {
    const ch = (res && res.chokedNow) || [];
    if (!ch.length) return null;
    const cut = new Set(ch.map((c) => c.l)), adj = prep.nodes.map(() => []);
    for (const l of prep.links) {
      if (cut.has(l) || l.mode === 'closed' || l.isolated || !(l.a >= 0 && l.b >= 0)) continue;
      adj[l.a].push(l.b); adj[l.b].push(l.a);
    }
    const part = new Set(), todo = ch.map((c) => c.into);
    while (todo.length) { const i = todo.pop(); if (part.has(i)) continue; part.add(i); todo.push(...adj[i]); }
    if ([...part].some((i) => prep.nodes[i].kind !== 'free')) return null;
    // what the choked pipes bring into the part, and what it draws: its mass flows out, and its volume flows at the
    // pressures reached
    let pass = 0, draw = 0;
    for (const c of ch) pass += part.has(c.l.a) && part.has(c.l.b) ? 0 : part.has(c.into) ? c.m : -c.m;
    const ids = [];
    for (const i of part) {
      const nd = prep.nodes[i], e = nd.ext;
      if (!e) continue;
      const P = res.P ? res.P[i] : NaN, m = e.m ? e.m : e.Q ? e.Q * P / (prep.cx.ZR * (nd.T0 || prep.cx.T)) : 0;
      if (!Number.isFinite(m)) return null;
      draw -= m;
      if (m < 0 && nd.jid !== undefined && !ids.includes(nd.jid)) ids.push(nd.jid);
    }
    if (!(draw > pass * (1 + 1e-6)) || !ids.length) return null;
    // with the digits that tell the two flows apart (355 kg/h against 0.0986 kg/s passed read the same with three)
    const dg = Math.min(8, Math.max(3, Math.ceil(-Math.log10((draw - pass) / draw)) + 1)), f = (v) => String(Number(v.toPrecision(dg)));
    return t('core.gas.chokeLimit', { pipes: ch.map((c) => 'P' + c.l.pid).join(', '), m: f(pass), w: f(draw), ids: ids.map((id) => 'J' + id).join(', ') });
  }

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
    // pressure (u = set²) or a tie or set difference (u_a − u_b = 2·P̄·ΔP, the drop a PDCV that controls holds, dPset);
    // their flows are unknowns of the system too. The difference was the value of the link, which an open PRV or PSV keeps
    // as its set pressure for the review (and an open FCV as its set flow): a PRV set at 1000 kPa(g), fully open on a line
    // of 150 kPa(a), started at 754 kPa(a) at its inlet and 23 kPa(a) at its outlet, and the calculation stopped with
    // "Singular system" (own review of 5c9c0b5)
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
        else { put(l.a, 1); put(l.b, -1); b[r] += 2 * sc.Pmean * (l.dPset || 0); }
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
  // flow, and the solution did not converge (a dead end 1 m below a line fed at 280 K; own review of e5b265d, G-56).
  // held (optional, by node, kept by the caller across the passes of the outer loop) marks the nodes gas has flowed into
  // at a pass before: such a node at rest keeps that gas, which the Newton method found at rest, and its column reaches
  // its neighbours at rest. The column of the nearest known node alone gave it the other gas: a reservoir of cold gas
  // 40 m below one of warm gas, at a pressure between their columns, joined by a line of two nodes at rest, held the warm
  // column at the node nearest the warm end, so the cold gas flowed up; that node then took the cold gas of the flow,
  // which stopped it, and the passes went round the two (not converged in 50 passes; an adiabatic vessel coming to rest
  // stopped the time simulation; own review of 5c9c0b5, G-67)
  // mTiny: a flow of rounding size, taken as none (1e-12 of the scale of the flows): a section at rest past a compressor at
  // no flow took the temperature of its outlet or of its column at rest, 376 K or 300 K, as a flow of 10⁻²⁷ kg/s through
  // it was zero or not (own review of 5c9c0b5, TODO)
  function mixTemperatures(prep, res, T0old, held, mTiny = 0) {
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
      if (!(Math.abs(m) > mTiny)) continue;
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
    // a node at rest that gas flowed into before: its T0 is the previous one (its row above), known
    if (held) free.forEach((nd, i) => { if (inflow[i] > 0) held[nd.ix] = 1; else if (held[nd.ix]) known[nd.ix] = true; });
    const rest = new Map(), queue = [];
    for (const l of links) {
      if (l.isolated || l.idx < 0 || l.mode === 'closed' || Math.abs(res.m[l.idx]) > mTiny) continue;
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
  // the Newton iterations of every solution, converged or not, for the budget of the search of the states (searchStates)
  let newtonIts = 0;
  const newton = (prep, guess, o) => { const r = Gas.newton(prep, guess, o); newtonIts += r.it || 0; return r; };

  function solvePressures(prep, guess, sc, opts) {
    const base = { maxIter: opts.maxIter, Pscale: sc.Pscale, Mscale: sc.Mscale, Pmean: sc.Pmean };
    const T0init = prep.nodes.map((n) => (n.kind === 'fixed' ? n.T0 : prep.env.fluid.T));
    if (prep.cx.iso) return newton(prep, guess, Object.assign({ T0: T0init }, base));
    // adiabatic: the outer loop of temperatures around the Newton method of the pressures (R-40: 1e-6). Without the
    // temperatures of a solution before, the free nodes start on the columns at rest of the fixed ones, cp·T₀ + g·z kept
    // (mixTemperatures with no flow), the nearest first. They started at the temperature of the fluid: each end of a pipe
    // on a slope then had gas of another column, a band of drives without flow either way lay between them (G-38), and a
    // withdrawal of 0.1 kg/h 3 m above a line stayed at no flow, its Newton steps inside that band, the solution not
    // converged (own review of 5c9c0b5)
    let T0 = guess.T0 || mixTemperatures(prep, { m: new Float64Array(prep.links.length), P: new Float64Array(prep.nodes.length) }, T0init), res = null, it = 0;
    const hist = [], held = new Uint8Array(prep.nodes.length);
    // Each loop moves the temperatures from those it was solved with toward those of its solution (kept within half and
    // twice the former) by a factor omega, Aitken's relaxation: 1 while the moves go one way, less where they go back and
    // forth (G-70). A compressor whose gas a sustaining valve returns to its suction, cold gas supplied beside it, heats
    // the loop at each round: from the flows of the cold gas the balance of energy had no positive solution (−25 000 K,
    // the loop giving back more than it took in) and the next solution was singular; from other starts the temperatures
    // went round between 400 and 15 000 K, a factor of −0.8 a loop, and 50 loops did not reach 1e-6 (own review of 5c9c0b5)
    // A move that takes the network past its solutions is halved, up to four times, from the temperatures of the last
    // solution: the loop of such a compressor that feeds a withdrawal of 713 kg/h settles with the gas at 817 K after
    // the compressor, and the move to 842 K, where its pipe no longer passed the withdrawal, gave a singular system.
    // Where a move grows along the one before (Aitken's factor negative) the temperatures are still far from their
    // solution, and omega doubles, up to 1: kept at its least, a compressor whose gas a flow control valve returns to its
    // suction crept 0.75 K a pass from 470 K toward 630 K, spent its 50 passes, and the valve was taken as unable to
    // control (fully open, passing 19 % more than its setting, with the warning of states that alternate; G-72)
    let omega = 1, rPrev = null, Tsolved = null, back = 0;
    const hot = []; // the hottest free node of the temperatures each pass moves to
    for (let k = 0; k < 50; k++) {
      res = newton(prep, guess, Object.assign({ T0 }, base));
      it += res.ok ? res.it : 0;
      if (res.hist) hist.push(...res.hist);
      if (!res.ok || !res.converged) {
        if (!Tsolved || back >= 4) break;
        back++; omega /= 2; k--;
        T0 = T0.map((t, i) => Tsolved[i] + (t - Tsolved[i]) / 2);
        continue;
      }
      back = 0;
      const T1 = mixTemperatures(prep, res, T0, held, 1e-12 * sc.Mscale);
      let dT = 0;
      const r = new Float64Array(T0.length);
      prep.nodes.forEach((nd, i) => {
        if (nd.isolated || nd.kind !== 'free') return;
        dT = Math.max(dT, Math.abs(T1[i] - T0[i]) / T0[i]);
        r[i] = (T1[i] > 0 && Number.isFinite(T1[i]) ? Math.min(Math.max(T1[i], T0[i] / 2), 2 * T0[i]) : 2 * T0[i]) - T0[i];
      });
      if (rPrev) {
        let num = 0, den = 0;
        for (let i = 0; i < r.length; i++) { const d = r[i] - rPrev[i]; num += rPrev[i] * d; den += d * d; }
        if (den > 0) { const est = -num / den; omega = est > 0 ? Math.min(1, Math.max(0.05, omega * est)) : Math.min(1, 2 * omega); }
      }
      rPrev = r;
      Tsolved = T0;
      T0 = dT < 1e-6 ? T1 : T1.map((t, i) => (prep.nodes[i].isolated || prep.nodes[i].kind !== 'free' ? t : T0[i] + omega * r[i]));
      let hx = -1;
      prep.nodes.forEach((nd, i) => { if (!nd.isolated && nd.kind === 'free' && (hx < 0 || T0[i] > T0[hx])) hx = i; });
      if (hx >= 0) hot.push({ T: T0[hx], ix: hx });
      guess = { P: new Map(res.N.filter((nd) => nd.kind === 'free').map((nd) => [nd.ix, res.P[nd.ix]])), m: new Map(res.L.map((l) => [l, res.m[l.idx]])) };
      if (dT < 1e-6) { res.tLoops = k + 1; break; }
      if (k === 49) res.converged = false;
    }
    if (res && res.ok && res.converged) {
      // the last Newton ran with the temperatures before the last update: one more with the final ones keeps both coherent
      const loops = res.tLoops;
      res = newton(prep, guess, Object.assign({ T0 }, base));
      if (res.hist) hist.push(...res.hist);
      if (res.ok) { it += res.it; res.tLoops = loops; }
    }
    if (res && res.ok) { res.it = it; res.hist = hist; }
    // No solution, the hottest gas rising at each of the last six passes to more than three times the hottest supply, or
    // above ten times it at some pass (no compressor reaches that in one stage): a loop that a compressor heats at every
    // round more than the gas supplied cools (its discharge returned to its suction), which has no steady state. It read
    // "did not converge in 500 iterations", the gas at 6240 K after the 50 passes, and where the viscosity rose with the
    // temperature (G-74) the passes climbed to 5·10⁵ K and went round there (own review of 5c9c0b5, TODO)
    const Tfix = Math.max(prep.env.fluid.T, ...prep.nodes.filter((nd) => nd.kind === 'fixed' && nd.T0 > 0).map((nd) => nd.T0));
    const last = hot.slice(-6), top = hot.reduce((a, h) => (!a || h.T > a.T ? h : a), null);
    const rising = last.length === 6 && last.every((h, i) => i === 0 || h.T > last[i - 1].T) && last[5].T > 3 * Tfix;
    if (res && !(res.ok && res.converged) && (rising || (top && top.T > 10 * Tfix))) {
      const h = rising ? last[5] : top;
      res.runaway = { T: h.T, jid: prep.nodes[h.ix].jid, passes: hot.length };
    }
    return res;
  }

  // the message of a loop that heats without bound (solvePressures), naming its hottest node and the compressors
  // running; null without one
  function runawayOf(prep, res) {
    const h = res && res.runaway;
    const pumps = (prep.eff.junctions || []).filter((j) => j.type === 'pump' && j.state === 'on').map((j) => 'J' + j.id);
    if (!h || !pumps.length) return null;
    return t('core.gas.runaway', { T: h.T < 1e5 ? Math.round(h.T).toString() : h.T.toPrecision(3), id: h.jid !== undefined ? 'J' + h.jid : '-', n: h.passes, pumps: pumps.join(', ') });
  }

  // A part cut off by the states found (a flow control valve set above the withdrawal after it, 121 kg/h before 107 kg/h;
  // a sustaining valve below its setting toward a dead end): the valves beside it are tried one at a time in
  // each of their other states, from the states that failed and from those where such a trial failed in turn, breadth
  // first, up to 40 trials and three times the iterations allowed to a solution, as for a liquid
  // (src/core/solver/solver.js; own review of e5b265d). The first that solves, converged and without alternating, stands;
  // otherwise the first failure is the result
  // The parts of a model that no pipe joins, each solved on its own and the results put together (G-61). Solved as one
  // network they shared the step of each Newton iteration, its end, the passes of the review of the states and the
  // trials of the search below: a network with a valve whose first state had no solution made the passes of a network
  // beside it fail, and the copy of a network that solved alone, put beside it, stopped both with "Section without a
  // pressure reference" (own review of 5c9c0b5)
  function solveModelGas(eff, opts = {}) {
    const parts = opts.raw ? [] : partsOf(eff);
    if (parts.length < 2) return solveConnected(eff, opts);
    let prep;
    try { prep = Gas.prepare(eff); } catch (e) { return { ok: false, errors: [e.message], warnings: [] }; }
    if (prep.errors.length) return { ok: false, errors: prep.errors, warnings: prep.warnings };
    return joinParts(parts.map((p) => solveConnected(Object.assign({}, eff, p), opts)), scales(prep).rho, prep.warnings);
  }

  // the junctions and pipes of each part that no pipe joins to another, in the order of the model
  function partsOf(eff) {
    const root = new Map(eff.junctions.map((j) => [j.id, j.id]));
    const find = (x) => { while (root.get(x) !== x) { root.set(x, root.get(root.get(x))); x = root.get(x); } return x; };
    for (const p of eff.pipes) if (root.has(p.up) && root.has(p.down)) root.set(find(p.up), find(p.down));
    const parts = new Map();
    for (const j of eff.junctions) {
      const k = find(j.id);
      if (!parts.has(k)) parts.set(k, { junctions: [], pipes: [] });
      parts.get(k).junctions.push(j);
    }
    for (const p of eff.pipes) {
      const e = root.has(p.up) ? p.up : p.down;
      if (root.has(e)) parts.get(find(e)).pipes.push(p);
    }
    return [...parts.values()];
  }

  // the results of the parts as one: the objects of each, their warnings once each (those of the model came from every
  // part), the caution that lists the pipes of Hazen-Williams and the advice of the incompressible mode for the whole
  // network, and the reference density of the whole network (the volume flows of the results and of the time simulation
  // read it). own: the warnings of the whole model from its preparation
  function joinParts(rs, rho, own) {
    const advice = t('core.gas.adviceIncompressible'), seen = new Set(), W = [];
    const [hwA, hwB] = t('core.gas.hwAsDarcy', { pipes: '\u0001' }).split('\u0001');
    const listed = (w) => !w.obj && w.text.startsWith(hwA) && w.text.endsWith(hwB);
    for (const w of own.filter(listed)) { seen.add(JSON.stringify([w.level, w.text, w.obj])); W.push(w); }
    for (const r of rs) {
      for (const w of r.warnings || []) {
        const k = JSON.stringify([w.level, w.text, w.obj]);
        if (w.text !== advice && !listed(w) && !seen.has(k)) { seen.add(k); W.push(w); }
      }
    }
    const bad = rs.filter((r) => !r.ok);
    if (bad.length) return { ok: false, errors: [...new Set(bad.flatMap((r) => r.errors))], warnings: W };
    const all = (key) => Object.assign({}, ...rs.map((r) => r[key]));
    const out = Object.assign({}, rs[0], {
      converged: rs.every((r) => r.converged), iterations: rs.reduce((a, r) => a + r.iterations, 0),
      passes: Math.max(...rs.map((r) => r.passes)), history: rs.flatMap((r) => r.history || []),
      fluid: Object.assign({}, rs[0].fluid, { rho }),
      pipes: all('pipes'), junctions: all('junctions'), pumps: all('pumps'), valves: all('valves'), states: all('states'),
    });
    if (Gas.adviceIncompressible(out)) W.push({ level: 'info', text: advice, obj: undefined });
    const order = { critical: 0, warning: 1, caution: 2, info: 3 };
    out.warnings = W.sort((a, b) => order[a.level] - order[b.level]);
    const unsupplied = rs.flatMap((r) => r.unsupplied || []);
    if (unsupplied.length) out.unsupplied = unsupplied; else delete out.unsupplied;
    if (rs.some((r) => r.unsettled)) Object.defineProperty(out, 'unsettled', { value: true });
    return out;
  }

  // One network. In the time simulation (dropUnsupplied) its states are searched first as in a steady run, and only the
  // parts that no states found supply are left without supply, from the states of the trial that left the fewest of
  // them cut off. The parts cut off by the first states were left out at once: a flow control valve set above the
  // withdrawal after it stayed in control, the withdrawal not supplied from the first step on, where the steady run
  // supplied it with the valve open (own review of 5c9c0b5)
  function solveConnected(eff, opts = {}) {
    if (!opts.dropUnsupplied || opts.raw) return searchStates(eff, opts);
    const best = {};
    const full = searchStates(eff, Object.assign({}, opts, { dropUnsupplied: false }), best);
    if (full.ok && full.converged !== false) return full;
    return solveOnce(eff, best.st ? Object.assign({}, opts, { states: best.st, exactStates: true }) : opts);
  }

  // one network solved from the first states, and where they cut a part off, the search of states that do not; best: the
  // states of the trial that left the fewest parts cut off, and how many (for the time simulation)
  function searchStates(eff, opts = {}, best = {}) {
    const good = (r) => r.ok && !r.unsettled && (opts.raw ? r.res.converged : r.converged !== false);
    // A valve closed beside a part isolated or without a reference cannot see the other side, whose pressures are not
    // known, so its review kept it closed: it is tried in its trial state (fully open), as for a liquid (reopenIsolated in
    // src/core/solver/solver.js), and the trial stands when its solution settles with fewer nodes cut off. A reducing
    // valve closed at the step before, with a dead end beyond it, stayed closed and the dead end without a pressure,
    // where a liquid opened it to control (own review of 5c9c0b5, TODO)
    const reopened = (r) => {
      const sv = r.solved;
      if (!sv || opts.exactStates) return r;
      const trial = S.reopenable(sv.prep, sv.st);
      if (!trial.length) return r;
      const cutOf = (p) => p.nodes.filter((n) => n.isolated || n.noRef).length;
      const st1 = Object.assign({}, sv.st);
      for (const [k, s] of trial) st1[k] = s;
      const r1 = solveOnce(eff, Object.assign({}, opts, { states: st1, exactStates: true }));
      return good(r1) && r1.solved && cutOf(r1.solved.prep) < cutOf(sv.prep) ? r1 : r;
    };
    const r0 = solveOnce(eff, opts);
    if (r0.ok) return good(r0) ? reopened(r0) : r0;
    if (!r0.cut) return r0;
    const expanded = new Set(), tried = new Set([JSON.stringify(r0.cut.st)]), queue = [r0];
    // the budget counts every Newton iteration of the trials: those of the passes that failed counted none, nor those of a
    // trial whose states cut a part off in a later pass, and a search through states without a solution took two minutes
    // where its first states failed in 26 ms (own review of 5c9c0b5)
    // The probes below, which only follow a trial that left fewer parts cut off, have a budget of their own, as the second
    // solutions of a trial have in the incompressible mode (coldIts in src/core/solver/solver.js): a probe that converged
    // in 1543 iterations, the first of its passes at the limit, spent the budget of the trials, and the search stopped
    // with "Section without a pressure reference" before the one trial of its states that solved (own review of 6d47b58)
    const n0 = newtonIts;
    let left = 40, probeIts = 0;
    const spent = () => newtonIts - n0 - probeIts > 3 * eff.solution.maxIter;
    // No states settle: the first trial whose solution converged while its states took turns or kept changing stands,
    // with its warning, as the first states would with their own, as for a liquid (src/core/solver/solver.js). A reducing
    // valve whose inlet is a dead end, beside two valves that took turns, stopped the calculation with "Section without a
    // pressure reference" at the dead end, where without it the result came with the warning (own review of 5c9c0b5)
    let fallback = null;
    const keep = (r) => { if (!fallback && r.ok && r.unsettled && r.converged !== false) fallback = r; };
    // a trial that leaves fewer parts cut off solved again with the parts still cut off left out, as for a liquid
    // (src/core/solver/solver.js): its states, reviewed, followed first where they still leave fewer parts cut off. Four
    // flow control valves set above the withdrawals after them, each open alone, stopped with the four parts cut off
    // (own review of 5c9c0b5)
    const probe = (st1) => {
      if (probeIts > 3 * eff.solution.maxIter) return null;
      const i0 = newtonIts;
      const d = solveOnce(eff, Object.assign({}, opts, { states: st1, exactStates: true, dropUnsupplied: true, raw: true }));
      probeIts += newtonIts - i0;
      if (!d.ok || !d.res) return null;
      if (!d.res.converged) return null;
      S.configure(d.prep, d.st);
      const p = { ok: false, errors: S.analyze(d.prep, opts), cutOnly: true };
      Object.defineProperty(p, 'cut', { value: { st: d.st, prep: d.prep } });
      if (p.errors.length < (best.st ? best.n : r0.errors.length)) Object.assign(best, { st: d.st, n: p.errors.length });
      return p;
    };
    while (queue.length && left > 0 && !spent()) {
      const f = queue.shift(), fk = JSON.stringify(f.cut.st);
      if (expanded.has(fk)) continue;
      expanded.add(fk);
      for (const [k, s] of S.alternatives(f.cut.prep, f.cut.st, false, null, f.cutOnly)) {
        const st1 = Object.assign({}, f.cut.st, { [k]: s }), key = JSON.stringify(st1);
        if (tried.has(key)) continue;
        tried.add(key);
        if (left-- <= 0 || spent()) break;
        const r = solveOnce(eff, Object.assign({}, opts, { states: st1, exactStates: true }));
        if (good(r)) return reopened(r);
        keep(r);
        if (!r.ok && r.cut && !expanded.has(JSON.stringify(r.cut.st))) {
          const p = r.errors.length < f.errors.length ? probe(st1) : null;
          if (p && !p.errors.length && !tried.has(JSON.stringify(p.cut.st))) {
            tried.add(JSON.stringify(p.cut.st));
            const r2 = solveOnce(eff, Object.assign({}, opts, { states: p.cut.st, exactStates: true }));
            if (good(r2)) return reopened(r2);
            keep(r2);
          }
          queue.push(r);
          // (a step that leaves fewer parts cut off does not count among the 40 trials: there are no more such steps than
          // parts cut off at the start)
          if (p && p.errors.length && p.errors.length < f.errors.length && !expanded.has(JSON.stringify(p.cut.st))) { queue.unshift(p, f); expanded.delete(fk); left++; break; }
        }
      }
    }
    return fallback || r0;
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
        if (solvedOk(second)) return second;
        // a third start: the states of the isothermal solution, with its pressures. The search from the first states (its
        // PRVs controlling) found no adiabatic solution where the isothermal one had them closed: two PRVs fed by supplies
        // at 291 to 326 K, or one beside a choked pipe, did not converge (own review of 5c9c0b5)
        if (!opts.exactStates && JSON.stringify(iso.st) !== JSON.stringify(S.initialStates(prep, opts.states))) {
          const third = solveOnce(eff, Object.assign({}, opts, { guess: guessOf((nd) => r.P[nd.ix]), states: iso.st }));
          if (solvedOk(third)) return third;
        }
        return first;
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
      if (!res.ok) return { ok: false, errors: [chokeLimit(prep, res) || runawayOf(prep, res) || res.error], warnings: prep.warnings, history: res.hist };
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
    // the states and the network of the solution, for the trial of the valves beside a part cut off (searchStates)
    Object.defineProperty(out, 'solved', { value: { st, prep } });
    return out;
  }

  Object.assign(Gas, { solveModelGas, scales, initialGuess, mixTemperatures, chokeLimit, runawayOf });
})(typeof window !== 'undefined' ? window : globalThis);
