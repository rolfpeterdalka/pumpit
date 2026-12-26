// Helpers shared by several junction types (valve loss models, equivalent Cv, discharge results).
(function (root) {
  const PumpIt = root.PumpIt;
  const U = PumpIt.units;
  const q = PumpIt.model.q;
  const { GAL_MIN } = PumpIt.solver.util;

  // a valve given by its opening and its characteristic (§7.2 of the time simulation): the Cv at the opening x (0 to 1),
  // linear (Cv = Cvmax·x) or of equal percentage (Cv = Cvmax·R^(x−1), R the rangeability); no opening closes it
  const CHARS = ['linear', 'equalPct'];
  function cvAtOpening(char, CvMax, R, x) {
    if (!(x > 0)) return 0;
    const xx = Math.min(1, x);
    return char === 'equalPct' ? CvMax * Math.pow(R, xx - 1) : CvMax * xx;
  }
  // the opening (0 to 1) of a Cv, by the inverse of the characteristic
  function openingOfCv(char, CvMax, R, Cv) {
    if (!(Cv > 0)) return 0;
    const r = Cv / CvMax;
    const x = char === 'equalPct' ? 1 + Math.log(r) / Math.log(R) : r;
    return Math.min(1, Math.max(0, x));
  }
  // a Cv that no opening gives: above 0 and below the least of an equal percentage characteristic (Cvmax/R, at the
  // smallest opening). The ideal valve holds its set point there, but the real one would be shut: its opening is not given
  // (item 37 of the review of ba4ac5e; in the water hammer, item 29 of the review of 3ceb0df)
  const belowRange = (char, CvMax, R, Cv) => char === 'equalPct' && R > 1 && Cv > 0 && Number.isFinite(Cv) && Cv < (CvMax / R) * (1 - 1e-9);
  // the Cv of a valve by opening, and whether it is shut
  const openingCv = (j) => cvAtOpening(j.char, j.CvMax, j.R, j.open / 100);
  const shutByOpening = (j) => j.lossModel === 'opening' && !(j.open > 0);

  // valve loss: Cv (US, water SG at 60 °F), Kv (metric), the Cv of an opening, or K through the given function
  function valveLoss(j, kFn, rho) {
    const cvLoss = (Cv) => (m) => { const Qg = Math.abs(m) / rho / GAL_MIN; return Math.sign(m) * (rho / 999.0) * (Qg / Cv) ** 2 * U.PSI; };
    if (j.lossModel === 'Cv') return cvLoss(j.Cv);
    if (j.lossModel === 'opening') return cvLoss(openingCv(j));
    if (j.lossModel === 'Kv') return (m) => { const Qh = Math.abs(m) / rho * 3600; return Math.sign(m) * (rho / 1000) * (Qh / j.Kv) ** 2 * 1e5; };
    return kFn;
  }

  // A check valve opens again at its set difference itself (T-25), within the rounding of the pressures Pa and Pb on its
  // two sides: 300 kPa(a) against 200 kPa(a) stayed shut on a setting of 100 kPa, and 0.002 Pa more opened it (item 56 of
  // the review of ba4ac5e); without a setting the margin of 1 mPa keeps it from chattering on a difference that is zero
  // but for rounding. The steady state, the time simulation and every model of the water hammer share it (the check
  // valve by deceleration asked 1 mPa beyond the setting and stayed shut at it; item 23 of the review of 3ceb0df)
  function checkReopens(dP, dPopen, Pa, Pb) {
    return dPopen > 0 ? dP >= dPopen - 1e-9 * Math.max(Math.abs(Pa), Math.abs(Pb)) : dP > 1e-3;
  }

  // checklist entries of the valve loss model
  function checkValveLoss(j, miss) {
    if (j.lossModel === 'K' && !(j.K >= 0)) miss.push('K');
    if (j.lossModel === 'Cv' && !(j.Cv > 0)) miss.push('Cv');
    if (j.lossModel === 'Kv' && !(j.Kv > 0)) miss.push('Kv');
    if (j.lossModel === 'opening') checkCharacteristic(j, miss, true);
  }
  // the characteristic of a valve (and its opening, when the opening is the loss model)
  function checkCharacteristic(j, miss, opening) {
    const T = PumpIt.i18n.t;
    if (!(j.CvMax > 0)) miss.push(T('junctions.lossModel.check.CvMax'));
    if (!CHARS.includes(j.char)) miss.push(T('junctions.lossModel.check.char'));
    else if (j.char === 'equalPct' && !(j.R > 1)) miss.push(T('junctions.lossModel.check.R'));
    if (opening && !(Number.isFinite(j.open) && j.open >= 0 && j.open <= 100)) miss.push(T('junctions.lossModel.check.open'));
  }

  // Cv equivalent to a mass flow and a pressure drop
  function equivalentCv(m, dP, rho) {
    const Qg = Math.abs(m) / rho / GAL_MIN, dPpsi = dP / U.PSI;
    return dP > 0 ? Qg * Math.sqrt((rho / 999.0) / dPpsi) : NaN;
  }

  // the same with the loss along the flow (m and dP in the direction of the drawing): a valve drawn against the flow
  // has its coefficient too; the results keep the signs of the flow and of the pressure difference
  const flowCv = (m, dP, rho) => equivalentCv(m, m < 0 ? -dP : dP, rho);

  // valve result row of an in-line (two-port) valve
  // the Cv of a valve by its opening at rest: that of its characteristic at its opening (0 closed), since the flow and
  // the drop give none there (the sign of the drop of the drawing left it 0 one way and unknown the other, so an event on
  // it fired in one drawing only; item 3 of the review of f1e1e59). null with a flow, or for other loss models
  function restCv(j, m) {
    // (an exit valve too, and in the compressible mode: a gas valve or an exit valve at rest had no Cv, and a condition on
    // its Cv never fired; item 15 of the review of ba4ac5e)
    if ((j.type !== 'valve' && j.type !== 'exitvalve') || j.lossModel !== 'opening' || Math.abs(m) > 1e-9) return null;
    return j.closed ? 0 : openingCv(j);
  }
  function inlineValveResult(j, jr, rc) {
    const { rho } = rc.env;
    const vr = { type: j.type, m: rc.m, Q: rc.m / rho, dP: rc.dP, Pin: jr.Pin, P0in: rc.P0in, K: jr.K, state: PumpIt.i18n.t('junctions.states.open') };
    vr.Cv = restCv(j, rc.m) ?? flowCv(rc.m, rc.dP, rho);
    return vr;
  }

  // the K of the end of pipe pid at a single-node junction j (its pipeK): out of the junction into the pipe, and in from
  // the pipe. A junction whose pressure is the static pressure at the end of its pipe (def.atPipeEnd: an imposed static
  // pressure) has no loss there, so that its pressure holds at the end of the pipe, where the results of the pipe show
  // it; the K values the model holds there are left out (leftOut, for a caution; decision 2a of the review of a952425)
  function pipeEndK(j, pid) {
    const pk = j.pipeK && j.pipeK[pid];
    const out = (pk && pk.kOut) || 0, inn = (pk && pk.kIn) || 0;
    const def = PumpIt.junctionTypes.get(j.type);
    if (def && def.atPipeEnd && def.atPipeEnd(j)) return { out: 0, in: 0, leftOut: out !== 0 || inn !== 0 };
    return { out, in: inn, leftOut: false };
  }

  // flow and pressure drop through the discharge link of a single-node junction (nozzle, exit valve)
  function dischargeResults(j, jr, rc) {
    const el = rc.links.find((l) => l.kind === 'ext' && l.jid === j.id);
    if (el) { jr.m = rc.mOf(el); jr.Q = jr.m / rc.env.rho; jr.dP = rc.P0 - rc.Pn(el.b); jr.Pext = rc.Pn(el.b); outside(jr); }
  }
  // the outlet of a discharge is the outside pressure, at rest, as a condition on it reads it (T-39): the outlet columns
  // and the extremes of the junction repeated the pressure of its node, 195 kPa above the pressure that fired a table
  // (item 17 of the review of ba4ac5e)
  function outside(jr) {
    if (!Number.isFinite(jr.Pext)) return;
    jr.Pout = jr.Pext; jr.P0out = jr.Pext;
  }

  // K of a valve referred to the flow area A [m²]: the K given, or the K that the liquid relations of Cv (water at
  // 60 °F, 999 kg/m³) and Kv (1000 kg/m³) give at that area, flow-free. Both modes build a valve of any loss model as a K
  // element of this K, so a Cv, a Kv or an opening takes the laminar correction of the K values as a K does (the
  // incompressible mode took the Cv relation as it is: with 300 cP, a valve of K 3 and the same valve by its Cv gave flows
  // 24 % apart; own review of 350da79)
  //   Cv: ΔP = (ρ/999)·(Q/Cv)²·psi with Q in gpm → K = 2·A²·psi/(999·gpm²·Cv²)
  //   Kv: ΔP = (ρ/1000)·(Q/Kv)²·bar with Q in m³/h → K = 200·(3600·A/Kv)²
  function gasValveK(j, K, A) {
    if (j.lossModel === 'Cv' || j.lossModel === 'opening') { const Cv = j.lossModel === 'Cv' ? j.Cv : openingCv(j); return 2 * A * A * U.PSI / (999.0 * GAL_MIN * GAL_MIN * Cv * Cv); }
    if (j.lossModel === 'Kv') return 200 * (3600 * A / j.Kv) ** 2;
    return K;
  }
  // Cv equivalent to a K at the flow area A (the inverse of gasValveK)
  const gasEquivalentCv = (K, A) => (K > 0 ? Math.sqrt(2 * A * A * U.PSI / (999.0 * GAL_MIN * GAL_MIN * K)) : NaN);

  // the link of a discharge without a loss (an exit valve of K 0, holes as large as their pipe): its flow an unknown, the
  // pressure of its node the one the flow needs through the area A (exitNeed, decision G-47). The isothermal model tied
  // the static pressure of the node to the outside one both ways, which gave the gas that comes in the velocity of the
  // pipe outside; the adiabatic model, whose node is a stagnation one, found no flow in for an exit valve below K 1
  function gasExitTie(lk, net, A) {
    const Fw = PumpIt.gas.flow, cx = net.cx;
    lk.need = (m, na, nb) => Fw.exitNeed(cx, m, A, nb.P, na.T0, nb.T0, na.pk);
    Object.assign(lk, { mode: 'dP', value: 0, conScale: 'P', con: (m, na, nb) => na.P - lk.need(m, na, nb).P });
  }

  // an inflow through a discharge (a nozzle, an exit valve) beyond the rounding of a flow that is zero: 10⁻⁹ of the flow
  // at 0.01 m/s in its pipe, as a reverse flow in the results, and in the compressible mode ten times the mass that the
  // Newton method leaves at a node at rest (rc.mTiny). A nozzle or an exit valve at rest past a closed valve, its flow
  // −4·10⁻¹³ kg/s, warned of gas coming in from outside (own review of 6d47b58)
  function inflowOf(jr, rc) {
    let A = 0;
    for (const p of rc.con || []) { const r = rc.pipeOf(p.id); if (r && r.A > 0) A = Math.max(A, r.A * (r.N || 1)); }
    const rho = jr.rho > 0 ? jr.rho : rc.env && rc.env.rho > 0 ? rc.env.rho : 0;
    return jr.m < -Math.max(1e-9 * rho * A * 0.01, rc.mTiny || 0);
  }

  // flow and pressures through the discharge link of a single-node junction in the compressible mode
  function gasDischargeResults(j, jr, rc) {
    const el = rc.links.find((l) => l.kind === 'ext' && l.jid === j.id);
    if (!el) return;
    jr.m = rc.mOf(el);
    jr.Pext = rc.res.P[el.b];
    jr.dP = rc.P0 - jr.Pext;
    outside(jr);
    jr.Q = jr.rho > 0 ? jr.m / jr.rho : NaN;
    jr.QN = jr.m / rc.env.rhoN;
    const s = el.idx >= 0 ? rc.res.st[el.idx] : null;
    jr.choked = !!(s && s.choked) || !!(el.need && el.idx >= 0 && el.need(jr.m, rc.nodeOf(el.a), rc.nodeOf(el.b)).choked);
    if (jr.choked && !rc.nd.isolated) rc.warn('warning', PumpIt.i18n.t('core.gas.chokedJunction', { id: j.id, m: PumpIt.solver.util.fmtSI(Math.abs(jr.m)) }), 'j:' + j.id);
  }

  // a node of the gas network as the relations see it, from a solution (pk: the kind of pressure of the node)
  const gasNode = (pk, sol, ix) => ({ P: sol.P[ix], pk, T0: sol.T0 ? sol.T0[ix] : NaN });
  // Mach number of a pipe at its end on node ix, from the current link states (0 when unknown)
  function gasMachAt(sol, P, ix) {
    const l = P && P.link;
    if (!l || l.idx === undefined || l.idx < 0) return 0;
    const r = sol.st[l.idx];
    if (!r || !r.s || !r.dir) return 0;
    return (r.dir > 0) === (l.a === ix) ? r.s.M1 || 0 : r.s.M2 || 0;
  }
  // pressure of a node on a basis ('static' | 'stagnation'), converted with the Mach number M of the gas there
  function gasBasisP(cx, nd, basis, M) {
    if (basis === nd.pk || !M) return nd.P;
    const f = Math.pow(1 + (cx.k - 1) / 2 * M * M, cx.e);
    return basis === 'static' ? nd.P / f : nd.P * f;
  }

  // ---------- time simulation (docs/time-simulation.md)
  // what a table drives in a valve (in-line or exit): the value of its loss model. K is interpolated in c = 1/√K (a
  // closing ramp in K behaves like the same ramp in Cv), with c = 0 for a closed valve (K < 0); a Cv or a Kv in its own
  // value. K < 0, Cv ≤ 0 or Kv ≤ 0 closes the valve, any other value opens it
  const K_SPACE = {
    to: (K) => (K < 0 ? 0 : 1 / Math.sqrt(K)),
    from: (c) => (c > 0 ? (Number.isFinite(c) ? 1 / (c * c) : 0) : -1),
  };
  // A quantity may also say which of its values closes the junction (closes), the value it has when its special condition
  // closes it (stopped, SI), and the range of its values (range): the rules of coherence of D.3 and the start of a table
  // from the value in use (item 5 of D.10) read them
  function valveQuantities(j) {
    // by opening: the opening (%), which a table drives straight; 0 closes the valve
    if (j.lossModel === 'opening') {
      return [{
        what: 'open', cat: 'percent', min: 0, noNegative: true, steady: (x) => x.open, closes: (v) => !(v > 0), stopped: 0, range: [0, 100],
        apply(jc, v) { jc.closed = !(v > 0); jc.open = Math.min(100, Math.max(0, v)); },
      }];
    }
    const field = j.lossModel === 'Cv' || j.lossModel === 'Kv' ? j.lossModel : 'K';
    const k = field === 'K';
    return [{
      what: field, cat: 'none', min: k ? undefined : 0, space: k ? K_SPACE : null,
      steady: (x) => x[field], closes: k ? (v) => v < 0 : (v) => !(v > 0), stopped: k ? -1 : 0,
      apply(jc, v) {
        const shut = k ? v < 0 : !(v > 0);
        jc.closed = shut;
        if (!shut) jc[field] = v;
      },
    }];
  }
  const valveTime = {
    results: 'valves', states: ['open', 'closed'], log: 'valve', quantities: valveQuantities,
    stateOf: (jc) => (jc.closed || shutByOpening(jc) ? 'closed' : 'open'),
    isClosed: (jc) => !!jc.closed || shutByOpening(jc),
    // the special condition that closes it
    special: (j) => (j.closed ? 'closed' : ''),
    // its opening can be read (a condition on the opening): a valve given by its opening
    opening: (j) => j.lossModel === 'opening',
  };
  // the temperature of the gas a boundary supplies, as the second column of its tables in the adiabatic model of the
  // compressible mode (item 3 of D.10): its own temperature, or that of the sources (ctx.T); a relative column is % of
  // that temperature, absolute. Its extrapolation is not limited: a temperature at or below absolute zero stops the run
  // with its value (the time simulation), where 0 K was solved and read as a network without a pressure reference
  // (review of ba4ac5e, TODO)
  const gasTemperature = {
    what: 'T', cat: 'temperature',
    steady: (j, si, ctx) => (j.gasT && Number.isFinite(j.gasT.value) ? si(j.gasT, 'temperature') : ctx && ctx.T),
    apply: (jc, v) => { jc.gasT = q(v, 'K'); },
  };

  // The fields of each loss model of a valve. A type lists the models it accepts (def.lossModels); changing the type of
  // a junction keeps, in the base and in each scenario, its name, its elevation, its losses at the pipes, a loss model
  // the new type accepts and the coefficients the new type has; the rest of the old type goes (keepsOnRetype).
  const LOSS_FIELDS = { K: ['K'], Cv: ['Cv'], Kv: ['Kv'], opening: ['CvMax', 'char', 'R', 'open'], CdA: ['CdA'] };
  const LOSS_FIELD_SET = new Set(Object.values(LOSS_FIELDS).flat());
  // The coefficients pass only between two valve types (both list lossModels): another type with a field of the same
  // name (the K of an orifice, unused while it is sharp-edged) gives nothing to a valve, nor takes from one.
  // path: the field (or a path inside it) of the old junction; value: its value there; def and defaults: the new type;
  // from: the definition of the old type
  // The manual shut of a valve and of a check valve is one field of the same meaning (their state of the moment, which the
  // check valve finds on its own, is no field); the supply temperature of a gas source is that of every source type.
  // Both pass with the type, in the base and in the overrides of the scenarios (item 61 of the review of ba4ac5e).
  const GAS_SOURCES = new Set(['pressure', 'reservoir', 'flow', 'branch']);
  function keepsOnRetype(def, defaults, path, value, from) {
    const f = path.split('.')[0];
    if (f === 'name' || f === 'elevation') return true;
    if (f === 'closed') return path === f && 'closed' in defaults && !!from && typeof from.defaults === 'function' && 'closed' in from.defaults();
    if (f === 'gasT') return GAS_SOURCES.has(def.type) && !!from && GAS_SOURCES.has(from.type);
    if (f === 'pipeK') return 'pipeK' in defaults;
    if (f === 'lossModel') return path === f && (def.lossModels || []).includes(value);
    return LOSS_FIELD_SET.has(f) && f in defaults && !!def.lossModels && !!(from && from.lossModels);
  }

  PumpIt.junctionTypes.shared = {
    LOSS_FIELDS, keepsOnRetype, valveTime, gasTemperature, K_SPACE, CHARS, cvAtOpening, openingOfCv, openingCv, shutByOpening, checkCharacteristic,
    valveLoss, checkValveLoss, checkReopens, belowRange, equivalentCv, flowCv, restCv, inlineValveResult, dischargeResults, pipeEndK,
    gasValveK, valveK: gasValveK, gasEquivalentCv, gasExitTie, gasDischargeResults, gasNode, gasMachAt, gasBasisP, inflowOf,
  };
})(typeof window !== 'undefined' ? window : globalThis);
