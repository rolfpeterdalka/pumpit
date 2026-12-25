// Control valve: PRV (downstream pressure), PSV (upstream pressure), FCV (flow) or PDCV (pressure drop).
// It is a stateful device: controlling, fully open or closed, reviewed after each hydraulic convergence
// (specification section 7). A special condition (open/closed) fixes the state. An optional characteristic (the Cv
// at full opening, linear or of equal percentage) gives its opening in the results (§7.2 of the time simulation).
(function (root) {
  const PumpIt = root.PumpIt;
  const { t } = PumpIt.i18n;
  const q = PumpIt.model.q;
  const JS = PumpIt.junctionTypes.shared;
  const { KGF, fmtSI, dynOf } = PumpIt.solver.util;

  const device = {
    initial: (lk) => (lk.j.special === 'closed' ? 'closed' : lk.j.special === 'open' ? 'open' : 'control'),
    // (fully open beside a part whose pressures are not known: solver.js; a special condition or a valve that always
    // controls keeps its state)
    trial: (lk) => ((lk.j.special && lk.j.special !== 'none') || lk.j.alwaysControl ? null : 'open'),
    // (a flow control valve closes only by its failure action, a state it is never reviewed out of: the last one tried;
    // fully open, as its trial, it passes what the network lets through below its setting)
    states: (lk) => ((lk.j.special && lk.j.special !== 'none') || lk.j.alwaysControl || lk.ctype === 'PDCV' ? [] : lk.ctype === 'FCV' ? ['control', 'open'].concat(lk.j.failAction === 'closed' ? ['closed'] : []) : ['control', 'open', 'closed']),
    // a state carried from the step before (time simulation): a special condition still fixes the state. A flow control
    // valve closed by a failure starts again from control, so that it controls once the network lets it, and closes
    // again where it still cannot (item 10 of the review of a952425): its closed state has no review of its own
    resume: (lk, s) => (lk.j.special && lk.j.special !== 'none' ? device.initial(lk) : lk.ctype === 'FCV' && s === 'closed' ? 'control' : s),

    configure(lk, s) {
      if (s === 'closed') lk.mode = 'closed';
      else if (s === 'open') { lk.mode = 'loss'; lk.phi = lk.phiOpen; }
      else lk.mode = lk.controlMode;
    },

    review(lk, sol, st, next, env) {
      const j = lk.j;
      if (j.special && j.special !== 'none') return; // a special condition fixes the state
      const { rho } = env;
      const m = sol.m[lk.idx];
      const Pa = sol.P[lk.a], Pb = sol.P[lk.b];
      const s = st[lk.jid];
      const dPreq = Pa - Pb;
      const dPopen = lk.phiOpen(m);
      const basisDown = Pb - dynOf(lk.ctype === 'PRV' ? lk.dynPipe : null, rho, sol.m[lk.dynPipe?.link?.idx ?? -1] ?? m);
      const basisUp = Pa - dynOf(lk.ctype === 'PSV' ? lk.dynPipe : null, rho, sol.m[lk.dynPipe?.link?.idx ?? -1] ?? m);
      // a reverse flow beyond the rounding: a velocity of 1e-9 m/s in the inlet pipe
      const reverse = m < -1e-9 * rho * lk.Ain;
      if (s === 'control') {
        if (j.alwaysControl) return;
        if (lk.ctype === 'FCV') { if (dPreq < dPopen) next[lk.jid] = j.failAction === 'closed' ? 'closed' : 'open'; }
        else if (lk.ctype === 'PRV' || lk.ctype === 'PSV') {
          // closed by a reverse flow beyond the rounding, as fully open: a reducing valve that held a dead end at its
          // setting closed at a flow of −10⁻¹⁷ kg/s, and the dead end was left isolated, as the ids of the model were
          // numbered (own review of 5c9c0b5)
          if (reverse) next[lk.jid] = 'closed';
          else if (dPreq < dPopen) next[lk.jid] = 'open';
        }
      } else if (s === 'open') {
        // fully open, a pressure reducing or sustaining valve closes against a reverse flow, as it does controlling
        // (I-61; item 11 of the review of a952425)
        if ((lk.ctype === 'PRV' || lk.ctype === 'PSV') && reverse) { next[lk.jid] = 'closed'; return; }
        if (lk.ctype === 'PRV' && basisDown > lk.value) next[lk.jid] = 'control';
        if (lk.ctype === 'PSV' && basisUp < lk.value) next[lk.jid] = 'control';
        if (lk.ctype === 'FCV' && m > lk.value) next[lk.jid] = 'control';
      } else if (s === 'closed') {
        if (lk.ctype === 'PRV' && Pa > Pb && Pb < lk.value) next[lk.jid] = 'control';
        if (lk.ctype === 'PSV' && Pa > lk.value && Pa > Pb) next[lk.jid] = 'control';
      }
    },
  };

  PumpIt.junctionTypes.register({
    type: 'control', order: 80, group: 'valves',
    pipes: [2, 2], directional: true,

    defaults: () => ({
      ctype: 'PRV', setP: q(2, 'kgf/cm²(g)'), setQ: q(20, 'm³/h'), setDP: q(0.5, 'kgf/cm²'),
      basis: 'static', alwaysControl: true, kOpen: 0, failAction: 'open', special: 'none',
      char: 'none', CvMax: 100, R: 50,
    }),

    validate(j, miss, { fin, pos, gasP }) {
      if ((j.ctype === 'PRV' || j.ctype === 'PSV') && !fin(j.setP)) miss.push(t('junctions.control.check.setP'));
      if (j.ctype === 'PRV' || j.ctype === 'PSV') gasP(j.setP, 'junctions.control.check.setP');
      if (j.ctype === 'FCV' && !pos(j.setQ)) miss.push(t('junctions.control.check.setQ'));
      if (j.ctype === 'PDCV' && !fin(j.setDP)) miss.push(t('junctions.control.check.setDP'));
      if (!(j.kOpen >= 0)) miss.push(t('junctions.control.check.kOpen'));
      if (j.char && j.char !== 'none') JS.checkCharacteristic(j, miss, false);
    },

    buildElement(j, lk, net) {
      const { si, Pin, Pout } = net;
      lk.phiOpen = net.kElem(j.kOpen, j.kOpen);
      lk.ctype = j.ctype;
      if (j.ctype === 'PRV') { lk.controlMode = 'pDown'; lk.value = si(j.setP, 'pressure'); lk.dynPipe = j.basis === 'static' ? Pout : null; }
      else if (j.ctype === 'PSV') { lk.controlMode = 'pUp'; lk.value = si(j.setP, 'pressure'); lk.dynPipe = j.basis === 'static' ? Pin : null; }
      else if (j.ctype === 'FCV') { lk.controlMode = 'fixedFlow'; lk.value = si(j.setQ, 'flow'); }
      else { lk.controlMode = 'dP'; lk.value = si(j.setDP, 'dp'); }
      lk.phi = lk.phiOpen;
      lk.Ain = net.Pin.A * net.Pin.N;
      // the laminar correction of its K at the flow m, the factor K_effective/K (1 without one), on the pipe the loss is
      // referred to: the inlet pipe, the outlet one for a reverse flow (as kElem; the inlet pipe of 200 mm read a reverse
      // flow from a pipe of 50 mm, and the opening was 41.8 % for 17.9 %; item 67 of the review of ba4ac5e)
      const Aout = Pout.A * Pout.N;
      if (net.kTerm && net.rho > 0) lk.lamAt = (m) => {
        const P = m < 0 ? Pout : Pin, V = m / (net.rho * (m < 0 ? Aout : lk.Ain)), base = net.rho * V * Math.abs(V) / 2;
        return base ? net.kTerm(1, P, V) / base : 1;
      };
      lk.device = device;
    },

    elementResults(j, jr, rc) {
      const vr = JS.inlineValveResult(j, jr, rc);
      // the loss of the fully open valve at the flow, against the drop it holds
      stateAndWarnings(j, vr, rc, () => [rc.el.phiOpen(rc.m), rc.dP], vr.Cv * Math.sqrt(rc.el.lamAt ? rc.el.lamAt(rc.m) : 1), 1e-9 * rc.env.rho * rc.el.Ain);
      rc.valves[j.id] = vr;
    },

    // time simulation: the set point follows a table; once it applies, the valve controls (the special condition no
    // longer applies). Its state is that of the device: controlling, fully open or closed
    time: {
      results: 'valves', states: ['control', 'open', 'closed'], log: 'control',
      quantities(j) {
        const set = (field, cat, unit, min) => ({
          what: 'set', cat, min, noNegative: min === 0, steady: (x, si) => si(x[field], cat),
          apply: (jc, v) => { jc.special = 'none'; jc[field] = q(v, unit); },
        });
        if (j.ctype === 'FCV') return [set('setQ', 'flow', 'kg/s', 0)];
        if (j.ctype === 'PDCV') return [set('setDP', 'dp', 'Pa')];
        return [set('setP', 'pressure', 'Pa(a)')];
      },
      stateOf: (jc, sol) => (sol && sol.states ? sol.states[jc.id] : undefined),
      opening: (j) => !!(j.char && j.char !== 'none'),
      // closed by its special condition: no set point starts closed, so a table does not fit it (rule 6 of D.3)
      special: (j) => (j.special === 'closed' ? 'closed' : ''),
    },

    // water hammer (docs/water-hammer.md, decision W-12): frozen, the default, keeps the loss of its steady state, as a
    // valve of a fixed opening; ideal controls at every step with the states above, and only then takes a table of its set
    // point. An ideal valve may have a largest speed of its opening (surgeRate, % of the full opening per second; decision
    // W-49), which needs its characteristic: its opening then follows the one its control asks for no faster than that
    surge: {
      quantities: (j) => (j.surgeControl === 'ideal' ? PumpIt.junctionTypes.get('control').time.quantities(j) : []),
      frozen: (j) => j.surgeControl !== 'ideal',
      // its opening joins the results whenever it controls with its characteristic (phase G3, case T19)
      tracks: (j) => j.surgeControl === 'ideal' && JS.CHARS.includes(j.char) && j.CvMax > 0,
      rate: (j) => (j.surgeControl === 'ideal' && Number.isFinite(j.surgeRate) && j.surgeRate > 0 && JS.CHARS.includes(j.char) ? j.surgeRate / 100 : 0),
      openingOf: (j, Cv) => JS.openingOfCv(j.char, j.CvMax, j.R, Cv),
      below: (j, Cv) => JS.belowRange(j.char, j.CvMax, j.R, Cv),
      warnBelow: (j, Cv, ctx) => ({ ctype: j.ctype, id: j.id, cv: PumpIt.solver.util.fmtSI(Cv), min: PumpIt.solver.util.fmtSI(j.CvMax / j.R), t: ctx.t }),
      cvAt: (j, x) => JS.cvAtOpening(j.char, j.CvMax, j.R, x),
      validate(j, miss) {
        if (j.surgeControl !== 'ideal' || j.surgeRate === null || j.surgeRate === undefined) return;
        if (!(Number.isFinite(j.surgeRate) && j.surgeRate > 0)) miss.push('valve.rate');
        else if (!JS.CHARS.includes(j.char)) miss.push('valve.char');
      },
    },

    // compressible mode: the same states and rules, with the gas relations. Open, the valve is a K element of kOpen;
    // controlling, its flow is an unknown with a row of its own: the pressure on the basis of the set point (static or
    // stagnation, converted through the Mach number of the pipe at that end), the mass flow (a volume is read at the
    // inlet conditions) or the pressure drop.
    gas: {
      element(j, lk, net) {
        const { si, cx } = net;
        lk.ctype = j.ctype;
        lk.pk = net.internal;
        net.kElement(j.kOpen, j.kOpen);
        lk.open = { mode: lk.mode, con: lk.con, conScale: lk.conScale };
        const basis = j.basis === 'static' ? 'static' : 'stagnation';
        if (j.ctype === 'PRV' || j.ctype === 'PSV') {
          const v = si(j.setP, 'pressure'), down = j.ctype === 'PRV';
          lk.value = v;
          lk.basisOf = (sol, side) => basisP(cx, side === 'b' ? gnode(lk, sol, lk.b) : gnode(lk, sol, lk.a), basis, machAt(sol, side === 'b' ? net.Pout : net.Pin, side === 'b' ? lk.b : lk.a));
          lk.ctrl = {
            mode: down ? 'pDown' : 'pUp', conScale: 'P',
            con: (m, na, nb, sol) => basisP(cx, down ? nb : na, basis, machAt(sol, down ? net.Pout : net.Pin, down ? lk.b : lk.a)) - v,
          };
        } else if (j.ctype === 'FCV') {
          const f = net.flowExt(j.setQ, 1, j) || { m: 0 };
          if (f.m !== undefined) { lk.ctrl = { mode: 'fixedFlow', value: f.m }; lk.setMass = () => f.m; }
          else {
            lk.setMass = (na) => f.Q * PumpIt.gas.flow.rhoOf(cx, na.P, PumpIt.gas.flow.tempOf(cx, na));
            lk.ctrl = { mode: 'fixedFlow', value: f.Q * net.env.rhoN, conScale: 'M', con: (m, na) => m - lk.setMass(na) };
            lk.localVolume = true; // its value is a scale only, not the mass of the set flow
          }
          lk.value = lk.ctrl.value;
        } else {
          // the drop of stagnation pressure in both models, as the results give it: the static nodes of the isothermal
          // one held the static drop, 8.3 Pa of loss for a setting of 50 Pa from 200 to 100 mm (item 18 of the review of
          // f1e1e59; G-50)
          const v = si(j.setDP, 'dp');
          lk.ctrl = { mode: 'dP', conScale: 'P', dP: v, con: (m, na, nb) => net.P0a(na, m) - net.P0b(nb, m) - v };
        }
        lk.controlMode = lk.ctrl.mode;
        lk.device = gasDevice;
      },
      results(j, jr, rc) {
        const vr = { type: j.type, m: rc.m, Q: jr.Q, QN: jr.QN, dP: rc.dP, Pin: jr.Pin, P0in: rc.P0in, K: jr.K, choked: jr.choked };
        // the K and the area of the pipe the flow comes from (the outlet one in reverse flow, as the K is referred)
        vr.Cv = JS.gasEquivalentCv(jr.K, rc.el.d ? rc.el.d.A[rc.m < 0 ? 1 : 0] : NaN);
        // the drop the fully open valve needs for the flow, against the drop it holds (between its nodes, as its row)
        // the Cv of its characteristic: the K found takes the laminar correction, which a valve applies to the K of its Cv
        // (the viscosity at the temperature of the gas that comes in, as the relation of the valve takes it, G-74)
        const el = rc.el, iu = rc.m < 0 ? 1 : 0, Fw = PumpIt.gas.flow, up = gnode(el, rc.res, iu ? el.b : el.a);
        const Re = el.d ? Math.abs(rc.m) / (el.d.A[iu] * el.d.N) * el.d.D[iu] / Fw.muAt(rc.cx, up.T0) : NaN;
        const fac = el.d && Number.isFinite(Re) ? Fw.kFactor(el.d.lam[iu], Re) : 1;
        stateAndWarnings(j, vr, rc, () => {
          const na = gnode(rc.el, rc.res, rc.el.a), nb = gnode(rc.el, rc.res, rc.el.b);
          // (a PDCV holds a drop of stagnation pressure, G-50: both drops on that basis)
          return [openDrop(rc.cx, rc.el, na, nb, rc.m, true), rc.dP];
        }, vr.Cv * Math.sqrt(fac), mRoundGas(rc));
        rc.valves[j.id] = vr;
      },
    },
  });

  // state shown for the valve and the warnings of a valve that adds pressure or does not control. openLoss() gives the
  // drop the fully open valve needs for the flow and the drop the valve holds
  // cvNom: the Cv of its characteristic at the flow, the Cv found without the laminar correction of the K values (the
  // opening of the Cv found, with the correction in it, was 21.9 % where the valve needs 53 %, and an event on the opening
  // cut the flow; item 12 of the review of f1e1e59)
  // mRound: the rounding of its flow, a velocity of 1e-9 m/s in the inlet pipe (as the reviews of the states)
  function stateAndWarnings(j, vr, rc, openLoss, cvNom = vr.Cv, mRound = 0) {
    const s = rc.st[j.id];
    vr.state = t('junctions.states.' + (s === 'control' ? 'controlling' : s === 'open' ? 'fullyOpen' : 'closed'));
    vr.ctype = j.ctype;
    // the opening, from the characteristic: closed 0 %, fully open 100 %, controlling the inverse of its Cv
    // (a valve that passes a flow without a drop has no finite Cv: it is wide open, not shut; one without flow nor drop
    // has no opening to read. A PDCV set to 0 Pa read 0 %, and a condition on its opening fired; item 13 of the review
    // of ba4ac5e)
    if (j.char && j.char !== 'none' && j.CvMax > 0) {
      const cv = Number.isFinite(cvNom) ? cvNom : vr.Cv;
      const flows = Number.isFinite(rc.m) && rc.m !== 0;
      // a Cv below the least of an equal percentage characteristic (Cvmax/R, at the smallest opening) has no opening: the
      // ideal valve holds its set point, but the real one would be shut, and 0 % fired an event on the opening of a valve
      // that passes its flow (item 37 of the review of ba4ac5e)
      const below = s === 'control' && JS.belowRange(j.char, j.CvMax, j.R, cv);
      vr.open = s === 'closed' ? 0 : s === 'open' ? 100 : below ? NaN : Number.isFinite(cv) || cv === Infinity ? 100 * JS.openingOfCv(j.char, j.CvMax, j.R, cv) : flows ? 100 : NaN;
      if (below) rc.warn('warning', t('junctions.control.warn.belowRange', { ctype: j.ctype, id: j.id, cv: fmtSI(cv), min: fmtSI(j.CvMax / j.R) }), 'j:' + j.id);
    }
    // it gives the liquid energy when the drop along the flow is negative, Q·ΔP < 0; without flow it gives none (review
    // of b26d626, item 23: the sign of ΔP alone called a reverse flow that dissipates a pump, and missed the one that pumps),
    // nor at a flow within the rounding: a reducing valve that held a dead end at its setting, at −1.3·10⁻²⁶ kg/s, warned
    // that it added the 1.53 kgf/cm² it took off (own review of 5c9c0b5)
    if (s === 'control' && rc.m * rc.dP < 0 && !(Math.abs(rc.m) <= mRound)) {
      vr.state = t('junctions.states.addingPressure');
      rc.warn('critical', t('junctions.control.warn.addingPressure', { id: j.id, dp: fmtSI(Math.abs(rc.dP) / KGF) }), 'j:' + j.id);
    }
    // a PDCV is ideal: it holds its drop at any flow and never fails (I-61). A flow above what the fully open valve passes
    // at that drop warns (decision 3b of the review of a952425): the fully open valve would need more than the drop.
    // Both in the direction of the flow, either way through the valve (a PDCV drawn the other way, set to −1 kPa, lost the
    // warning; review of ba4ac5e, TODO); a valve that adds pressure has its own warning, not this one
    if (s === 'control' && j.ctype === 'PDCV' && rc.m !== 0 && Number.isFinite(rc.m) && openLoss) {
      const sg = rc.m > 0 ? 1 : -1, [o, h] = openLoss(), open = sg * o, held = sg * h;
      if (held >= 0 && open > held + 1e-9 * Math.max(Math.abs(held), 1)) {
        const text = Number.isFinite(open) ? t('junctions.control.warn.beyondOpen', { id: j.id, open: fmtSI(open / KGF), dp: fmtSI(held / KGF) })
          : t('junctions.control.warn.beyondChoke', { id: j.id, dp: fmtSI(held / KGF) });
        rc.warn('warning', text, 'j:' + j.id);
      }
    }
    if (s !== 'control' && j.special === 'none') rc.warn('warning', t('junctions.control.warn.notControlling', { ctype: j.ctype, id: j.id, state: vr.state }), 'j:' + j.id);
  }

  // ---------- compressible mode helpers
  const gnode = (lk, sol, ix) => JS.gasNode(lk.pk, sol, ix);
  // the rounding of the flow of a valve in its results, as its review reads it: a velocity of 1e-9 m/s in the inlet pipe, at
  // the density of its inlet node
  const mRoundGas = (rc) => {
    const el = rc.el, A = el.d ? el.d.A[0] * el.d.N : NaN, na = gnode(el, rc.res, el.a), Fw = PumpIt.gas.flow;
    return 1e-9 * Fw.rhoOf(rc.cx, na.P, Fw.tempOf(rc.cx, na)) * A;
  };
  const machAt = JS.gasMachAt, basisP = JS.gasBasisP;
  // pressure drop the fully open valve needs for the mass flow m (Infinity when it cannot pass it)
  // (stag: the drop of stagnation pressure, from the inlet node at the Mach number of the flow in its pipe)
  function openDrop(cx, lk, na, nb, m, stag = false) {
    // (any mode of the open valve: a K of 0 or below 1 between two sections has its flow as an unknown, and gave no drop,
    // so an FCV whose open valve gives back pressure failed; item 13 of the review of f1e1e59)
    // (with stag, a reverse flow too: the drop from b to a, with the area and the K of that side, given with the sign of
    // the flow, as the drop a valve holds; a PDCV drawn the other way lost its warning, review of ba4ac5e, TODO)
    if (!lk.d || !(stag ? m !== 0 && Number.isFinite(m) : m > 0)) return 0;
    const Fw = PumpIt.gas.flow;
    const dir = m > 0 ? 1 : -1, i = dir > 0 ? 0 : 1, up = dir > 0 ? na : nb, dn = dir > 0 ? nb : na;
    const G = Math.abs(m) / (lk.d.A[i] * lk.d.N), s = Fw.ductOut(cx, lk.d, dir, up, G);
    if (!s.ok) return dir * Infinity;
    if (!stag) return up.P - Fw.outEq(cx, s, dn.pk);
    const P0u = up.pk === 'stagnation' ? up.P : Fw.p0Of(cx, up.P, Fw.machOf(cx, G, up.P, Fw.tempOf(cx, up)));
    return dir * (P0u - Fw.outEq(cx, s, 'stagnation'));
  }
  const gasDevice = {
    initial: device.initial,
    resume: device.resume,
    states: device.states,
    // fully open beside a part cut off, as for a liquid (searchStates in src/core/gas/solver.js)
    trial: device.trial,
    // the states a controlling valve may take, in this order, when the network has no solution with it controlling: a
    // PRV fully open first (its supply below the setting; the review closes it against a reverse flow), a PSV closed
    // first (its supply below the setting), the other one when the review sends the first back to control (a valve too
    // small for its flow), an FCV its failure action. None for a PDCV, which never fails (I-61), a special condition
    // or, unless `forced`, "always control"
    fail(lk, s, forced) {
      const j = lk.j;
      if (s !== 'control' || (j.special && j.special !== 'none') || (j.alwaysControl && !forced)) return null;
      if (lk.ctype === 'FCV') return [j.failAction === 'closed' ? 'closed' : 'open'];
      return lk.ctype === 'PRV' ? ['open', 'closed'] : lk.ctype === 'PSV' ? ['closed', 'open'] : null;
    },
    configure(lk, s) {
      const o = s === 'open' ? lk.open : s === 'control' ? lk.ctrl : null;
      if (!o) { lk.mode = 'closed'; return; }
      lk.mode = o.mode; lk.con = o.con; lk.conScale = o.conScale;
      if (o.mode === 'fixedFlow') lk.value = o.value;
      // the drop the first pressures give the valve: that of a PDCV that controls, none open (its value stays the setting)
      lk.dPset = o.dP || 0;
    },
    review(lk, sol, st, next, env) {
      const j = lk.j;
      if (j.special && j.special !== 'none') return;
      const cx = env.cx;
      const m = sol.m[lk.idx];
      const na = gnode(lk, sol, lk.a), nb = gnode(lk, sol, lk.b);
      const s = st[lk.jid];
      const dPreq = na.P - nb.P, dPopen = openDrop(cx, lk, na, nb, m);
      // a reverse flow beyond the rounding: a velocity of 1e-9 m/s in the inlet pipe, at the density of its node
      const Fw = PumpIt.gas.flow, A = lk.d ? lk.d.A[0] * lk.d.N : NaN;
      const reverse = m < 0 && !(m >= -1e-9 * Fw.rhoOf(cx, na.P, Fw.tempOf(cx, na)) * A);
      if (s === 'control') {
        if (j.alwaysControl) return;
        if (lk.ctype === 'FCV') { if (dPreq < dPopen) next[lk.jid] = j.failAction === 'closed' ? 'closed' : 'open'; }
        else if (lk.ctype === 'PRV' || lk.ctype === 'PSV') {
          // closed by a reverse flow beyond the rounding, as fully open: a reducing valve that held a dead end at its
          // setting closed at a flow of −10⁻¹⁷ kg/s, and the dead end was left isolated, as the ids of the model were
          // numbered (own review of 5c9c0b5)
          if (reverse) next[lk.jid] = 'closed';
          else if (dPreq < dPopen) next[lk.jid] = 'open';
        }
      } else if (s === 'open') {
        if ((lk.ctype === 'PRV' || lk.ctype === 'PSV') && reverse) { next[lk.jid] = 'closed'; return; }
        if (lk.ctype === 'PRV' && lk.basisOf(sol, 'b') > lk.value) next[lk.jid] = 'control';
        if (lk.ctype === 'PSV' && lk.basisOf(sol, 'a') < lk.value) next[lk.jid] = 'control';
        if (lk.ctype === 'FCV' && m > lk.setMass(na)) next[lk.jid] = 'control';
      } else if (s === 'closed') {
        if (lk.ctype === 'PRV' && na.P > nb.P && lk.basisOf(sol, 'b') < lk.value) next[lk.jid] = 'control';
        if (lk.ctype === 'PSV' && na.P > lk.value && na.P > nb.P) next[lk.jid] = 'control';
      }
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
