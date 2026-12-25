// Compressible mode: Newton-Raphson on the pressures of the free nodes — and on the flows of the links that impose a
// pressure, a pressure difference or a ratio — until the mass balance closes at every node (§10, R-30). The flow of an
// ordinary link follows from the pressures of its two nodes (flow.js), capped at the critical flow when it chokes; the
// Jacobian comes from the derivatives of each link and is solved densely, with row equilibration and partial pivoting,
// as in the incompressible mode. A line search on the residual (halving up to 10 times) and a limit that keeps every
// pressure positive make the steps safe.
//
// Rows      free node            Σ inflows − Σ outflows + external flow = 0          (kg/s)
//           constraint link      lk.con(m, node a, node b, links) = 0                 (Pa or kg/s, lk.conScale)
// Unknowns  P of every free node; m of every constraint link: modes 'dP', 'pDown', 'pUp', 'ratio', and 'fixedFlow' with a
//           row of its own (a flow set as a volume at the inlet conditions, which follows the pressure there)
// Converged when every free node balances within 1e-8 of the flow through it (R-40) and every constraint row within
// 1e-10 of its scale. A node joined by a link of almost no loss (a short, wide pipe) may not balance that finely: a few
// units in the last place of its pressure move its flows by more than that. When the Newton step falls below that
// resolution with every misfit under 1e-6, nothing can improve the balance further, and the solution is taken.
(function (root) {
  const PumpIt = root.PumpIt;
  const S = PumpIt.solver;
  const Fw = PumpIt.gas.flow;
  const { t } = PumpIt.i18n;

  const CON_MODES = new Set(['dP', 'pDown', 'pUp', 'ratio']);
  const isCon = (l) => CON_MODES.has(l.mode) || (l.mode === 'fixedFlow' && !!l.con);
  const { abs, max, min, sqrt } = Math; // local names (faster in the Node vm contexts of the tests)
  const isFin = Number.isFinite;

  // flow of an ordinary link from its two nodes: { m, dPa, dPb, choked, s, ... }
  function linkFlow(cx, lk, na, nb, wantDer) {
    if (lk.rel === 'nozzle') {
      const r = Fw.nozzleFed(cx, na, nb.P, lk.CdA, lk.Text, lk.Afeed);
      if (!wantDer) return r;
      const h = 1e-7 * max(na.P, nb.P);
      r.dPa = (Fw.nozzleFed(cx, Object.assign({}, na, { P: na.P + h }), nb.P, lk.CdA, lk.Text, lk.Afeed).m - r.m) / h;
      r.dPb = (Fw.nozzleFed(cx, na, nb.P + h, lk.CdA, lk.Text, lk.Afeed).m - r.m) / h;
      return r;
    }
    lk.cache = lk.cache || {};
    return Fw.ductFlow(cx, lk.d, na, nb, lk.cache, wantDer);
  }

  // node temperature used for densities and for the gas leaving a node
  const nodeT = (cx, nd, T0) => (cx.iso ? cx.T : T0);

  // guess: { P: Map(node ix → Pa), m: Map(link → kg/s) }; T0: stagnation temperature per node (adiabatic model)
  function newton(prep, guess, opts) {
    const { cx } = prep;
    const nodes = prep.nodes, links = prep.links;
    const T0 = opts.T0 || nodes.map(() => cx.T);
    const N = nodes.filter((n) => !n.isolated);
    const L = links.filter((l) => !l.isolated);
    L.forEach((l, i) => { l.idx = i; });
    links.filter((l) => l.isolated).forEach((l) => { l.idx = -1; });
    const free = N.filter((n) => n.kind === 'free');
    const con = L.filter(isCon);
    const reg = L.filter((l) => l.mode === 'loss');
    const fix = L.filter((l) => l.mode === 'fixedFlow' && !l.con);
    const conSet = new Set(con);
    const nF = free.length, nC = con.length, n = nF + nC;
    const col = new Int32Array(nodes.length).fill(-1); // node ix → unknown index (free nodes)
    free.forEach((nd, i) => { col[nd.ix] = i; });
    con.forEach((l, i) => { l.ci = nF + i; });

    // pressures: fixed nodes at their value, free nodes from the guess
    const P = new Float64Array(nodes.length).fill(NaN);
    for (const nd of N) P[nd.ix] = nd.kind === 'free' ? (guess.P.get(nd.ix) ?? opts.Pmean) : nd.value;
    const x = new Float64Array(n);
    free.forEach((nd, i) => { x[i] = P[nd.ix]; });
    con.forEach((l, i) => { x[nF + i] = guess.m.get(l) ?? (l.mode === 'fixedFlow' ? l.value || 0 : 0); });
    const Pscale = opts.Pscale, Mscale = opts.Mscale;

    const nodeOf = (ix, Pv) => ({ P: Pv[ix], pk: nodes[ix].pk, T0: T0[ix] });
    // an element between two sections whose relation cannot be evaluated at the flow of the guess (more than it passes
    // at those pressures, choked) starts from a smaller flow of the same sense: the first evaluation gave no number, and
    // the solution stopped there (a valve or an orifice before a wider pipe; item 52 of the review of ba4ac5e)
    for (const l of con) {
      if (l.mode !== 'dP' || l.rel !== 'duct') continue;
      const na = nodeOf(l.a, P), nb = nodeOf(l.b, P);
      let m = x[l.ci];
      for (let k = 0; k < 60 && m !== 0 && !Number.isFinite(l.con(m, na, nb)); k++) m /= 2;
      if (Number.isFinite(l.con(m, na, nb))) x[l.ci] = m;
    }
    const mL = new Float64Array(L.length);   // flow of every link (a → b)
    const st = new Array(L.length);          // state of every ordinary link
    // the pipes choked at the last evaluation, each with the node its flow enters, for the message of a part of the
    // network that draws more than they pass (chokeLimit in solver.js)
    const chokedNow = () => L.filter((l) => l.kind === 'pipe' && st[l.idx] && st[l.idx].choked)
      .map((l) => ({ l, into: (st[l.idx].dir || Math.sign(mL[l.idx])) < 0 ? l.a : l.b, m: abs(mL[l.idx]) }));
    const R = new Float64Array(n), rowScale = new Float64Array(n);
    const thr = new Float64Array(nF);        // flow through every free node (convergence measure)
    const choked = new Set();                // pipes marched from one end that choked at a flow tried on the way

    // residual (and Jacobian when J is given) at the unknowns xv
    function evaluate(xv, Rv, J) {
      const Pv = P.slice();
      free.forEach((nd, i) => { Pv[nd.ix] = xv[i]; });
      Rv.fill(0); thr.fill(0);
      if (J) J.fill(0);
      for (const l of reg) {
        const r = linkFlow(cx, l, nodeOf(l.a, Pv), nodeOf(l.b, Pv), !!J);
        if (!isFin(r.m)) return false;
        mL[l.idx] = r.m; st[l.idx] = r;
      }
      for (const l of fix) mL[l.idx] = l.value;
      for (const l of con) mL[l.idx] = xv[l.ci];
      // the state of a pipe whose flow is an unknown, marched from its end a (the Mach numbers at its ends for the junctions)
      for (const l of con) {
        if (!l.marched) continue;
        const sm = Fw.pipeOut(cx, l.d, nodeOf(l.a, Pv), nodeOf(l.b, Pv), xv[l.ci]);
        st[l.idx] = sm ? { s: sm, dir: 1, G: sm.G, marched: true } : null;
        if (!sm) choked.add(l);
      }
      for (const l of links) if (l.mode === 'closed' && l.idx >= 0) mL[l.idx] = 0;
      // balances
      for (const l of L) {
        const m = mL[l.idx], ia = col[l.a], ib = col[l.b];
        if (ia >= 0) { Rv[ia] -= m; thr[ia] += abs(m); }
        if (ib >= 0) { Rv[ib] += m; thr[ib] += abs(m); }
        if (!J) continue;
        if (l.mode === 'loss') {
          const r = st[l.idx], ja = col[l.a], jb = col[l.b];
          if (ia >= 0) { if (ja >= 0) J[ia * n + ja] -= r.dPa; if (jb >= 0) J[ia * n + jb] -= r.dPb; }
          if (ib >= 0) { if (ja >= 0) J[ib * n + ja] += r.dPa; if (jb >= 0) J[ib * n + jb] += r.dPb; }
        } else if (conSet.has(l)) {
          if (ia >= 0) J[ia * n + l.ci] -= 1;
          if (ib >= 0) J[ib * n + l.ci] += 1;
        }
      }
      // external flows (a volume at the conditions of the node is a mass flow that follows its pressure)
      for (let i = 0; i < nF; i++) {
        const nd = free[i];
        rowScale[i] = 1 / Mscale;
        if (!nd.ext) continue;
        let m = nd.ext.m || 0, dm = 0;
        if (nd.ext.Q) {
          const Tn = nodeT(cx, nd, T0[nd.ix]);
          m = nd.ext.Q * xv[i] / (cx.ZR * Tn); dm = nd.ext.Q / (cx.ZR * Tn);
        }
        Rv[i] += m; thr[i] += abs(m);
        if (J) J[i * n + i] += dm;
      }
      // constraint rows
      const sol = { m: mL, st, P: Pv };
      for (const l of con) {
        const r = l.ci, na = nodeOf(l.a, Pv), nb = nodeOf(l.b, Pv), m = xv[r];
        Rv[r] = l.con(m, na, nb, sol);
        rowScale[r] = 1 / (l.conScale === 'M' ? Mscale : Pscale);
        if (!isFin(Rv[r])) return false;
        if (!J) continue;
        const hm = 1e-7 * max(abs(m), Mscale * 1e-3);
        J[r * n + r] = (l.con(m + hm, na, nb, sol) - Rv[r]) / hm;
        const ja = col[l.a], jb = col[l.b];
        if (ja >= 0) { const h = 1e-7 * na.P; J[r * n + ja] = (l.con(m, Object.assign({}, na, { P: na.P + h }), nb, sol) - Rv[r]) / h; }
        if (jb >= 0) { const h = 1e-7 * nb.P; J[r * n + jb] = (l.con(m, na, Object.assign({}, nb, { P: nb.P + h }), sol) - Rv[r]) / h; }
      }
      return true;
    }
    const norm = (Rv) => { let s = 0; for (let i = 0; i < n; i++) { const v = Rv[i] * rowScale[i]; s += v * v; } return sqrt(s); };
    // the largest misfit, relative to its measure (R-40); the worst node or link for the history
    function misfit(Rv) {
      let worst = 0, who = '';
      for (let i = 0; i < nF; i++) {
        const v = abs(Rv[i]) / max(thr[i], 1e-6 * Mscale);
        if (v > worst) { worst = v; who = 'J' + free[i].jid; }
      }
      for (const l of con) {
        const v = abs(Rv[l.ci]) / (l.conScale === 'M' ? Mscale : Pscale) * 1e2; // 1e-10 of the scale ≡ 1e-8
        if (v > worst) { worst = v; who = l.jid !== undefined ? 'J' + l.jid : 'P' + l.pid; }
      }
      return { worst, who };
    }

    const J = new Float64Array(n * n), Rt = new Float64Array(n), xt = new Float64Array(n);
    const hist = [];
    // the pressures of the nodes at the unknowns accepted
    const Pnow = () => { const P = new Float64Array(nodes.length).fill(NaN); for (const nd of N) P[nd.ix] = nd.kind === 'free' ? x[col[nd.ix]] : nd.value; return P; };
    // every balance within the flow that the rounding of its node pressure drives through its links (32 units in the
    // last place of the pressure times the conductance of the node at the point reached, dg: the diagonal of its
    // Jacobian, not that of the step tried) or within 1e-6 of its measure (the flow through it there, tg), and every
    // other row within 1e-6: a dead end at rest held 5·10⁻¹² kg/s at the rounding of its pressure, 3·10⁻⁶ of the measure
    // of a node without flow, and 9 of 144 lines from a reservoir to a withdrawal of zero did not converge (own review
    // of e5b265d)
    const dg = new Float64Array(nF), tg = new Float64Array(nF);
    function atRounding(Rv) {
      for (let i = 0; i < nF; i++) {
        const own = 32 * Number.EPSILON * abs(x[i]) * dg[i];
        if (abs(Rv[i]) > max(own, 1e-6 * max(tg[i], 1e-6 * Mscale))) return false;
      }
      for (const l of con) if (abs(Rv[l.ci]) / (l.conScale === 'M' ? Mscale : Pscale) * 1e2 > 1e-6) return false;
      return true;
    }
    // Links at rest within the rounding of the pressures of their ends: no flow. A link in the band of tiny drives (dir
    // 0) whose flow is no more than the pressures of its ends drive through it in 32 units in their last place, as a set
    // that leaves every free node it touches balanced within the criterion (a dead end closes its balance with them). A
    // dead end of 500 mm at 5 MPa held 4.5·10⁻⁹ kg/s, above the 10⁻⁹ kg/s that a condition of the time simulation reads
    // as no flow (own review of e5b265d)
    function restOf() {
      const Pv = P.slice();
      free.forEach((nd, i) => { Pv[nd.ix] = x[i]; });
      const Z = new Set();
      for (const l of L) {
        const r = st[l.idx], m = mL[l.idx];
        if (l.mode !== 'loss' || !r || r.dir !== 0 || m === 0) continue;
        const na = nodeOf(l.a, Pv), nb = nodeOf(l.b, Pv), d = linkFlow(cx, l, na, nb, true);
        if (abs(m) <= 32 * Number.EPSILON * (abs(na.P * d.dPa) + abs(nb.P * d.dPb))) Z.add(l);
      }
      const dR = new Float64Array(nF), dT = new Float64Array(nF);
      for (let again = Z.size > 0; again;) {
        again = false;
        dR.fill(0); dT.fill(0);
        for (const l of Z) {
          const m = mL[l.idx], ia = col[l.a], ib = col[l.b];
          if (ia >= 0) { dR[ia] += m; dT[ia] += abs(m); }
          if (ib >= 0) { dR[ib] -= m; dT[ib] += abs(m); }
        }
        for (let i = 0; i < nF; i++) {
          if (!dT[i] || abs(R[i] + dR[i]) <= max(abs(R[i]), 1e-6 * max(thr[i] - dT[i], 1e-6 * Mscale))) continue;
          for (const l of Z) if (col[l.a] === i || col[l.b] === i) { Z.delete(l); again = true; }
        }
      }
      for (const l of Z) {
        const m = mL[l.idx], ia = col[l.a], ib = col[l.b];
        if (ia >= 0) { R[ia] += m; thr[ia] -= abs(m); }
        if (ib >= 0) { R[ib] -= m; thr[ib] -= abs(m); }
        mL[l.idx] = 0;
      }
    }
    // a first flow at which a pipe marched from one end chokes (its relation has no value there): the first flows of
    // those pipes are halved until every relation has one
    let first = evaluate(x, R, J);
    for (let k = 0; !first && k < 40 && con.some((l) => l.marched && x[l.ci] !== 0); k++) {
      for (const l of con) if (l.marched) x[l.ci] /= 2;
      first = evaluate(x, R, J);
    }
    if (!first) return { ok: false, error: t('core.solver.diverged'), it: 0, hist, choked: [...choked], chokedNow: chokedNow() };
    // the direction of every link at the unknowns accepted: where both ends of a pipe drive a flow (gas hot below and
    // cold above) the direction there is kept (ductFlow, G-65)
    const accept = () => { for (const l of reg) { const r = st[l.idx]; if (l.cache && r && r.dir) l.cache.acc = r.dir; } };
    accept();
    choked.clear(); // a first flow too large does not make a pipe choked
    let nrm = norm(R), fit = misfit(R), converged = n === 0 || fit.worst <= 1e-8, it = 0, haveJ = true, flat = 0;
    for (it = 1; it <= opts.maxIter && !converged; it++) {
      if (!haveJ) evaluate(x, R, J);
      for (let i = 0; i < nF; i++) { dg[i] = abs(J[i * n + i]); tg[i] = thr[i]; }
      const b = new Float64Array(n);
      for (let i = 0; i < n; i++) b[i] = -R[i];
      let dx = S.solveDense(J.slice(), b, n);
      if (!dx) {
        // nearly singular (a link far stiffer than the rest): a small damping on the diagonal of the pressure rows
        const Jd = J.slice();
        let dmax = 0;
        for (let i = 0; i < n; i++) dmax = max(dmax, abs(Jd[i * n + i]));
        for (let i = 0; i < nF; i++) Jd[i * n + i] += 1e-10 * dmax * (Jd[i * n + i] < 0 ? -1 : 1);
        for (let i = 0; i < n; i++) b[i] = -R[i];
        dx = S.solveDense(Jd, b, n);
      }
      if (!dx) return { ok: false, error: t('core.solver.singular'), it, hist, choked: [...choked], chokedNow: chokedNow(), P: Pnow() };
      // a step below the resolution of the unknowns (32 units in the last place) cannot balance the nodes any better
      if (fit.worst <= 1e-6 && dx.every((d, i) => abs(d) <= 32 * Number.EPSILON * max(abs(x[i]), i < nF ? 0 : Mscale))) { converged = true; break; }
      // pressures stay positive: at most 90 % of the way to zero in one step
      let a = 1;
      for (let i = 0; i < nF; i++) if (x[i] + dx[i] < 0.1 * x[i]) a = min(a, 0.9 * x[i] / abs(dx[i]));
      // line search: the first try also brings the Jacobian of the next iteration
      let ok = false, nt = Infinity, tries = 0;
      for (; tries <= 10; tries++) {
        for (let i = 0; i < n; i++) xt[i] = x[i] + a * dx[i];
        const wantJ = tries === 0;
        if (evaluate(xt, Rt, wantJ ? J : null)) {
          nt = norm(Rt);
          if (nt <= (1 - 1e-4 * a) * nrm || misfit(Rt).worst <= 1e-8) { ok = true; haveJ = wantJ; break; }
        }
        a /= 2;
      }
      if (!ok) {
        // no decrease along the Newton direction with the balances already within 1e-6: the rounding of the residuals,
        // the same floor as a step below the resolution of the unknowns (a tiny flow into a vessel at 1 MPa stalled at
        // 1.7e-8, which the time simulation then refused, review of b96997b, item 5)
        if (fit.worst <= 1e-6 || atRounding(R)) { converged = true; break; }
        // no decrease along the Newton direction: take the smallest step anyway (the residual may grow for a moment)
        if (!evaluate(xt, Rt, null)) return { ok: false, error: t('core.solver.diverged'), it, hist, choked: [...choked], chokedNow: chokedNow(), P: Pnow() };
        nt = norm(Rt); haveJ = false;
        // the residual where it was after five such steps in a row: a numerical stall, which ends the attempt (not
        // converged) so that the caller tries its other start. The adiabatic start from the static pressures of the
        // isothermal solution held its residual for the 500 iterations, a page blocked for half a minute, where the start
        // from the stagnation pressures converged in five (item 1 of the review of 3ceb0df)
        flat = abs(nt - nrm) <= 1e-9 * nrm ? flat + 1 : 0;
      } else flat = 0;
      x.set(xt); R.set(Rt); nrm = nt; accept();
      fit = misfit(R);
      hist.push({ it, maxRel: fit.worst, step: a, norm: nt, worst: fit.who });
      if (fit.worst <= 1e-8) converged = true;
      else if (flat >= 5) break;
    }
    // final state, with the derivatives (the review of devices and the results read them)
    evaluate(x, R, null);
    if (converged) restOf();
    // a pipe whose march found no flux for the pressures of its ends is not solved, whatever the balances say
    if (converged && L.some((l) => st[l.idx] && st[l.idx].miss)) converged = false;
    const Pout = Pnow();
    // mass balance per free node, as in the incompressible results
    const imb = new Map();
    free.forEach((nd, i) => {
      let sin = 0, sout = 0;
      for (const l of L) {
        const m = mL[l.idx];
        if (l.b === nd.ix) { if (m >= 0) sin += m; else sout -= m; }
        if (l.a === nd.ix) { if (m >= 0) sout += m; else sin -= m; }
      }
      imb.set(nd, { err: abs(R[i]), thr: max(sin, sout) });
    });
    return { ok: true, converged, it: it - 1, hist, P: Pout, m: mL.slice(), st: st.slice(), L, N, imb, T0, choked: converged ? [] : [...choked], chokedNow: converged ? [] : chokedNow() };
  }

  Object.assign(PumpIt.gas, { newton, linkFlow, CON_MODES, isCon });
})(typeof window !== 'undefined' ? window : globalThis);
