// Compressible mode: the flow relations of the links of a gas network (production code, built on the reference
// physics of gas.js and checked against it in tests/gas.test.cjs):
//   • the state at the inlet of a link, from the node it leaves: a static node gives the static pressure; a stagnation
//     node (gas at rest, a vessel) gives it through an isentropic entrance;
//   • a pipe by the closed isothermal form when it is horizontal (R-31), otherwise by the march (R-21, R-23, R-32),
//     with a finer step near the sonic point (§9.7);
//   • a K element (valve, fitting, orifice) by the closed forms: isothermal with f·L/D = 0, Fanno with f·L*/D = K;
//   • the mass flux of a link from the pressures of its two nodes (the inverse problem), capped at the critical flux
//     when the link chokes (R-24), with the derivatives the Newton method of the network needs;
//   • a nozzle discharging to an outside pressure (isentropic, choked below the critical pressure ratio).
// Pressures are absolute [Pa], temperatures [K]; a node is { P, pk: 'static' | 'stagnation', T0 }.
(function (root) {
  const PumpIt = root.PumpIt;
  const Gs = PumpIt.gas;
  const H = PumpIt.hyd;
  const Ru = Gs.Ru;
  // local names of the Math functions: the inner loops do not look them up in the global object
  const { abs, max, min, sqrt, exp, log, pow } = Math;
  const isFin = Number.isFinite;

  // gas context of one calculation: properties, thermal model, gravity [m/s²] and the temperature of the isothermal model.
  // cp = k·Z·R/(k−1), the one of the sound speed √(k·Z·R·T) and of T₀ = T·(1 + (k−1)/2·M²): with Z ≠ 1 an energy balance on
  // k·R/(k−1) did not keep T₀ along a level pipe (G-48)
  function context(fl, mode, g) {
    const k = fl.k, iso = mode !== 'adiabatic';
    return {
      k, MW: fl.MW, Z: fl.Z, mu: fl.mu, ZR: fl.Z * Ru / fl.MW, cp: k * fl.Z * (Ru / fl.MW) / (k - 1), g, mode, iso, T: fl.T,
      Mlim: iso ? 1 / sqrt(k) : 1, e: k / (k - 1),
      ref: { MW: fl.MW, k, Z: fl.Z, mu: fl.mu }, // the gas object of the reference functions
      suth: !iso && fl.suth ? fl.suth : null,
    };
  }
  // The viscosity of the gas at the stagnation temperature T0 of the gas in a pipe: by Sutherland's law for a library gas
  // in the adiabatic model, the one of the model otherwise (a custom gas gives one value; the isothermal gas has one
  // temperature). It was the one at the temperature of the model for every pipe: air at 400 K after a compressor is 24 %
  // more viscous than at 300 K, and a laminar pipe loses in proportion (own review of 5c9c0b5, TODO; G-74). Within the
  // temperatures the data of the gas hold (GAS_RANGE), the law held at their ends beyond them: a loop that a compressor
  // heats without bound reached 5·10¹² K, where the viscosity, 10⁵ times that at 300 K, stopped every flow, and the passes
  // of the temperatures settled on that rest as a steady state (it has none)
  const T_SUTH = 273.15;
  const muAt = (cx, T0) => {
    if (!cx.suth || !(T0 > 0)) return cx.mu;
    const [lo, hi] = PumpIt.fluids.GAS_RANGE, T = Math.min(Math.max(T0, lo + 273.15), hi + 273.15);
    return cx.suth.mu0 * Math.pow(T / T_SUTH, 1.5) * (T_SUTH + cx.suth.S) / (T + cx.suth.S);
  };
  const fac = (cx, M) => 1 + (cx.k - 1) / 2 * M * M;            // T0/T
  const machOf = (cx, G, P, T) => G * sqrt(cx.ZR * T) / (P * sqrt(cx.k));
  const rhoOf = (cx, P, T) => P / (cx.ZR * T);
  const p0Of = (cx, P, M) => P * pow(fac(cx, M), cx.e);       // stagnation pressure from the static one
  const tempOf = (cx, node) => (cx.iso ? cx.T : node.T0);          // temperature of a node at rest

  // ------------------------------------------------------------------ the inlet of a link
  // static state where the gas enters a link of mass flux G, from the node it leaves; null when that flux cannot
  // enter (it would be sonic at the inlet already)
  function inlet(cx, node, G) {
    const { k, ZR } = cx;
    if (node.pk === 'static') {
      const P1 = node.P;
      let T1 = cx.T;
      if (!cx.iso) { const c = (k - 1) * G * G * ZR / (2 * k * P1 * P1); T1 = 2 * node.T0 / (1 + sqrt(1 + 4 * c * node.T0)); }
      const M1 = machOf(cx, G, P1, T1);
      return M1 < cx.Mlim ? { P1, T1, M1 } : null;
    }
    // stagnation node: solve τ = χ(M) for the inlet Mach number, χ increasing on [0, Mlim]
    const T0 = tempOf(cx, node);
    const n = cx.iso ? cx.e : (k + 1) / (2 * (k - 1));
    const chi = (M) => M * pow(fac(cx, M), -n);
    const dchi = (M) => pow(fac(cx, M), -n - 1) * (1 - (cx.iso ? (k + 1) / 2 : 1) * M * M);
    const tau = G * sqrt(ZR * T0 / k) / node.P;
    if (!(tau < chi(cx.Mlim))) return null;
    let lo = 0, hi = cx.Mlim, M = min(tau, cx.Mlim * 0.5);
    for (let i = 0; i < 100; i++) {
      const r = chi(M) - tau;
      if (r > 0) hi = M; else lo = M;
      let Mn = M - r / dchi(M);
      // a Newton step within the tolerance ends the search before the bracket is tested: a step below the rounding of M
      // left Mn equal to M, outside the open bracket, and the bisection that followed threw the root away (some thirty
      // iterations where three do; own review of 6d47b58)
      if (abs(Mn - M) <= 1e-15 * max(M, 1e-30)) { M = Mn; break; }
      if (!(Mn > lo && Mn < hi)) Mn = (lo + hi) / 2;
      if (hi - lo <= 1e-16) { M = Mn; break; }
      M = Mn;
    }
    const f = fac(cx, M);
    const T1 = cx.iso ? cx.T : T0 / f;
    return { P1: node.P * pow(f, -cx.e), T1, M1: M };
  }

  // ------------------------------------------------------------------ closed forms
  // isothermal pipe or element: P2 from P1, G and F = f·L/D + ΣK (§9.4); NaN when the flux chokes
  function isoClosed(cx, P1, G, F) {
    if (!(G > 0) || !(F > 0)) return P1;
    const a2 = G * G * cx.ZR * cx.T; // G²ZRT = P*², the pressure where M = 1/√k
    const Ps = sqrt(a2);
    if (!(P1 > Ps)) return NaN;
    const h = (P2) => P1 * P1 - P2 * P2 - a2 * (F + 2 * log(P1 / P2));
    if (h(Ps) < 0) return NaN; // the subsonic branch never closes the relation: choked
    // h is concave and decreasing on (P*, P1]: Newton from P1 converges from the right
    let P2 = P1;
    for (let i = 0; i < 200; i++) {
      const s = h(P2) / (-2 * P2 + 2 * a2 / P2);
      let Pn = P2 - s;
      if (!(Pn > Ps)) Pn = (P2 + Ps) / 2;
      if (abs(Pn - P2) <= 1e-15 * P1) { P2 = Pn; break; }
      P2 = Pn;
    }
    return P2;
  }

  // adiabatic element: Fanno with f·L/D = F from the inlet state; null when it chokes
  function fannoK(cx, P1, T1, G, F) {
    const M1 = machOf(cx, G, P1, T1);
    if (!(M1 < 1)) return null;
    if (!(F > 0) || !(G > 0)) return { P2: P1, T2: T1, M2: M1 };
    const g = cx.ref, k = cx.k;
    const target = Gs.fannoFLD(g, M1) - F;
    if (target < 0) return null;
    // fannoFLD decreases from M1 to 1; derivative −4(1−M²)/(k·M³·(2+(k−1)M²))
    let lo = M1, hi = 1, M = M1;
    for (let i = 0; i < 200; i++) {
      const r = Gs.fannoFLD(g, M) - target;
      if (r > 0) lo = M; else hi = M;
      const d = -4 * (1 - M * M) / (k * M * M * M * (2 + (k - 1) * M * M));
      let Mn = d < 0 ? M - r / d : (lo + hi) / 2;
      // the tolerance relative to M, a step within it ending the search before the bracket is tested (see inlet). A step
      // equal to M sent the search to bisections that ended at a bracket of 10⁻¹⁵, absolute: a Mach number of 2·10⁻⁵ to
      // 5·10⁻¹¹ of itself, the loss of a valve almost closed (4.5 Pa) to 4·10⁻⁶, and the slopes the Newton takes from its
      // differences to the noise (a fortieth of the slope; own review of 6d47b58)
      if (d < 0 && abs(Mn - M) <= 1e-15 * M) { M = Mn; break; }
      if (!(Mn > lo && Mn < hi)) Mn = (lo + hi) / 2;
      if (hi - lo <= 1e-15 * hi) { M = Mn; break; }
      M = Mn;
    }
    return { P2: P1 * Gs.fannoP(g, M) / Gs.fannoP(g, M1), T2: T1 * Gs.fannoT(g, M) / Gs.fannoT(g, M1), M2: M };
  }

  // ------------------------------------------------------------------ the march (§9.6, §9.7)
  // The finite volumes of gas.js marchPipe (the same balances and averages per step), with an analytic Jacobian per
  // step, the gravity of the model (in the momentum and, unlike the reference, in the energy balance: cp·T₀ + g·z is kept
  // along an adiabatic pipe, G-39), and finer steps as the gas accelerates towards the sonic point (decision G-11):
  // a step changes M by at most 0.005 and by at most 5 % of what is left to the limit, and a step that has no subsonic
  // solution is cut by four. A pipe chokes when M reaches the limit before its end. keep: also return the profile.
  function march(cx, P1, T1, G, L, D, f, dz, nSeg = 100, keep = false) {
    const { ZR, cp, iso, Mlim } = cx;
    const g = cx.g, h0 = L / nSeg, slope = dz / L, hmin = L * 1e-12;
    const M1 = machOf(cx, G, P1, T1);
    const prof = keep ? [[0, P1, T1, M1]] : null;
    if (!(M1 < Mlim)) return { choked: true, xChoke: 0, P2: P1, T2: T1, M1, M2: M1, prof };
    // one finite volume of length hs: (Po, To) → [Pn, Tn], or null when the step has no subsonic solution
    function step(Po, To, hs) {
      const rhoO = Po / (ZR * To), Vo = G / rhoO;
      const cf = f * hs / (2 * D), gz = g * slope * hs;
      let Pn = max(Po * 0.5, Po - cf * rhoO * Vo * Vo - rhoO * gz), Tn = To;
      for (let it = 0; it < 60; it++) {
        const rhoN = Pn / (ZR * Tn), Vn = G / rhoN;
        const ra = (rhoO + rhoN) / 2, Va = (Vo + Vn) / 2;
        const F1 = (Pn - Po) + G * (Vn - Vo) + cf * ra * Va * Va + ra * gz;
        const dVdP = -Vn / Pn, drdP = rhoN / Pn;
        const a11 = 1 + G * dVdP + cf * (0.5 * drdP * Va * Va + ra * Va * dVdP) + 0.5 * drdP * gz;
        let sP, sT = 0;
        if (iso) sP = F1 / a11;
        else {
          const dVdT = Vn / Tn, drdT = -rhoN / Tn;
          const F2 = cp * (Tn - To) + (Vn * Vn - Vo * Vo) / 2 + gz;
          const a12 = G * dVdT + cf * (0.5 * drdT * Va * Va + ra * Va * dVdT) + 0.5 * drdT * gz;
          const a21 = Vn * dVdP, a22 = cp + Vn * dVdT;
          const det = a11 * a22 - a12 * a21;
          if (!(abs(det) > 0)) return null;
          sP = (F1 * a22 - F2 * a12) / det; sT = (a11 * F2 - a21 * F1) / det;
        }
        if (!isFin(sP) || !isFin(sT)) return null;
        Pn -= sP; Tn -= sT;
        if (!(Pn > 0) || !(Tn > 0)) return null;
        if (abs(sP) <= 1e-13 * Po && abs(sT) <= 1e-13 * To) return machOf(cx, G, Pn, Tn) < Mlim ? [Pn, Tn] : null;
      }
      return null;
    }
    // dM/dx at the inlet, from the ODE without gravity (the first step size)
    let dMdx = iso ? -(M1 / P1) * Gs.isoDpdx(cx.ref, P1, G, D, f, T1) : Gs.fannoDm2dx(cx.ref, M1 * M1, D, f) / (2 * M1);
    let P = P1, T = T1, M = M1, x = 0, n = 0;
    const maxSteps = nSeg + 4000;
    while (L - x > 1e-12 * L) {
      let hs = min(h0, L - x);
      if (dMdx > 0) hs = min(hs, max(hmin, min(0.005, 0.05 * (Mlim - M)) / dMdx));
      let r = step(P, T, hs);
      while (!r && hs > hmin) { hs /= 4; r = step(P, T, hs); }
      if (!r || ++n > maxSteps) return { choked: true, xChoke: x, P2: P, T2: T, M1, M2: M, prof };
      const Mn = machOf(cx, G, r[0], r[1]);
      dMdx = (Mn - M) / hs;
      P = r[0]; T = r[1]; M = Mn; x += hs;
      if (keep && (n % max(1, Math.round(nSeg / 20)) === 0 || L - x <= 1e-12 * L)) prof.push([x, P, T, M]);
      if (Mlim - M <= 1e-9 * Mlim && L - x > 1e-9 * L) return { choked: true, xChoke: x, P2: P, T2: T, M1, M2: M, prof };
    }
    return { choked: false, xChoke: null, P2: P, T2: T, M1, M2: M, prof };
  }

  // ------------------------------------------------------------------ a duct: pipe or K element
  // d = { L, A: [fwd, rev], D: [fwd, rev], K: [fwd, rev], lam: [fwd, rev], fm, eD, fx, dz }; dir = +1 (a → b) or −1.
  // A, D and lam are per direction because a K element is referred to the pipe it comes from.
  function friction(d, Re) {
    if (d.fm === 'explicit') return d.fx;
    if (d.fm === 'none') return 0;
    if (!(Re > 0)) return Infinity;
    // the laminar factor of the section (an annulus or a rectangle: src/core/hydraulics/friction.js); 1 for a K element
    const phi = d.phiLam || 1;
    return Re < d.reLam ? phi * 64 / Re : H.frictionFactor(Re, d.eD, d.reLam, d.reTurb, phi);
  }
  // laminar correction of the K values (the factor of the incompressible kTerm, network.js)
  function kFactor(lam, Re) {
    if (!lam || lam.mode === 'none') return 1;
    return H.laminarKFactor(Re, lam.mode === 'craneFt' ? lam.fT : lam.fTurb, lam.reLam, lam.reTurb);
  }

  // outlet of a duct for a mass flux G entering from the node `up`: { ok, P1, T1, M1, P2, T2, M2, f, Re, K, choked }
  function ductOut(cx, d, dir, up, G, keep = false) {
    const i = dir > 0 ? 0 : 1;
    const D = d.D[i];
    const Re = G * D / muAt(cx, up.T0);
    const f = d.L > 0 ? friction(d, Re) : 0;
    const K = d.K[i] * kFactor(d.lam[i], Re);
    const base = { f, Re, K };
    const s = inlet(cx, up, G);
    if (!s) return Object.assign(base, { ok: false, choked: true, entrance: true });
    // a smaller section inside the element (the hole of an orifice) may choke first: its critical flux
    if (d.cap && d.cap[i] && G > d.cap[i](cx, s)) return Object.assign(base, { ok: false, choked: true, throat: true });
    const out = Object.assign(base, s, { ok: true, choked: false });
    if (d.L > 0 && (!cx.iso || dir * d.dz !== 0)) {
      const r = march(cx, s.P1, s.T1, G, d.L, D, f + K * D / d.L, dir * d.dz, d.nSeg || 100, keep);
      if (r.choked) return Object.assign(out, { ok: false, choked: true, xChoke: r.xChoke });
      return Object.assign(out, { P2: r.P2, T2: r.T2, M2: r.M2, prof: r.prof });
    }
    const F = (d.L > 0 ? f * d.L / D : 0) + K;
    let r;
    if (cx.iso) {
      const P2 = isoClosed(cx, s.P1, G, F);
      if (!(P2 > 0)) return Object.assign(out, { ok: false, choked: true });
      r = { P2, T2: cx.T, M2: machOf(cx, G, P2, cx.T) };
    } else {
      r = fannoK(cx, s.P1, s.T1, G, F);
      if (!r) return Object.assign(out, { ok: false, choked: true });
    }
    // an element between two sections: the loss at the section the gas comes from, then the change of area without loss
    // (the stagnation state kept) to the section it leaves by (decision G-45). It gave the static pressure of the inlet
    // section to the outlet: 100 mm to 200 mm before a K of 1 lost −73.651 Pa and passed 34 % too much (review of
    // b26d626, item 26)
    const Aout = d.A && d.A[1 - i];
    if (!(d.L > 0) && Aout > 0 && abs(Aout - d.A[i]) > 1e-12 * d.A[i]) {
      const a = areaChange(cx, r, G * d.A[i] / Aout);
      if (!a) return Object.assign(out, { ok: false, choked: true });
      r = a;
    }
    return Object.assign(out, r);
  }
  // the static state of a gas of stagnation state (P2, T2, M2) that passes to a flux G2 without a loss: the subsonic
  // Mach number of P0/fac(M)^e, T0/fac(M) (the temperature of the line in the isothermal model) for that flux; null when
  // that flux is sonic or more
  function areaChange(cx, st, G2) {
    const f0 = fac(cx, st.M2), P0 = st.P2 * pow(f0, cx.e), T0 = cx.iso ? cx.T : st.T2 * f0;
    const at = (M) => { const fM = fac(cx, M), P = P0 / pow(fM, cx.e), T = cx.iso ? cx.T : T0 / fM; return { P, T, g: M * P * sqrt(cx.k / (cx.ZR * T)) }; };
    // the flux of a Mach number rises up to the sonic one (M = 1 adiabatic, 1/√k isothermal for the stagnation relation)
    const Mtop = cx.iso ? 1 / sqrt(cx.k) : 1;
    if (!(G2 > 0)) return { P2: P0, T2: T0, M2: 0 };
    if (at(Mtop).g < G2) return null;
    let lo = 0, hi = Mtop;
    for (let it = 0; it < 100; it++) { const mid = (lo + hi) / 2; if (at(mid).g < G2) lo = mid; else hi = mid; }
    const M = (lo + hi) / 2, x = at(M);
    return { P2: x.P, T2: x.T, M2: M };
  }
  // the pressure the outlet gives to a node of kind pk
  const outEq = (cx, s, pk) => (pk === 'static' ? s.P2 : p0Of(cx, s.P2, s.M2));
  // The K of a K element (a duct d of no length) that carries the mass flux G > 0 from `up` to the pressure Pd of a node
  // of kind pkd, in the relation of the element itself (its laminar correction included, as the K of a liquid): the K a
  // valve of that K would need for the same flow (decision G-49). The drop referred to the density and the velocity at
  // the inlet, as for a liquid, reads more than that K as the gas expands: a valve of K 612 at 14 % of drop read 658, of
  // K 3000 at 85 % read 5207, so a controlling valve gave a Cv the network did not pass. NaN when the element does not
  // lose pressure there (a control valve that adds it) or chokes.
  function elementK(cx, d, dir, up, G, Pd, pkd) {
    if (!(G > 0)) return NaN;
    const at = (K) => {
      const s = ductOut(cx, Object.assign({}, d, { K: [K, K], lam: [null, null] }), dir, up, G);
      return s.ok ? outEq(cx, s, pkd) - Pd : -Infinity;
    };
    if (!(at(0) > 0)) return NaN;
    let lo = 0, hi = max(1, d.K[dir > 0 ? 0 : 1] || 0);
    for (let n = 0; n < 200 && at(hi) > 0; n++) { lo = hi; hi *= 2; }
    for (let n = 0; n < 200 && hi - lo > 1e-13 * hi; n++) { const mid = (lo + hi) / 2; if (at(mid) > 0) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  // an exit without a loss between a node of kind pk and an outside pressure Pout (decision G-47): the pressure the node
  // needs for the flow m through the area A, positive out. Out, the jet leaves at the outside static pressure, with the
  // stagnation temperature T0 of the node; at the sonic flux of that pressure it chokes, and a larger flow leaves sonic at
  // a static pressure above the outside one, in proportion to the flow. In, the gas comes from rest outside: the outside
  // pressure is its stagnation pressure, Tout its temperature (NaN beyond the sonic flux). → { P, choked }
  function exitNeed(cx, m, A, Pout, T0, Tout, pk) {
    const G = abs(m) / A;
    if (m >= 0) {
      const s = inlet(cx, { P: Pout, pk: 'static', T0 }, G);
      if (s) return { P: outEq(cx, { P2: s.P1, M2: s.M1 }, pk), choked: false };
      const Ms = cx.Mlim, Ts = cx.iso ? cx.T : T0 / fac(cx, Ms), Gs = Ms * Pout * sqrt(cx.k / (cx.ZR * Ts));
      return { P: outEq(cx, { P2: Pout * G / Gs, M2: Ms }, pk), choked: true };
    }
    const s = inlet(cx, { P: Pout, pk: 'stagnation', T0: Tout }, G);
    return s ? { P: outEq(cx, { P2: s.P1, M2: s.M1 }, pk), choked: false } : { P: NaN, choked: true };
  }
  // the pressure at rest a height dz above a node: the column of the thermal model the march integrates, isothermal
  // P·exp(−g·dz/(ZR·T)), adiabatic the isentropic column P·(1 − g·dz/(cp·T0))^(cp/ZR) (cp·T + g·z constant at rest).
  // The adiabatic mode took the isothermal column, so the direction of a pipe near rest could follow the drawing and
  // the march find no flow (review of b26d626, item 15; G-38).
  // With n, the column of the n steps of the march itself, which a tiny flow reaches: the density of a step is the mean
  // of its ends, so a step of the isothermal column gives (1 − a)/(1 + a), a = g·dz/(2·n·ZR·T), and one of the adiabatic
  // column Pn·(1 + b/Tn) = Po·(1 − b/To), b = g·dz/(2·n·ZR), with T falling by g·dz/(n·cp). The exact column differs
  // from it by (g·dz/(ZR·T))³/(12·n²) of the pressure, 1.3·10⁻⁸ over 1000 m of air, more than the band of tiny drives
  // (10⁻⁹): a drive below that found no flux, and a small withdrawal at the top or the foot of such a pipe did not
  // converge (own review of 5c9c0b5)
  const restPressure = (cx, node, dz, n) => {
    if (!dz) return node.P;
    if (!(n > 0)) {
      if (cx.iso) return node.P * exp(-cx.g * dz / (cx.ZR * cx.T));
      const b = 1 - cx.g * dz / (cx.cp * node.T0);
      return b > 0 ? node.P * pow(b, cx.cp / cx.ZR) : 0;
    }
    if (cx.iso) { const a = cx.g * dz / (2 * n * cx.ZR * cx.T); return a < 1 ? node.P * exp(n * (Math.log1p(-a) - Math.log1p(a))) : 0; }
    const b = cx.g * dz / (2 * n * cx.ZR), dT = cx.g * dz / (n * cx.cp);
    let P = node.P, T = node.T0;
    for (let i = 0; i < n; i++) {
      const Tn = T - dT;
      if (!(Tn > 0) || !(b < T)) return 0;
      P *= (1 - b / T) / (1 + b / Tn);
      T = Tn;
    }
    return P;
  };
  // the column of a link: that of its march (a pipe), none in an element without length
  const restOf = (cx, d, node, dz) => restPressure(cx, node, dz, d.L > 0 ? d.nSeg || 100 : 0);

  // mass flux G ≥ 0 entering from `up` that gives the pressure Pd at a node of kind pkd; choked when Pd is below the
  // outlet pressure at the critical flux. G0: starting value (the last solution of the same link). Returns
  // { G, s (outlet state), choked }.
  function solveFlux(cx, d, dir, up, Pd, pkd, G0) {
    const P0 = up.P;
    const ev = (G) => { const s = ductOut(cx, d, dir, up, G); return s.ok ? { G, F: outEq(cx, s, pkd) - Pd, s } : null; };
    let lo = { G: 0, F: restOf(cx, d, up, dir * d.dz) - Pd, s: null }, hi = null, choked = null, prev = null;
    // tolerance on the outlet pressure: relative to the drive (a small drop still gets a precise flow), above round-off
    const tol = max(1e-14 * max(P0, Pd), 1e-11 * lo.F);
    // first value: the last solution, or an incompressible estimate with f = 0.02
    let G = G0 > 0 ? G0 : (() => {
      const rho = rhoOf(cx, P0, tempOf(cx, up)), i = dir > 0 ? 0 : 1;
      const F = (d.L > 0 ? (d.fm === 'explicit' ? d.fx : 0.02) * d.L / d.D[i] : 0) + d.K[i] + 1;
      return sqrt(2 * rho * max(lo.F, 1e-9 * P0) / F);
    })();
    for (let it = 0; it < 200; it++) {
      const r = ev(G);
      if (!r) choked = choked === null ? G : min(choked, G);
      else {
        if (abs(r.F) <= tol) return { G, s: r.s, choked: false };
        if (r.F > 0) lo = r; else hi = r;
      }
      const top = hi ? hi.G : choked;
      // next value: secant on the last two valid points (or with the bracket ends), kept inside the bracket
      let Gn = NaN;
      if (r && prev && prev.G !== r.G) Gn = r.G - r.F * (r.G - prev.G) / (r.F - prev.F);
      else if (r && hi && lo.s) Gn = lo.G - lo.F * (hi.G - lo.G) / (hi.F - lo.F);
      if (r) prev = r;
      if (top === null || top === undefined) { if (!(Gn > lo.G)) Gn = max(lo.G, G) * 2 || 1e-6; else Gn = min(Gn, max(lo.G, G) * 4); }
      else if (!(Gn > lo.G && Gn < top)) Gn = (lo.G + top) / 2;
      if (top !== null && top !== undefined && top - lo.G <= 1e-14 * top) break;
      G = Gn;
    }
    // a bracket with a change of sign that cannot shrink further: the end with the smaller misfit. One whose outlet
    // misses the pressure by more than a thousandth of the drive found no root (miss): the solution is not converged
    // (review of b26d626, item 15: 8.8·10⁻²⁴² kg/s and 561 Pa off the pressure imposed, marked converged)
    const F0 = abs(restOf(cx, d, up, dir * d.dz) - Pd), far = (F) => abs(F) > max(1e-3 * F0, 1e-9 * max(P0, Pd));
    if (hi) return !lo.s || abs(hi.F) < abs(lo.F) ? { G: hi.G, s: hi.s, choked: false, miss: far(hi.F) } : { G: lo.G, s: lo.s, choked: false, miss: far(lo.F) };
    // no subsonic solution: the link is choked at the largest flux that does not choke
    if (lo.s) return { G: lo.G, s: lo.s, choked: true };
    return { G: 0, s: ductOut(cx, d, dir, up, 0), choked: false, miss: true };
  }

  // mass flow of a duct link (a → b positive) from its two nodes, with its derivatives when wanted (R-24 at choking)
  //   cache: { G, dir } of the previous call (warm start)
  // Returns { m, dPa, dPb, choked, dir, G, s }
  function ductFlow(cx, d, na, nb, cache, wantDer) {
    const restB = restOf(cx, d, na, d.dz);
    const fwd = nb.P < restB, rev = na.P < restOf(cx, d, nb, -d.dz);
    let dir = fwd ? 1 : rev ? -1 : 0;
    // A direction kept (cache.keep: the flow of the first guess of a pipe that choked, or of the step before in a run in
    // time). Both ends may drive a flow, each way with the column of its own gas (a vertical pipe between gas hot below
    // and cold above): the direction kept, not the one of the drawing (item 51 of the review of ba4ac5e). From a node of
    // static pressure the gas enters at speed, its stagnation pressure above the static one, so a flow the rest pressures
    // no longer give runs on, choked, while the outlet at the critical flux is above the pressure there (G-12; item 50)
    // Where both drive, the direction at the unknowns the Newton method last accepted (cache.acc) wins in a steady state
    // too, and the direction kept before the first of them: the one of the drawing was taken there, and a reservoir of gas
    // at 325 K fed through a pipe 8 m above it by gas at 300 K had no solution, the flow it needed lying between the small
    // flow up of its hot column and the larger one down of the cold one (500 iterations without converging; own review of
    // 5c9c0b5, G-65). The direction of the last evaluation would not do: the trials of the line search, rejected, set it
    const before = cache ? cache.acc || (cache.keep ? cache.dir : 0) : 0;
    if (before && before !== dir && (before > 0 ? fwd : rev)) dir = before;
    if (cache && cache.keep && cache.dir && cache.dir !== dir) {
      const kd = cache.dir, up = kd > 0 ? na : nb, dn = kd > 0 ? nb : na;
      const c = up.pk === 'static' && !d.restIn ? criticalOf(cx, d, kd, up) : null;
      if (c && outEq(cx, c.s, dn.pk) >= dn.P) {
        const A = d.A[kd > 0 ? 0 : 1] * d.N, dG = A * c.G / up.P;
        cache.G = c.G;
        return { m: kd * A * c.G, choked: true, dir: kd, G: c.G, s: c.s, dPa: wantDer && kd > 0 ? dG : 0, dPb: wantDer && kd < 0 ? -dG : 0, miss: false };
      }
    }
    if (!dir) return zeroFlow(cx, d, na, nb, cache, wantDer);
    // an outside pressure that a flow enters from (d.restIn: an exit valve) holds its gas at rest, its pressure the
    // stagnation one (G-47)
    const up = dir > 0 ? na : d.restIn ? Object.assign({}, nb, { pk: 'stagnation' }) : nb, dn = dir > 0 ? nb : na;
    const A = d.A[dir > 0 ? 0 : 1] * d.N;
    // very small drive: linear through zero (a finite slope where the relation has a square root). The drive is the rest
    // pressure the upstream node gives the downstream end, less the pressure there
    const restDn = dir > 0 ? restB : restOf(cx, d, nb, -d.dz), drive = restDn - dn.P;
    const tiny = 1e-9 * max(na.P, nb.P);
    if (drive < tiny) return zeroFlow(cx, d, na, nb, cache, wantDer, dir);
    const G0 = cache && cache.dir === dir ? cache.G : 0;
    const r = solveFlux(cx, d, dir, up, dn.P, dn.pk, G0);
    if (cache) { cache.G = r.G; cache.dir = dir; }
    const out = { m: dir * A * r.G, choked: r.choked, dir, G: r.G, s: r.s, dPa: 0, dPb: 0, miss: !!r.miss };
    if (!wantDer) return out;
    let dGdUp, dGdDn;
    if (r.choked) { dGdUp = r.G / up.P; dGdDn = 0; }
    else {
      // dF/dG and ∂F/∂P_up by differences at the solution; dG/dP_down = 1/(dF/dG), dG/dP_up = −(∂F/∂P_up)/(dF/dG)
      const F0 = outEq(cx, r.s, dn.pk);
      let hG = r.G * 1e-7, s1 = ductOut(cx, d, dir, up, r.G + hG);
      if (!s1.ok) { hG = -hG; s1 = ductOut(cx, d, dir, up, r.G + hG); }
      const dFdG = s1.ok ? (outEq(cx, s1, dn.pk) - F0) / hG : -Infinity;
      const hP = up.P * 1e-7;
      const s2 = ductOut(cx, d, dir, Object.assign({}, up, { P: up.P + hP }), r.G);
      const dFdUp = s2.ok ? (outEq(cx, s2, dn.pk) - F0) / hP : 1;
      dGdDn = isFin(dFdG) && dFdG < 0 ? 1 / dFdG : 0;
      dGdUp = isFin(dFdG) && dFdG < 0 ? -dFdUp / dFdG : r.G / up.P;
      // a drive too small for the differences of the march (a link of almost no loss: its change with the flux is of the
      // size of the rounding): the slopes of the loss law at the flux, ΔP ∝ G^n (lossExponent). The drive follows the
      // upstream pressure through its column (restDn/P_up, 1.036 down 300 m of air): the slope of the downstream end
      // taken for both ends left the node of a small withdrawal at the foot of a vertical branch with a Jacobian of the
      // wrong sign, and the solution did not converge (own review of 5c9c0b5)
      if (!(isFin(dFdG) && dFdG < 0) || drive < 1e-6 * up.P) { const n = lossExponent(cx, d, dir, r.G, up.T0); dGdDn = -r.G / (n * drive); dGdUp = r.G / (n * drive) * restDn / up.P; }
    }
    if (dir > 0) { out.dPa = A * dGdUp; out.dPb = A * dGdDn; }
    else { out.dPb = -A * dGdUp; out.dPa = -A * dGdDn; }
    return out;
  }
  // The exponent n of the loss law of a duct at the flux G, ΔP ∝ G^n, from its friction and its K values with their
  // laminar correction: 2 for a constant factor, 1 for a laminar flow (f = 64/Re), between them in the transition. The
  // slopes of a small drive took 2 for any flow: a laminar pipe of 45 m dropping 10 m to a reservoir, its flow a few
  // grams per second, had half its slope, the Newton steps went twice too far, and the solution did not converge in 500
  // iterations (own review of 5c9c0b5)
  function lossExponent(cx, d, dir, G, T0) {
    const i = dir > 0 ? 0 : 1, D = d.D[i], mu = muAt(cx, T0);
    const sum = (Gx) => { const Re = Gx * D / mu; return (d.L > 0 ? friction(d, Re) * d.L / D : 0) + d.K[i] * kFactor(d.lam[i], Re); };
    const e = 1e-6, a = sum(G), b = sum(G * (1 + e));
    const n = 2 + Math.log(b / a) / Math.log1p(e);
    return a > 0 && b > 0 && isFin(n) ? Math.min(Math.max(n, 1), 3) : 2;
  }
  // the largest flux that enters a duct from `up` in the direction dir without choking on the way, and the state at its
  // outlet; null when none does
  function criticalOf(cx, d, dir, up) {
    let lo = 0, hi = 0, sLo = null;
    let G = 1e-3 * up.P / sqrt(cx.ZR * tempOf(cx, up));
    for (let i = 0; i < 200; i++, G *= 2) { const s = ductOut(cx, d, dir, up, G); if (s.ok) { lo = G; sLo = s; } else { hi = G; break; } }
    if (!sLo || !hi) return null;
    for (let i = 0; i < 100 && hi - lo > 1e-13 * hi; i++) {
      const Gm = (lo + hi) / 2, s = ductOut(cx, d, dir, up, Gm);
      if (s.ok) { lo = Gm; sLo = s; } else hi = Gm;
    }
    return { G: lo, s: sLo };
  }
  // flow in the band of tiny drives: linear between −m(δ) and +m(δ), on the side whose drive is the larger (the rest
  // pressure each end gives the other end). With gravity in the adiabatic model each direction has the column of the
  // gas it carries, so there may be a band where neither end drives a flow: no flow there. The line of the forward band
  // was taken whatever the drive, so a vertical pipe of 500 m between 500 and 472.3 kPa(a) drew −17.27 kg/s at rest and
  // −35.95 kg/s drawn the other way (item 29 of the review of f1e1e59)
  // dir (optional): the direction of the flow where both ends drive one (G-65), whose drive is within the band: the
  // larger drive of the other direction, taken instead, put the slope of the band over it, 1.1 kg/s through a pipe that
  // carried 1.4 g/s, and the solution stalled (own review of 5c9c0b5, G-66)
  function zeroFlow(cx, d, na, nb, cache, wantDer, dir) {
    const tiny = 1e-9 * max(na.P, nb.P);
    const restB = restOf(cx, d, na, d.dz), restA = restOf(cx, d, nb, -d.dz);
    const fwd = restB - nb.P, rev = restA - na.P; // > 0: a drive towards b, towards a
    const forward = dir ? dir > 0 : fwd >= rev, drive = forward ? fwd : rev;
    let r, slope;
    if (forward) {
      r = solveFlux(cx, d, 1, na, restB - tiny, nb.pk, 0);
      slope = d.A[0] * d.N * r.G / tiny; // dm/d(drive)
    } else {
      const up = d.restIn ? Object.assign({}, nb, { pk: 'stagnation' }) : nb;
      r = solveFlux(cx, d, -1, up, restA - tiny, na.pk, 0);
      slope = d.A[1] * d.N * r.G / tiny;
    }
    // no end drives a flow: none, with the slopes of the band fading with the distance to it (a Jacobian that is not
    // singular at a free node)
    if (drive < -tiny) {
      const w = wantDer ? slope * tiny / -drive : 0;
      return { m: 0, choked: false, dir: 0, G: 0, s: r.s, dPa: forward ? w * restB / na.P : w, dPb: forward ? -w : -w * restA / nb.P };
    }
    const sg = forward ? 1 : -1;
    return {
      m: sg * slope * drive, choked: false, dir: 0, G: abs(drive) / tiny * r.G, s: r.s,
      dPa: wantDer ? (forward ? slope * restB / na.P : slope) : 0, dPb: wantDer ? (forward ? -slope : -slope * restA / nb.P) : 0,
    };
  }

  // a pipe whose flow m (a → b positive) is an unknown: the state at b, marched from a whatever the direction. Against
  // the flow the losses change sign (the march runs from the outlet back to the inlet); the gas is at the T0 of the node
  // it comes from, which against the flow reaches end a with T0_b + g·Δz/cp (G-39), blended across a band of tiny flows
  // so that the relation stays continuous through zero
  function pipeOut(cx, d, na, nb, m, keep = false) {
    const fwd = m >= 0, i = fwd ? 0 : 1, A = d.A[i] * d.N, D = d.D[i], G = abs(m) / A;
    const T0r = cx.iso ? nb.T0 : nb.T0 + cx.g * d.dz / cx.cp;
    let T0 = fwd ? na.T0 : T0r;
    if (!cx.iso && na.T0 !== T0r) {
      const band = 1e-9 * A * na.P / sqrt(cx.ZR * na.T0);
      const w = m >= band ? 1 : m <= -band ? 0 : (m + band) / (2 * band);
      T0 = w * na.T0 + (1 - w) * T0r;
    }
    const Re = G * D / muAt(cx, T0);
    // no flow, no loss (the factors of a laminar flow are not defined at zero)
    const f = G > 0 && d.L > 0 ? friction(d, Re) : 0;
    const K = G > 0 && d.K[i] > 0 ? d.K[i] * kFactor(d.lam[i], Re) : 0;
    const s = inlet(cx, { P: na.P, pk: na.pk, T0 }, G);
    if (!s) return null;
    const r = march(cx, s.P1, s.T1, G, d.L, D, (fwd ? 1 : -1) * (f + K * D / d.L), d.dz, d.nSeg || 100, keep);
    if (r.choked) return null;
    return Object.assign({ G, f, Re, K, P2: r.P2, T2: r.T2, M2: r.M2, prof: r.prof, Pb: outEq(cx, r, nb.pk) }, s);
  }

  // ------------------------------------------------------------------ nozzle
  // mass flow through an effective area CdA from the node `up` to an outside static pressure Pext (isentropic; the
  // node is taken as the stagnation state ahead of the nozzle). Negative when the outside pressure is the higher one.
  // a nozzle fed through a pipe of area Afeed from a node of static pressure: the stagnation pressure of the end of the
  // pipe, P·fac(M)^e with M of the flow of the nozzle there, found by substitution. A static node fed the nozzle as if
  // at rest, which passed 26 % less at Mach 0.011 (review of b26d626, item 32; G-45)
  function nozzleFed(cx, up, Pext, CdA, Text, Afeed) {
    // a band of tiny drives, linear through zero (the flow of a nozzle grows with the square root of its drop, so its
    // slope has no end at rest, and a nozzle at the end of a line with no supply did not converge: item 28 of the review
    // of f1e1e59)
    const dP = up.P - Pext, band = 1e-9 * max(up.P, Pext);
    if (abs(dP) < band) {
      const Pe = Pext + band, edge = nozzleFedOut(cx, Object.assign({}, up, { P: Pe }), Pext, CdA, Text, Afeed);
      return { m: edge.m * dP / (Pe - Pext), choked: false };
    }
    return nozzleFedOut(cx, up, Pext, CdA, Text, Afeed);
  }
  function nozzleFedOut(cx, up, Pext, CdA, Text, Afeed) {
    if (!(Afeed > 0) || up.pk !== 'static' || !(up.P >= Pext)) return nozzleFlow(cx, up, Pext, CdA, Text);
    const T0 = tempOf(cx, up);
    // the stagnation state of the end of the pipe for a flow m (its Mach number at the static pressure P; in the
    // adiabatic model the static temperature T0/fac follows the Mach number). The isothermal model holds the static
    // temperature there, so the nozzle, short and without heat, expands the gas from T·fac(M): from T itself, the
    // stagnation pressure of the pipe at a temperature of rest passed √fac(M) more than the pipe brought with no drop at
    // all, the flow had two roots that met and left none past a drop of 0.06 %, and it jumped to the sonic end of the pipe
    // (holes of 95 % to 99.9 % of the area of the pipe did not converge in a band of outside pressures; own review of
    // 5c9c0b5)
    const at = (m) => {
      const G = m / Afeed;
      let M = machOf(cx, G, up.P, T0);
      for (let k = 0; k < 30 && !cx.iso; k++) M = machOf(cx, G, up.P, T0 / fac(cx, M));
      if (!(M < 1)) return nozzleFlow(cx, Object.assign({}, up, { P: Infinity }), Pext, CdA, Text);
      return nozzleFlow(cx, Object.assign({}, up, { P: p0Of(cx, up.P, M) }), Pext, CdA, Text, cx.iso ? T0 * fac(cx, M) : T0);
    };
    // the flow is the root of nozzle(P0(m)) = m, between none and the flow at which the end of the pipe would be sonic
    const Mtop = 0.99 * (cx.iso ? 1 / sqrt(cx.k) : 1), Ttop = cx.iso ? T0 : T0 / fac(cx, Mtop);
    let lo = 0, hi = Afeed * Mtop * up.P * sqrt(cx.k / (cx.ZR * Ttop));
    // the first root from no flow up: the flow doubled from 2⁻⁶⁰ of the top until the nozzle passes no more than it. The
    // top alone missed the root of low velocity where the nozzle passes more again near the sonic end (a hole of 97 mm on
    // 100 mm took the node at rest, 23 % less flow than 96 mm; item 7 of the review of f1e1e59)
    // Without a root below the top (holes nearly as large as the pipe, whose nozzle passes more than the pipe brings at
    // any velocity) the end of the pipe chokes: the flow of the top. The nozzle at the node as at rest, taken there
    // before, gave a solution of its own: 0.18 kg/s for 0.24 at 99.8 mm on 100 mm
    let found = false;
    for (let i = 60; i >= 0; i--) {
      const m = hi * Math.pow(2, -i), y = at(m);
      if (!isFin(y.m)) return nozzleFlow(cx, up, Pext, CdA, Text);
      if (y.m <= m) { hi = m; found = true; break; }
      lo = m;
    }
    if (!found) return { m: hi, choked: true };
    for (let it = 0; it < 200 && hi - lo > 1e-15 * hi; it++) { const mid = (lo + hi) / 2; if (at(mid).m > mid) lo = mid; else hi = mid; }
    return at((lo + hi) / 2);
  }
  function nozzleFlow(cx, up, Pext, CdA, Text, T0up) {
    const { k, ZR } = cx;
    const rc = pow(2 / (k + 1), cx.e);
    const flow = (P0, T0, Pb) => {
      const r = max(Pb / P0, rc);
      return CdA * P0 * sqrt(2 * k / ((k - 1) * ZR * T0) * max(0, pow(r, 2 / k) - pow(r, (k + 1) / k)));
    };
    if (up.P >= Pext) return { m: flow(up.P, T0up || tempOf(cx, up), Pext), choked: Pext / up.P < rc };
    return { m: -flow(Pext, Text, up.P), choked: up.P / Pext < rc };
  }

  Object.assign(PumpIt.gas, {
    flow: { context, fac, machOf, rhoOf, p0Of, tempOf, muAt, inlet, isoClosed, fannoK, march, friction, kFactor, ductOut, outEq, elementK, exitNeed, restPressure, restOf, solveFlux, ductFlow, pipeOut, nozzleFlow, nozzleFed },
  });
})(typeof window !== 'undefined' ? window : globalThis);
