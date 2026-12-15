// Compressible mode: the results (R-25), in the shape of the incompressible ones (results.js of the solver) with the
// fields of a gas added: mass flow, volume flows at the local and normal conditions, velocity and Mach number at both
// ends, static and stagnation pressure and temperature at both ends, density, friction factor, losses and choking.
// The "in" and "out" ends of a pipe are those of its reference direction, as in the incompressible results. Heads
// (HGL, EGL) have no meaning for a gas and are left out (NaN). Warnings: choking (critical), Mach and velocity above
// the design limits, and those shared with the incompressible mode.
(function (root) {
  const PumpIt = root.PumpIt;
  const U = PumpIt.units, M = PumpIt.model;
  const types = PumpIt.junctionTypes;
  const Fw = PumpIt.gas.flow;
  const { fmtSI } = PumpIt.solver.util;
  const { t } = PumpIt.i18n;

  function postprocess(prep, res, st, meta) {
    const { env, cx, links, nodes, eff, jNodes } = prep;
    const fl = env.fluid;
    const W = prep.warnings.slice();
    const warn = (level, text, obj) => W.push({ level, text, obj });
    if (!res.converged) warn('critical', t('core.solver.notConverged', { n: eff.solution.maxIter }));
    if (meta.cycling) warn('warning', t('core.solver.cycling'));
    if (meta.exhausted) warn('warning', t('core.solver.statePasses'));

    const T0n = res.T0;
    const mOf = (l) => (l.isolated || l.idx < 0 ? 0 : res.m[l.idx]);
    const nodeOf = (ix) => ({ P: res.P[ix], pk: nodes[ix].pk, T0: T0n[ix] });
    // a static state, completed: stagnation pressure and temperature, density, velocity, volume flow
    const full = (P, T, Mach, m) => {
      const f = Fw.fac(cx, Mach), rho = Fw.rhoOf(cx, P, T);
      return { P, T, M: Mach, P0: P * Math.pow(f, cx.e), T0: T * f, rho, V: rho > 0 ? m / rho : NaN };
    };
    const pipes = {}, junctions = {}, pumps = {}, valves = {};
    const NAN_KEYS = ['P0in', 'P0out', 'Pin', 'Pout', 'dP0', 'Tin', 'Tout', 'T0in', 'T0out', 'Min', 'Mout', 'rhoIn', 'rhoOut', 'Vin', 'Vout', 'V', 'Q', 'Qout'];

    // ---- pipes
    const pipeEnds = new Map(); // pipe id → { a: state at end a, b: state at end b } (static states, for the junctions)
    for (const l of links) {
      if (l.kind !== 'pipe') continue;
      const P = l.P, p = P.p, m = mOf(l), A = P.A * P.N;
      const isolated = !!(l.isolated || (nodes[l.a].isolated && nodes[l.b].isolated));
      const r = {
        m, QN: m / env.rhoN, L: P.L, Dh: P.Dh, A: P.A, N: P.N, K: P.Ksum, zin: P.zUp, zout: P.zDown,
        eD: l.d && l.d.fm === 'darcy' ? l.d.eD : NaN,
        isolated, closed: P.closed, choked: false, xChoke: null,
        HGLin: NaN, HGLout: NaN, EGLin: NaN, EGLout: NaN, hL: NaN,
      };
      const na = nodeOf(l.a), nb = nodeOf(l.b);
      let ea, eb, f = NaN, Re = 0, prof = null;
      const s0 = l.idx >= 0 ? res.st[l.idx] : null;
      if (!isolated && l.mode === 'loss' && s0 && s0.dir) {
        // the relation again at the solution, with its profile along the flow
        const up = s0.dir > 0 ? na : nb;
        const s = Fw.ductOut(cx, l.d, s0.dir, up, s0.G, true);
        const st2 = s.ok ? s : s0.s;
        const sIn = full(st2.P1, st2.T1, st2.M1, Math.abs(m) / A), sOut = full(st2.P2, st2.T2, st2.M2, Math.abs(m) / A);
        [ea, eb] = s0.dir > 0 ? [sIn, sOut] : [sOut, sIn];
        f = st2.f; Re = st2.Re; prof = st2.prof || null;
        // a pipe of the closed isothermal form: its profile from the same form over fractions of its length
        if (!prof && s.ok && cx.iso && P.L > 0) {
          const F = st2.f * P.L / P.Dh + st2.K, G = s0.G;
          prof = [];
          for (let i = 0; i <= 20; i++) {
            const Px = i ? Fw.isoClosed(cx, st2.P1, G, F * i / 20) : st2.P1;
            prof.push([P.L * i / 20, Px, cx.T, Fw.machOf(cx, G, Px, cx.T)]);
          }
        }
        r.choked = !!s0.choked;
        if (r.choked) r.xChoke = s0.dir > 0 ? P.L : 0;
        // the isothermal model chokes at Mach 1/√k, not at the speed of sound (G-12): its texts say so (review of ba4ac5e,
        // TODO: a subsonic outlet, Mach 0.845, was told it reached the speed of sound)
        if (r.choked && cx.iso) r.chokeIso = true;
      } else if (!isolated && l.marched) {
        const s = Fw.pipeOut(cx, l.d, na, nb, m, true);
        if (s) { ea = full(s.P1, s.T1, s.M1, Math.abs(m) / A); eb = full(s.P2, s.T2, s.M2, Math.abs(m) / A); f = s.f; Re = s.Re; prof = s.prof || null; }
        else { const atRest = (nd) => full(nd.P, Fw.tempOf(cx, nd), 0, 0); ea = atRest(na); eb = atRest(nb); }
      } else {
        // no flow (or a link without loss): both ends at the pressure of their node, at rest
        const atRest = (nd) => { const T = Fw.tempOf(cx, nd); return full(nd.P, T, 0, 0); };
        ea = atRest(na); eb = atRest(nb);
        if (!isolated && l.mode === 'dP') { const Mv = Fw.machOf(cx, Math.abs(m) / A, na.P, Fw.tempOf(cx, na)); ea = full(na.P, Fw.tempOf(cx, na), Mv, Math.abs(m) / A); eb = full(nb.P, Fw.tempOf(cx, nb), Mv, Math.abs(m) / A); }
      }
      const sg = m >= 0 ? 1 : -1;
      Object.assign(r, {
        Pin: ea.P, Pout: eb.P, P0in: ea.P0, P0out: eb.P0, Tin: ea.T, Tout: eb.T, T0in: ea.T0, T0out: eb.T0,
        Min: ea.M, Mout: eb.M, rhoIn: ea.rho, rhoOut: eb.rho, Vin: sg * ea.V, Vout: sg * eb.V,
        V: sg * Math.max(Math.abs(ea.V) || 0, Math.abs(eb.V) || 0),
        // the volume flows at the ends of the reference direction, as rhoIn, rhoOut, Vin and Vout: Q·ρ = ṁ at each end
        Q: ea.rho > 0 ? m / ea.rho : NaN, Qout: eb.rho > 0 ? m / eb.rho : NaN,
        Re, f, regime: t('core.solver.regime.' + (Re < env.reLam ? 'laminar' : Re > env.reTurb ? 'turbulent' : 'transition')),
        profile: prof ? prof.map(([x, Px, Tx, Mx]) => [s0 && s0.dir < 0 ? P.L - x : x, Px, Tx, Mx]).sort((u, w) => u[0] - w[0]) : null,
      });
      r.dP0 = r.P0in - r.P0out;
      // the drop of stagnation pressure split between friction and the K values, in the ratio of f·L/D to ΣK
      // (gravity apart): an estimate, the march does not separate them
      // the weight of the column: ρ·g·dz summed along the profile of the march, where there is one (the mean of the
      // densities of the ends, a straight line, put a column of 54 kPa 58 Pa off, which went to the friction: −31.74 Pa
      // for a dissipation of +26.39 Pa; review of b26d626, item 17)
      // (the rise of the calculation, between the elevations its ends take: a vessel holds its pressure at its reference,
      // not at its connection, so a connection 10 m below put 569 Pa of gravity against −469 Pa of friction; item 31 of the
      // review of f1e1e59)
      const zA = Number.isFinite(P.zaEff) ? P.zaEff : P.zUp, zB = Number.isFinite(P.zbEff) ? P.zbEff : P.zDown;
      const rhoMean = (ea.rho + eb.rho) / 2, dzL = P.L > 0 ? (zB - zA) / P.L : 0;
      if (r.profile && r.profile.length > 1 && dzL) {
        let w = 0;
        for (let i = 1; i < r.profile.length; i++) {
          const [x0, P0x, T0x] = r.profile[i - 1], [x1, P1x, T1x] = r.profile[i];
          w += (P0x / (cx.ZR * T0x) + P1x / (cx.ZR * T1x)) / 2 * env.g * dzL * (x1 - x0);
        }
        r.dPgrav = w;
      } else r.dPgrav = rhoMean * env.g * (zB - zA);
      // A closed pipe, or one without flow, loses nothing: the difference between its ends is held, not lost (a closed pipe
      // with K 1 at an end read the 100 kPa it held as a loss in its fittings, and its Crane correction divided by Re 0;
      // review of f1e1e59, TODO). Its pressures and their signed difference stay.
      if (P.closed || !(Math.abs(m) > 0)) { r.dPfric = 0; r.dPfit = 0; }
      else {
        const Kd = l.d ? (m >= 0 ? l.d.K[0] : l.d.K[1]) * Fw.kFactor(l.d.lam[0], Re) : 0;
        const fl2 = Number.isFinite(f) ? f * P.L / P.Dh : 0;
        const loss = sg * (r.P0in - r.P0out) - sg * r.dPgrav;
        r.dPfric = fl2 + Kd > 0 ? loss * fl2 / (fl2 + Kd) : 0;
        r.dPfit = fl2 + Kd > 0 ? loss * Kd / (fl2 + Kd) : 0;
      }
      if (isolated) for (const k of NAN_KEYS) r[k] = NaN;
      pipes[p.id] = r;
      pipeEnds.set(p.id, { a: ea, b: eb, m, A });
      if (isolated || P.closed) continue;
      if (r.choked) warn('critical', t(r.chokeIso ? 'core.gas.chokedPipeIso' : 'core.gas.chokedPipe', { id: p.id, m: fmtSI(Math.abs(m)), M: (1 / Math.sqrt(cx.k)).toFixed(4) }), 'p:' + p.id);
      const Mmax = Math.max(r.Min || 0, r.Mout || 0);
      if (!r.choked && Mmax > env.machLimit) warn('warning', t('core.gas.highMach', { id: p.id, M: Mmax.toFixed(3), limit: env.machLimit }), 'p:' + p.id);
      if (Math.abs(r.V) > env.velLimit) warn('caution', t('core.gas.highVelocity', { id: p.id, V: Math.abs(r.V).toFixed(1), limit: env.velLimit.toFixed(1) }), 'p:' + p.id);
      // a pipe on a slope whose ends both drive a flow, each way with the column of its own gas: two solutions, of which
      // the one found was taken silently (item 51 of the review of ba4ac5e)
      if (l.mode === 'loss' && l.d && l.d.dz && !l.d.restIn) {
        const na = nodeOf(l.a), nb = nodeOf(l.b), tiny = 1e-9 * Math.max(na.P, nb.P);
        if (Fw.restPressure(cx, na, l.d.dz) - nb.P > tiny && Fw.restPressure(cx, nb, -l.d.dz) - na.P > tiny) warn('warning', t('core.gas.bothWays', { id: p.id }), 'p:' + p.id);
      }
    }

    const pipeOf = (id) => pipes[id];
    // state of a pipe at the end that touches junction j (and whether the flow goes into the junction there)
    const endAt = (p, jid) => {
      const e = pipeEnds.get(p.id);
      if (!e) return null;
      const atB = p.down === jid;
      const into = atB ? e.m >= 0 : e.m < 0;
      return { s: atB ? e.b : e.a, into, m: Math.abs(e.m), A: e.A };
    };
    // refuse(text): the solution is not valid (as in the incompressible results)
    const refused = [];
    const shared = { prep, env, cx, links, st, mOf, nodeOf, pipeOf, warn, pumps, valves, res, tolRel: eff.solution.tolRel, refuse: (text) => refused.push(text) };

    // ---- junctions
    for (const j of eff.junctions) {
      const jn = jNodes.get(j.id);
      if (!jn) continue;
      const def = types.get(j.type);
      const z = U.toSI(j.elevation.value, j.elevation.unit, 'length');
      const con = M.pipesAt(eff, j.id);
      if (jn.main) {
        const nd = jn.main, Pn = res.P[nd.ix];
        let inflow = 0, outflow = 0, Min = 0, Mout = 0, P0inMin = Infinity, P0outMax = -Infinity, lossMax = 0;
        for (const p of con) {
          const e = endAt(p, j.id);
          if (!e) continue;
          if (pipes[p.id] && Number.isFinite(pipes[p.id].dP0)) lossMax = Math.max(lossMax, Math.abs(pipes[p.id].dP0));
          if (e.into) { inflow += e.m; Min = Math.max(Min, e.s.M || 0); if (e.m > 0) P0inMin = Math.min(P0inMin, e.s.P0); }
          else { outflow += e.m; Mout = Math.max(Mout, e.s.M || 0); if (e.m > 0) P0outMax = Math.max(P0outMax, e.s.P0); }
        }
        // A branch of the isothermal model holds one static pressure (G-07): the gas that leaves faster than it came in
        // leaves with more stagnation pressure than it brought, an energy no passive junction gives (200 Pa where the
        // drive was 100 Pa, the flow 73 % high; item 46 of the review of ba4ac5e). Told, as the model stands (G-51), when
        // the gain is a tenth of the largest loss of its pipes or more
        if (cx.iso && j.type === 'branch' && nd.kind === 'free' && P0outMax - P0inMin > Math.max(0.1 * lossMax, 1e-6 * Pn + 0.01)) {
          warn('warning', t('core.gas.branchGain', { id: j.id, dP: fmtSI((P0outMax - P0inMin) / 1e3) }), 'j:' + j.id);
        }
        // a boundary of fixed pressure that only receives gas holds the gas that comes in, not the one it would supply:
        // its stagnation temperature is that of the pipes that bring it, mass weighted (review of b26d626, item 34: a
        // supply temperature of 450 K raised the volume flow of the junction 50 % above that of its pipe)
        let recv = NaN;
        if (!cx.iso && !nd.isRes && nd.kind !== 'free' && inflow > 0 && !(outflow > 0)) {
          let w = 0;
          for (const p of con) { const e = endAt(p, j.id); if (e && e.into && Number.isFinite(e.s.T0)) { recv = (w ? recv * w : 0) + e.m * e.s.T0; w += e.m; recv /= w; } }
        }
        const T0j = cx.iso ? NaN : Number.isFinite(recv) ? recv : T0n[nd.ix];
        const side = (Mach) => {
          // the pressure and temperature of the node seen from the pipes on one side
          if (nd.isRes) return { P0: nd.value, P: nd.value, T: Fw.tempOf(cx, nodeOf(nd.ix)), T0: Fw.tempOf(cx, nodeOf(nd.ix)) };
          const f = Fw.fac(cx, Mach);
          if (nd.pk === 'static') { const T = cx.iso ? cx.T : T0j / f; return { P: Pn, P0: Pn * Math.pow(f, cx.e), T, T0: T * f }; }
          return { P0: Pn, P: Pn / Math.pow(f, cx.e), T0: cx.iso ? cx.T * f : T0j, T: cx.iso ? cx.T : T0j / f };
        };
        // a discharge (an exit valve, a nozzle) has its pipes on its inside, whichever way the gas goes: both pressures of
        // that side from the state of the end of its pipe. Gas coming in from outside left the end out of Min, so its
        // inlet pressure was that of the node at rest, which a condition read 57 kPa off (item 19 of the review of f1e1e59)
        const discharge = links.some((l) => l.kind === 'ext' && l.jid === j.id);
        const si = side(discharge ? Math.max(Min, Mout) : Min), so = discharge ? si : side(Mout);
        const Tnode = Number.isFinite(recv) ? T0j : Fw.tempOf(cx, nodeOf(nd.ix));
        // the receiving boundary: the density of the gas that arrives, at the state of the end of its pipes
        const rho = Number.isFinite(recv) ? Fw.rhoOf(cx, si.P, si.T) : Fw.rhoOf(cx, Pn, Tnode);
        const jr = {
          type: j.type, P0in: si.P0, P0out: so.P0, Pin: si.P, Pout: so.P, Tin: si.T, Tout: so.T, T0in: si.T0, T0out: so.T0,
          m: Math.max(inflow, outflow), net: outflow - inflow, z: nd.isRes ? nd.z : z, isolated: nd.isolated, rho,
          T: Tnode, T0: cx.iso ? cx.T : T0j,
        };
        jr.Q = rho > 0 ? jr.m / rho : NaN; jr.QN = jr.m / env.rhoN;
        jr.massErr = res.imb && res.imb.get(nd) ? res.imb.get(nd).err : 0;
        if (def.gas && def.gas.results) def.gas.results(j, jr, Object.assign({ nd, P0: Pn, con }, shared));
        jr.HGL = NaN;
        if (nd.isolated) Object.assign(jr, { P0in: NaN, P0out: NaN, Pin: NaN, Pout: NaN, Tin: NaN, Tout: NaN, T0in: NaN, T0out: NaN, Q: NaN });
        junctions[j.id] = jr;
        continue;
      }
      // two-port junction: pressures of its two nodes, seen through the pipes that touch it
      const el = links.find((l) => l.kind === 'elem' && l.jid === j.id);
      const m = mOf(el);
      const pinEnd = endAt(con.find((p) => p.id === jn.pin) || {}, j.id), poutEnd = endAt(con.find((p) => p.id === jn.pout) || {}, j.id);
      const Pa = res.P[jn.in.ix], Pb = res.P[jn.out.ix];
      const MinP = pinEnd ? pinEnd.s.M || 0 : 0, MoutP = poutEnd ? poutEnd.s.M || 0 : 0;
      const view = (Pn, Mach, ix) => {
        const f = Fw.fac(cx, Mach), T0v = cx.iso ? NaN : T0n[ix];
        if (nodes[ix].pk === 'static') { const T = cx.iso ? cx.T : T0v / f; return { P: Pn, P0: Pn * Math.pow(f, cx.e), T, T0: T * f }; }
        return { P0: Pn, P: Pn / Math.pow(f, cx.e), T0: cx.iso ? cx.T * f : T0v, T: cx.iso ? cx.T : T0v / f };
      };
      const vi = view(Pa, MinP, jn.in.ix), vo = view(Pb, MoutP, jn.out.ix);
      const rhoIn = Fw.rhoOf(cx, vi.P, vi.T);
      const Vin = pinEnd ? Math.abs(pinEnd.s.V) || 0 : 0;
      const dP = vi.P0 - vo.P0;
      // K: the loss along the flow, referred to the pipe the flow comes from (its velocity and density), as in the
      // incompressible mode: a junction drawn against the flow has the same K as drawn with it
      const Vout = poutEnd ? Math.abs(poutEnd.s.V) || 0 : 0, rhoOut = Fw.rhoOf(cx, vo.P, vo.T);
      const [Vup, rhoUp] = m < 0 ? [Vout, rhoOut] : [Vin, rhoIn];
      const jr = {
        type: j.type, m, Q: rhoIn > 0 ? m / rhoIn : NaN, QN: m / env.rhoN, P0in: vi.P0, P0out: vo.P0, Pin: vi.P, Pout: vo.P,
        Tin: vi.T, Tout: vo.T, T0in: vi.T0, T0out: vo.T0, dP, K: Vup && rhoUp > 0 ? (m < 0 ? -dP : dP) / (rhoUp * Vup * Vup / 2) : NaN, z,
        isolated: jn.in.isolated && jn.out.isolated, rho: rhoIn,
        choked: !!(el && el.idx >= 0 && el.mode === 'loss' && res.st[el.idx] && res.st[el.idx].choked),
      };
      // a K element (a valve, a control valve, a fitting): the K of its own relation for the flow and the two pressures,
      // the K a valve would need for them (G-49); the drop over the inlet dynamic pressure where it chokes or adds pressure
      if (el && el.rel === 'duct' && el.d && !(el.d.L > 0) && m && !jr.choked && !(jn.in.isolated && jn.out.isolated)) {
        const dir = m > 0 ? 1 : -1, up = nodeOf(dir > 0 ? el.a : el.b), dn = nodeOf(dir > 0 ? el.b : el.a);
        const Ke = Fw.elementK(cx, el.d, dir, up, Math.abs(m) / (el.d.A[dir > 0 ? 0 : 1] * (el.d.N || 1)), dn.P, dn.pk);
        if (Number.isFinite(Ke)) jr.K = Ke;
      }
      // a generic component and a flow control valve read their volume flow at the node the gas comes from, at rest
      // (stagnation in the adiabatic model), as their curve and set flow are solved; the volume flow and the density of
      // the row, and so the converter of the field, take the same state, so that a curve through the published point
      // keeps it and a set flow converted back and forth keeps its mass flow (review of b26d626, items 27 and 30; G-44)
      if (el && (j.type === 'generic' || (j.type === 'control' && j.ctype === 'FCV'))) {
        const nu = nodeOf(j.type === 'control' || m >= 0 ? el.a : el.b), rhoU = Fw.rhoOf(cx, nu.P, Fw.tempOf(cx, nu));
        if (rhoU > 0) { jr.rho = rhoU; jr.Q = m / rhoU; }
      }
      jr.HGL = NaN;
      if (jr.isolated) Object.assign(jr, { P0in: NaN, P0out: NaN, Pin: NaN, Pout: NaN, dP: NaN, K: NaN, Q: NaN });
      // a reverse flow beyond the rounding of a flow that is zero (10⁻⁹ of the flow at 0.01 m/s in the pipe upstream), as
      // in the incompressible mode (review of e6b8f15)
      const Aref = (pinEnd && pinEnd.A) || (poutEnd && poutEnd.A) || 0;
      jr.reversed = m < -1e-9 * (rhoIn > 0 ? rhoIn : 0) * Aref * 0.01;
      junctions[j.id] = jr;
      if (jr.reversed && def.reverseFlowCaution !== false && !jr.isolated) warn('caution', t('core.solver.reverseFlow', { id: j.id }), 'j:' + j.id);
      // a choked valve, fitting or orifice: a warning (a restriction orifice chokes by design; a pipe that chokes is critical)
      if (jr.choked && !jr.isolated) warn('warning', t('core.gas.chokedJunction', { id: j.id, m: fmtSI(Math.abs(m)) }), 'j:' + j.id);
      if (def.gas && def.gas.results) def.gas.results(j, jr, Object.assign({ el, m, P0in: vi.P0, P0out: vo.P0, dP }, shared));
    }

    // §5: everything slow (M < 0.1) and every drop — in the pipes, valves, fittings and discharges, and over the whole
    // network — below 2 % of the absolute pressure, with no compressor: the incompressible mode would give practically the same (the limit of P6)
    {
      const live = Object.values(pipes).filter((r) => !r.isolated && !r.closed);
      const small = (dP, P) => !Number.isFinite(dP) || Math.abs(dP) < 0.02 * P;
      const slow = live.length && live.every((r) => Math.max(r.Min || 0, r.Mout || 0) < 0.1 && small(r.Pin - r.Pout, Math.max(r.Pin, r.Pout)))
        && Object.values(junctions).every((jr) => jr.isolated || small(jr.dP, jr.P0in))
        && !Object.values(pumps).some((pr) => pr.state === 'on');
      // and over the whole line: the pressures of all the ends within 2 % of the highest, so that a column cut into short
      // pipes (each below 2 %) is not advised either (review of b26d626, TODO: ten pipes of 100 m up a 1000 m column)
      const Ps = live.flatMap((r) => [r.Pin, r.Pout]).filter(Number.isFinite);
      const spread = Ps.length ? Math.max(...Ps) - Math.min(...Ps) : 0;
      if (slow && res.converged && spread < 0.02 * Math.max(...Ps, 0)) warn('info', t('core.gas.adviceIncompressible'));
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
      ok: true, regime: 'compressible', gasMode: env.mode, converged: res.converged, iterations: meta.totalIt, passes: meta.passes,
      history: meta.hist,
      fluid: {
        name: fl.name, rho: meta.sc.rho, mu: fl.mu, pv: NaN, T: fl.T, MW: fl.MW, k: fl.k, Z: fl.Z, R: fl.R, rhoN: env.rhoN, gas: true,
      },
      patm: env.patm, g: env.g, pipes, junctions, pumps, valves, states: st, warnings: W,
    };
    // the parts left without supply (an option of the time simulation)
    if (prep.unsupplied) out.unsupplied = prep.unsupplied;
    return out;
  }

  Object.assign(PumpIt.gas, { postprocess });
})(typeof window !== 'undefined' ? window : globalThis);
