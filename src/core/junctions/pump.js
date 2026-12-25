// Pump: head curve H(Q) scaled by speed (affinity laws) and number of identical pumps in parallel.
// Modes: curve; fixed flow (sizing, no curve needed); flow, discharge-pressure or suction-pressure control
// (the speed that meets the set point is reported). States: on, off with flow through, off and closed. On its curve, a
// pump may hold a check valve (noReverse, §7.4 of the time simulation): it closes when the flow would go back, and opens
// again when the head of the pump at no flow overcomes the pressure against it.
(function (root) {
  const PumpIt = root.PumpIt;
  const { t } = PumpIt.i18n;
  const U = PumpIt.units, H = PumpIt.hyd;
  const q = PumpIt.model.q;
  const { KGF, fmtSI } = PumpIt.solver.util;

  const STATES = ['on', 'offClosed', 'offOpen'];
  const MODES = ['curve', 'ratio', 'fixedFlow', 'controlFlow', 'controlDischarge', 'controlSuction'];

  function buildElement(j, lk, net) {
    const { rho, g, si, errors, warnings, Pin, Pout } = net;
    // (a control finds its own speed: an empty manual one stands at 100 % for the scale of the pressures)
    const s = j.mode === 'curve' || j.speed > 0 ? j.speed / 100 : 1, N = j.nPumps || 1;
    lk.s = s; lk.N = N;
    // fixed flow (sizing): the pump adds whatever is needed; curves are not used
    const needsCurve = j.mode !== 'fixedFlow' && j.state === 'on';
    if (needsCurve) {
      const c = j.curve;
      const xs = c.x.map((v) => U.toSI(v, c.xUnit, 'volFlow'));
      const ys = c.y.map((v) => U.toSI(v, c.yUnit, 'head'));
      try { lk.curve = H.makeCurve(xs, ys, c.fit); } catch (e) { errors.push(t('junctions.pump.error.curve', { id: j.id, message: e.message })); return; }
      const cv = lk.curve;
      lk.Hof = (Q, sp = s) => sp * sp * H.evalCurve(cv, Q / (N * sp));
      // poor curve fit: rises over part of the range, or never crosses zero head
      const h0 = H.evalCurve(cv, 0);
      let rises = false, crosses = false;
      for (let i = 1; i <= 40; i++) {
        const x1 = (cv.xmax * (i - 1)) / 40, x2 = (cv.xmax * i) / 40;
        if (H.evalCurve(cv, x2) - H.evalCurve(cv, x1) > 1e-6 * Math.abs(h0)) rises = true;
      }
      for (let i = 1; i <= 100 && !crosses; i++) if (H.evalCurve(cv, cv.xmax * i / 10) <= 0) crosses = true;
      if (rises) warnings.push({ level: 'caution', text: t('junctions.pump.warn.curveRises', { id: j.id }), obj: 'j:' + j.id });
      if (!crosses) warnings.push({ level: 'caution', text: t('junctions.pump.warn.noZeroHead', { id: j.id }), obj: 'j:' + j.id });
    }
    // the efficiency, optional: a curve that cannot be fitted leaves the efficiency and the shaft power unknown, with a
    // warning, and the hydraulics as they are (as the NPSH required)
    if (needsCurve && j.eff && j.eff.x.length) {
      const c = j.eff;
      try { lk.effCurve = H.makeCurve(c.x.map((v) => U.toSI(v, c.xUnit, 'volFlow')), c.y.map((v) => v / 100), c.fit); } catch (e) {
        lk.effFailed = true;
        warnings.push({ level: 'warning', text: t('junctions.pump.warn.effFit', { id: j.id, message: e.message }), obj: 'j:' + j.id });
      }
    }
    // the NPSH required, optional: a curve that cannot be fitted leaves it unknown, with a warning, and the hydraulics as
    // they are. npshrTol: the rounding a fit through the points may leave below zero (10⁻⁹ of the highest point)
    if (needsCurve && j.npshr && j.npshr.x.length) {
      const c = j.npshr;
      const ys = c.y.map((v) => U.toSI(v, c.yUnit, 'head'));
      try {
        lk.npshrCurve = H.makeCurve(c.x.map((v) => U.toSI(v, c.xUnit, 'volFlow')), ys, c.fit);
        lk.npshrTol = 1e-9 * Math.max(0, ...ys.filter(Number.isFinite).map(Math.abs));
      } catch (e) {
        lk.npshrFailed = true;
        warnings.push({ level: 'warning', text: t('junctions.pump.warn.npshrFit', { id: j.id, message: e.message }), obj: 'j:' + j.id });
      }
    }
    lk.phi = (m) => -rho * g * lk.Hof(m / rho);
    if (j.state === 'offClosed') { lk.mode = 'closed'; lk.fixedClosed = true; }
    else if (j.state === 'offOpen') { lk.phi = () => 0; lk.mode = 'loss'; lk.offOpen = true; }
    else if (j.mode === 'fixedFlow') { lk.mode = 'fixedFlow'; lk.value = si(j.fixedFlow, 'flow'); }
    else if (j.mode === 'controlFlow') { lk.mode = 'fixedFlow'; lk.value = si(j.setQ, 'flow'); lk.controlled = true; }
    else if (j.mode === 'controlDischarge') { lk.mode = 'pDown'; lk.value = si(j.setP, 'pressure'); lk.dynPipe = Pout; lk.controlled = true; }
    else if (j.mode === 'controlSuction') { lk.mode = 'pUp'; lk.value = si(j.setP, 'pressure'); lk.dynPipe = Pin; lk.controlled = true; }
    if (j.noReverse && j.state === 'on' && j.mode === 'curve' && lk.Hof) lk.device = checkDevice(lk);
  }

  // the check valve of a pump on its curve: 'run' as built, or 'shut' (closed); it closes at a reverse flow and opens
  // again when the pressure the pump gives at no flow reaches what holds it closed (§7.4). The small margins keep it from
  // chattering on a flow or a difference that is zero but for rounding
  function checkDevice(lk) {
    const phi = lk.phi, mode = lk.mode;
    return {
      anyway: true,
      initial: () => 'run',
      trial: () => 'run',
      states: () => ['run', 'shut'],
      configure(l, s) { if (s === 'shut') l.mode = 'closed'; else { l.mode = mode; l.phi = phi; } },
      review(l, sol, st, next, env) {
        if (st[l.jid] === 'run') { if (sol.m[l.idx] < -1e-9 * l.mref) next[l.jid] = 'shut'; }
        else if (sol.P[l.a] - sol.P[l.b] + env.rho * env.g * l.Hof(0) > 1e-3) next[l.jid] = 'run';
      },
    };
  }

  // The speed s of a control whose curve gives the head Hs at the flow Qn of one pump: s²·H1(Qn/s) = Hs, within 1 to
  // 300 %. status 'high' (not even at 300 %: no speed), 'low' (no root down to 1 %: 1 %) or 'ok'. The equation may have
  // more than one root: at a low speed Qn/s lies far beyond the curve, where its extrapolation can rise again (a quadratic
  // fit opening upwards), and a bisection over the whole range stopped there (1 % at the pump's own operating point:
  // review of e6b8f15, item 19). The root is looked for first within the speeds where Qn/s lies on the given curve, from
  // the highest speed down, then over the whole range, and its residual is checked.
  function speedFor(curve, Qn, Hs) {
    const LO = 0.01, HI = 3;
    // no flow or no head to meet (a side without a reference of pressure): no speed to infer. The search failed and gave
    // its lower limit, 1 %, which an event on the speed read as a measurement (item 82 of the review of ba4ac5e)
    if (!Number.isFinite(Qn) || !Number.isFinite(Hs)) return { s: NaN, status: 'unknown' };
    const f = (sp) => sp * sp * H.evalCurve(curve, Qn / sp) - Hs;
    const root = (a, b) => {
      if (!(b > a)) return NaN;
      const n = 200;
      let x1 = b;
      if (!(f(b) >= 0)) return NaN;
      for (let k = 1; k <= n; k++) {
        const x0 = b - (b - a) * k / n;
        if (f(x0) <= 0) {
          let lo = x0, hi = x1;
          for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) hi = mid; else lo = mid; }
          const sp = (lo + hi) / 2;
          return Math.abs(f(sp)) <= 1e-6 * Math.max(Math.abs(Hs), 1e-3) ? sp : NaN;
        }
        x1 = x0;
      }
      return NaN;
    };
    let sp = Qn > 0 && curve.xmax > 0 ? root(Math.max(LO, Qn / curve.xmax), Math.min(HI, curve.xmin > 0 ? Qn / curve.xmin : HI)) : NaN;
    if (!Number.isFinite(sp)) sp = root(LO, HI);
    if (Number.isFinite(sp)) return { s: sp, status: 'ok' };
    // no root: too high only once the domain of the data was searched too (review of b26d626, item 20: the residual at
    // 300 %, read far below the points, stopped the search of a speed of 100 % on a point of the data)
    return f(HI) < 0 ? { s: NaN, status: 'high' } : { s: LO, status: 'low' };
  }

  function pumpResult(env, el, j, jr, warn, st) {
    const { rho, g, pv } = env;
    const m = jr.m, Q = m / rho;
    const dP = jr.P0out - jr.P0in;
    const dH = dP / (rho * g);
    const r = { m, Q, dP, dH, speed: j.speed, state: j.state, mode: j.mode, NPSHA: (jr.P0in - pv) / (rho * g) };
    // Hrotor: the head its impeller gives, which a condition on the head of the pump reads: none stopped, the head of the
    // curve without flow at its speed held by its own check valve. The difference between its ports, which the line holds
    // against a closed check valve or a stopped pump, started a table of its speed (item 34 of the review of f1e1e59)
    // A stopped pump gives no power: zero, so the lowest power of a run that stops it is zero, not the power it had while
    // it ran (review of ba4ac5e, TODO)
    if (j.state !== 'on') { r.speed = 0; r.NPSHA = NaN; r.Hrotor = 0; r.Pideal = 0; r.Pshaft = 0; return r; }
    // a pump held by its check valve: running, against it, without flow
    if (el.device) r.checkClosed = st && st[j.id] === 'shut';
    r.Hrotor = r.checkClosed && el.Hof ? el.Hof(0) : dH;
    // a machine at a fixed flow of zero is stopped (T-14): its rotor gives nothing, whatever the line holds between its
    // ports (20.4 m of back pressure started its table; item 11 of the review of ba4ac5e)
    if (j.mode === 'fixedFlow' && !(j.fixedFlow && j.fixedFlow.value > 0)) r.Hrotor = 0;
    if (j.mode === 'fixedFlow') {
      // sizing: reports the required head; without a curve there is no speed, efficiency or NPSHR. At a flow of zero it is
      // stopped (T-14), at no speed: a start on a low speed never came (item 49 of the review of ba4ac5e)
      r.speed = j.fixedFlow && j.fixedFlow.value > 0 ? NaN : 0; r.eta = NaN; r.etaAssumed = true;
      r.Pideal = Q * dP; r.Pshaft = NaN;
      if (dP < 0) warn('warning', t('junctions.pump.warn.fixedNegative', { id: j.id, dp: fmtSI(dP / KGF) }), 'j:' + j.id);
      if (jr.reversed) warn('critical', t('junctions.pump.warn.fixedReverse', { id: j.id }), 'j:' + j.id);
      return r;
    }
    let s = el.s;
    if (el.controlled && el.curve) {
      // speed that delivers the required head: s²·H1(Q/(N·s)) = ΔH
      const target = dH;
      const c = speedFor(el.curve, Q / el.N, target);
      s = c.s; r.control = c.status;
      if (c.status === 'high') warn('warning', t('junctions.pump.warn.speedTooHigh', { id: j.id }), 'j:' + j.id);
      if (c.status === 'low') warn('warning', t('junctions.pump.warn.speedTooLow', { id: j.id }), 'j:' + j.id);
      if (c.status === 'unknown') warn('warning', t('junctions.pump.warn.speedUnknown', { id: j.id }), 'j:' + j.id);
      r.speed = s * 100;
    }
    const Qs = Number.isFinite(s) ? Q / (el.N * s) : NaN; // equivalent flow per pump on the 100% curve
    // the efficiency of the curve at the operating point (none without the speed its control looks for); without a
    // curve, 100 % (etaAssumed: the shaft power is the power given to the liquid)
    r.eta = el.effFailed ? NaN : !el.effCurve ? 1 : Number.isFinite(Qs) ? H.evalCurve(el.effCurve, Qs) : NaN;
    bestEfficiency(r, el, s, Q);
    r.Pideal = Q * dP;
    // a fitted curve may leave 0 to 100 % between valid points: no shaft power then. etaInvalid: the efficiency is not
    // usable where the pump gives power (or not known, without the speed of its control), with a warning
    const valid = r.eta > 0 && r.eta <= 1 + 1e-12;
    r.Pshaft = valid ? r.Pideal / r.eta : NaN;
    r.etaInvalid = !!el.effCurve && (!Number.isFinite(r.eta) || (!valid && r.Pideal > 0));
    if (el.effCurve && !Number.isFinite(Qs)) warn('warning', t('junctions.pump.warn.effNoSpeed', { id: j.id }), 'j:' + j.id);
    else if (r.etaInvalid) warn('warning', t('junctions.pump.warn.effRange', { id: j.id, eta: (r.eta * 100).toFixed(2) }), 'j:' + j.id);
    // the NPSH required at the operating point, by the affinity laws (s² times the curve at the flow of one pump at full
    // speed). A fit below zero between valid points gives no NPSH required: never taken as zero, which would show a
    // margin that does not exist (npshrInvalid, with a warning); the NPSH available and the hydraulics stay
    if (el.npshrFailed) r.npshrInvalid = true;
    if (el.npshrCurve && Number.isFinite(Qs)) {
      const v = s * s * H.evalCurve(el.npshrCurve, Qs);
      if (v >= -s * s * el.npshrTol) r.NPSHR = Math.max(0, v);
      else {
        r.NPSHR = NaN; r.npshrInvalid = true; r.NPSHRfit = v;
        warn('warning', t('junctions.pump.warn.npshrRange', { id: j.id, required: v.toFixed(2), flow: (Q * 3600).toFixed(2) }), 'j:' + j.id);
      }
    }
    if (jr.reversed) warn('critical', t('junctions.pump.warn.reverse', { id: j.id }), 'j:' + j.id);
    if (el.curve && Number.isFinite(Qs) && Qs > el.curve.xmax * 1.0001) warn('warning', t('junctions.pump.warn.beyondCurve', { id: j.id }), 'j:' + j.id);
    if (Number.isFinite(r.NPSHR) && r.NPSHA < r.NPSHR) warn('warning', t('junctions.pump.warn.npsh', { id: j.id, available: r.NPSHA.toFixed(2), required: r.NPSHR.toFixed(2) }), 'j:' + j.id);
    if (!el.effCurve && !el.effFailed) r.etaAssumed = true;
    return r;
  }

  // the points of an NPSH required curve: flows and heads of zero or more, in pairs
  const npshrPointsOk = (c) => Array.isArray(c.y) && c.y.length === c.x.length
    && c.x.every((x) => Number.isFinite(x) && x >= 0) && c.y.every((y) => Number.isFinite(y) && y >= 0);

  // the points of an efficiency curve, in %: above 0 and up to 100, or 0 at zero flow
  const effPointsOk = (c) => c.y.every((y, i) => Number.isFinite(y) && y <= 100 && (y > 0 || (y === 0 && c.x[i] === 0)));

  // best efficiency point (an output, docs/result-outputs.md): the flow at the peak of the efficiency curve, taken to the
  // speed s and to the N machines of the operating point by the affinity laws, and the flow Q as a percentage of it. No
  // efficiency curve, or a curve without a peak between its points: no result.
  function bestEfficiency(r, el, s, Q) {
    if (!el.effCurve || !(s > 0)) return;
    const best = H.curveMax(el.effCurve);
    if (!Number.isFinite(best.x)) return;
    r.QBEP = best.x * el.N * s;
    r.bepPct = r.QBEP > 0 ? 100 * Q / r.QBEP : NaN;
  }

  PumpIt.junctionTypes.register({
    type: 'pump', order: 60, group: 'equipment',
    pipes: [2, 2], directional: true,
    reverseFlowCaution: false, // reverse flow in a pump has its own critical warning

    defaults: () => ({
      mode: 'fixedFlow', speed: 100, nPumps: 1, state: 'on', // a new pump sizes: the head needed for its flow
      curve: { x: [0, 20, 40, 60], y: [42, 40.5, 36, 28.5], xUnit: 'm³/h', yUnit: 'm', fit: '2' },
      eff: { x: [], y: [], xUnit: 'm³/h', fit: '2' },
      npshr: { x: [], y: [], xUnit: 'm³/h', yUnit: 'm', fit: '2' },
      fixedFlow: q(30, 'm³/h'), setQ: q(30, 'm³/h'), setP: q(3, 'kgf/cm²(g)'),
      ratio: 2, etaGas: 75, // compressible mode: pressure ratio and polytropic efficiency (%) of a compressor
    }),

    validate(j, miss, { fin, pos, curveOk, repeatedX, gas, gasP }) {
      // a state or a mode the form does not offer (a file edited by hand: "off") is named here: the calculation took
      // such a pump as running and stopped with "lk.Hof is not a function" (TODO of the own review of e5b265d)
      if (!STATES.includes(j.state)) { miss.push(t('junctions.pump.check.state', { value: String(j.state) })); return; }
      if (!MODES.includes(j.mode)) { miss.push(t('junctions.pump.check.mode', { value: String(j.mode) })); return; }
      if (j.state !== 'on') return;
      const need = (k) => miss.push(t('junctions.pump.check.' + k));
      // a flow given twice in one of its curves, named with its unit
      const twice = (c, k) => {
        const x = c && Array.isArray(c.x) ? repeatedX(c) : null;
        if (x !== null) miss.push(t('junctions.pump.check.' + k, { x: String(x), unit: U.label(c.xUnit) }));
        return x !== null;
      };
      // a fixed pressure ratio is a compressor of the compressible mode
      if (j.mode === 'ratio') { if (!gas) need('ratioGasOnly'); else if (!(j.ratio > 0)) need('ratio'); }
      if (gas && j.etaGas !== undefined && !(j.etaGas > 0 && j.etaGas <= 100)) need('etaGas');
      // the points of the efficiency curve (read by a compressor in every mode, by a pump of a liquid on its curve)
      if ((gas || j.mode !== 'fixedFlow') && j.eff && Array.isArray(j.eff.y) && j.eff.y.length && !effPointsOk(j.eff)) need('effRange');
      if ((gas || j.mode !== 'fixedFlow') && j.eff && Array.isArray(j.eff.y) && j.eff.y.length) twice(j.eff, 'effTwice');
      if (['curve', 'controlFlow', 'controlDischarge', 'controlSuction'].includes(j.mode) && !curveOk(j.curve) && !twice(j.curve, 'curveTwice')) need('curve');
      if (j.mode === 'fixedFlow' && !(fin(j.fixedFlow) && j.fixedFlow.value >= 0)) need('fixedFlow');
      if (j.mode === 'controlFlow' && !pos(j.setQ)) need('setQ');
      if ((j.mode === 'controlDischarge' || j.mode === 'controlSuction') && !fin(j.setP)) need('setP');
      if (j.mode === 'controlDischarge' || j.mode === 'controlSuction') gasP(j.setP, 'junctions.pump.check.setP');
      // the manual speed where it is used, on the curve: a control finds its own, and the form shows the field on the curve
      // only (a speed cleared before the flow control was chosen blocked the pump; review of ba4ac5e, TODO)
      if (j.mode === 'curve' && !(j.speed > 0)) need('speed');
      // (a compressor at a fixed flow reads its efficiency curve at the flow of one of its machines, so it needs their number)
      if ((j.mode !== 'fixedFlow' || gas) && !(Number.isInteger(j.nPumps) && j.nPumps >= 1)) need('nPumps');
      // the points of the NPSH required (optional, read by a pump of a liquid on its curve): as many flows as heads, each
      // a number of zero or more
      if (!gas && j.mode !== 'fixedFlow' && j.npshr && Array.isArray(j.npshr.x) && j.npshr.x.length && !npshrPointsOk(j.npshr)) need('npshrPoints');
      if (!gas && j.mode !== 'fixedFlow' && j.npshr && Array.isArray(j.npshr.x) && j.npshr.x.length) twice(j.npshr, 'npshrTwice');
    },

    buildElement,

    elementResults(j, jr, rc) { rc.pumps[j.id] = pumpResult(rc.env, rc.el, j, jr, rc.warn, rc.st); },

    // time simulation: what a table drives depends on the mode. On the curve, the speed (%), where 0 or less stops the
    // pump (stopMode: 'closed' blocks the flow, the default, or 'open' lets it through); in fixed flow, the flow; under
    // control, the set point; a compressor of the compressible mode at a fixed ratio, its pressure ratio (§11), where 0 or
    // less stops it as the speed does. Once its table applies, the pump runs (the special condition no longer applies).
    // A stopped pump starts its table from 0 (a speed, a ratio or a flow; stopped: the value in use); the special conditions
    // that fit each quantity (specials, rule 9 of D.3): a speed or a ratio, stopped with free passage; a flow, stopped
    // without flow; a set pressure, none.
    time: {
      results: 'pumps', states: ['on', 'off'], log: 'pump',
      quantities(j) {
        const on = (jc) => { jc.state = 'on'; };
        const stop = (jc) => { jc.state = jc.stopMode === 'open' ? 'offOpen' : 'offClosed'; };
        const zero = (v) => !(v > 0);
        if (j.mode === 'curve') {
          return [{
            what: 'speed', cat: 'percent', min: 0, steady: (x) => x.speed, closes: zero, stopped: 0, specials: ['stopOpen'],
            apply(jc, v) { if (v > 0) { on(jc); jc.speed = v; } else stop(jc); },
          }];
        }
        if (j.mode === 'ratio') return [{ what: 'ratio', cat: 'none', min: 0, steady: (x) => x.ratio, closes: zero, stopped: 0, specials: ['stopOpen'], apply(jc, v) { if (v > 0) { on(jc); jc.ratio = v; } else stop(jc); } }];
        if (j.mode === 'fixedFlow') return [{ what: 'Q', cat: 'flow', min: 0, noNegative: true, steady: (x, si) => si(x.fixedFlow, 'flow'), closes: zero, stopped: 0, specials: ['stopClosed'], apply: (jc, v) => { on(jc); jc.fixedFlow = q(v, 'kg/s'); } }];
        if (j.mode === 'controlFlow') return [{ what: 'set', cat: 'flow', min: 0, noNegative: true, steady: (x, si) => si(x.setQ, 'flow'), closes: zero, stopped: 0, specials: ['stopClosed'], apply: (jc, v) => { on(jc); jc.setQ = q(v, 'kg/s'); } }];
        if (j.mode === 'controlDischarge' || j.mode === 'controlSuction') return [{ what: 'set', cat: 'pressure', steady: (x, si) => si(x.setP, 'pressure'), specials: [], apply: (jc, v) => { on(jc); jc.setP = q(v, 'Pa(a)'); } }];
        return [];
      },
      // the special condition that stops it: without flow, or with free passage
      special: (j) => (j.state === 'offClosed' ? 'stopClosed' : j.state === 'offOpen' ? 'stopOpen' : ''),
      // running: on, and in fixed flow with a flow (a fixed flow of 0 counts as stopped)
      isOn: (jc) => jc.state === 'on' && !(jc.mode === 'fixedFlow' && !(jc.fixedFlow && jc.fixedFlow.value > 0)),
      stateOf(jc) { return this.isOn(jc) ? 'on' : 'off'; },
      // its check valve, when it has one: 'open' or 'closed'
      checkOf: (jc, sol) => (sol && sol.states && sol.states[jc.id] ? (sol.states[jc.id] === 'shut' ? 'closed' : 'open') : undefined),
    },

    // water hammer (src/core/surge/pumps.js, docs/water-hammer.md): a pump on its curve and running takes a table of its
    // speed (without inertia) or its trip (the torque of its motor gone, its speed falling by its inertia); one on its curve,
    // stopped and closed, its start (the torque of its motor from its table, its speed rising by its inertia; W-50), and
    // with the four-quadrant data a table of its speed from 0 % too (a start with a known speed; phase G3)
    surge: {
      quantities: (j) => (j.mode !== 'curve' ? [] : j.state === 'on' ? [
        { what: 'speed', cat: 'percent', min: 0, noNegative: true, steady: (x) => x.speed, apply: (jc, v) => { jc.speed = v; } },
        { what: 'trip', cat: 'none', noTable: true },
      ] : j.state === 'offClosed' ? (j.fourQuad && j.fourQuad.use ? [
        { what: 'speed', cat: 'percent', min: 0, noNegative: true, steady: () => 0, closes: (v) => !(v > 0), stopped: 0, apply: (jc, v) => { jc.speed = v; } },
      ] : []).concat([{ what: 'start', cat: 'none', noTable: true }]) : []),
      boundary: (j, ctx) => PumpIt.surge.pumps.boundary(j, ctx),
      validate: (j, miss, v) => PumpIt.surge.pumps.validate(j, miss, v),
    },

    // compressible mode: the pump is a compressor or a blower (§10.5)
    gas: { element: gasElement, results: gasResults },
  });

  // ---------- compressible mode (§10.5; decision G-27)
  // A compressor is a link between its suction and discharge nodes whose flow is an unknown with a row of its own:
  //   ratio             P0 out = r·P0 in
  //   curve             the head of the curve read as the isentropic head of the gas against the volume flow at the
  //                     suction, H = s²·H1(Q/(N·s)), so that P0 out = P0 in·(1 + g·H·(k−1)/(k·Z·R·T0 in))^(k/(k−1));
  //                     for a small head this is ΔP = ρ·g·H, the pump of a liquid
  //   fixedFlow, controlFlow             the flow: a mass flow, or a volume at the suction conditions
  //   controlDischarge, controlSuction   the static pressure at the discharge or at the suction
  // In the adiabatic model the gas leaves hotter: T0 out = T0 in·r^((k−1)/(k·η)), η the polytropic efficiency (the
  // efficiency curve when given, otherwise etaGas). The isothermal model keeps the gas at its temperature after the
  // machine (as if an aftercooler brought it back); the discharge temperature is still reported.
  const JS = () => PumpIt.junctionTypes.shared;
  function gasElement(j, lk, net) {
    if (j.state === 'offClosed') { lk.mode = 'closed'; lk.fixedClosed = true; return; }
    // stopped with a free passage: a K element of no loss, as a valve of K 0, which keeps the stagnation pressure between
    // pipes of two sizes (a tie of the static pressures of the isothermal model gave the gas 83 Pa, and 35 % more flow
    // stopped than running at a ratio of 1; item 47 of the review of ba4ac5e)
    if (j.state === 'offOpen') { net.kElement(0, 0); return; }
    const { cx, si, g, Pin, Pout } = net;
    // sizing (a fixed flow) and a fixed ratio have no speed of their own: the efficiency is read at the rated speed, not at
    // the speed last typed for the curve mode, which the inspector no longer shows (review of b26d626, item 28)
    const S = JS(), k = cx.k, s = j.mode === 'fixedFlow' || j.mode === 'ratio' ? 1 : j.mode === 'curve' || j.speed > 0 ? j.speed / 100 : 1, N = j.nPumps || 1;
    lk.pk = net.internal; lk.s = s; lk.N = N;
    // stagnation pressure of the suction or discharge node, seen through the pipe at that end
    const p0 = (nd, P, ix, sol) => S.gasBasisP(cx, nd, 'stagnation', S.gasMachAt(sol, P, ix));
    // the stagnation temperature at the suction: in the isothermal model that of the end of the suction pipe, T·fac(M),
    // as the pipe gives it (decision G-45; the static temperature of the line before kept the ratio of a level curve at
    // its value of low speed: 1.86665 against 1.7953 at Mach 0.6, review of b26d626, item 29)
    const T0of = (nd, sol) => (cx.iso ? cx.T * PumpIt.gas.flow.fac(cx, sol ? S.gasMachAt(sol, Pin, lk.a) : 0) : nd.T0);
    lk.headRatio = (H, T0) => Math.pow(Math.max(1e-6, 1 + g * H * (k - 1) / (k * cx.ZR * T0)), k / (k - 1));
    if (j.mode !== 'fixedFlow' && j.mode !== 'ratio' && j.curve && j.curve.x.length) {
      const c = j.curve;
      try { lk.curve = H.makeCurve(c.x.map((v) => U.toSI(v, c.xUnit, 'volFlow')), c.y.map((v) => U.toSI(v, c.yUnit, 'head')), c.fit); } catch (e) { net.errors.push(t('junctions.pump.error.curve', { id: j.id, message: e.message })); return; }
    }
    // an efficiency curve that cannot be fitted: the polytropic efficiency of the field (75 % without one), with a warning
    if (j.eff && j.eff.x.length) {
      const c = j.eff;
      try { lk.effCurve = H.makeCurve(c.x.map((v) => U.toSI(v, c.xUnit, 'volFlow')), c.y.map((v) => v / 100), c.fit); } catch (e) {
        net.warnings.push({ level: 'warning', text: t('junctions.pump.warn.effFitGas', { id: j.id, message: e.message, eta: String(j.etaGas > 0 ? j.etaGas : 75) }), obj: 'j:' + j.id });
      }
    }
    // polytropic efficiency at a volume flow Q of the suction and the speed sp (the typed one, or the one of a control),
    // as the curve gives it; etaUse is the value the temperature takes, within 1 to 100 % (etaGas without a value)
    const etaGas = (j.etaGas > 0 ? j.etaGas : 75) / 100;
    lk.etaAt = (Q, sp = s) => (lk.effCurve ? (sp > 0 ? H.evalCurve(lk.effCurve, Q / (N * sp)) : NaN) : etaGas);
    lk.etaUse = (e) => (Number.isFinite(e) ? (e > 0.01 ? Math.min(e, 1) : 0.01) : etaGas);
    // the isentropic head of a pressure ratio r from the stagnation temperature T0 at the suction
    lk.headOf = (r, T0) => cx.ZR * T0 * k / (k - 1) * (Math.pow(Math.max(r, 1e-9), (k - 1) / k) - 1) / g;
    // a control: the speed whose curve gives the head H at the suction flow Q, s²·H1(Q/(N·s)) = H. status 'high' (not
    // even at 300 %: no speed), 'low' (below 1 %: 1 %) or 'ok'
    lk.controlSpeed = (Q, Hs) => speedFor(lk.curve, Q / N, Hs);
    // the speed the machine runs at for a suction flow Q and a pressure ratio r: that of its control, or the typed one
    lk.speedAt = (Q, r, T0) => (lk.controlled && lk.curve ? lk.controlSpeed(Q, lk.headOf(r, T0)).s : s);
    const suction = (m, na, sol) => { const P0 = p0(na, Pin, lk.a, sol), T0 = T0of(na, sol); return { P0, T0, Q: m * cx.ZR * T0 / P0 }; };
    lk.suction = suction; lk.p0 = p0; lk.T0of = T0of;
    const flowRow = (qt) => {
      const f = net.flowExt(qt, 1, j) || { m: 0 };
      if (f.m !== undefined) { lk.mode = 'fixedFlow'; lk.value = f.m; return; }
      lk.mode = 'fixedFlow'; lk.value = f.Q * net.env.rhoN; lk.conScale = 'M'; lk.localVolume = true; // value: a scale only
      // the volume flow at the suction, at its stagnation state as on the curve (suction): the results and the converter
      // of the field read the same density (review of e6b8f15, item 21)
      lk.con = (m, na, nb, sol) => { const su = suction(m, na, sol); return m - f.Q * su.P0 / (cx.ZR * su.T0); };
    };
    if (j.mode === 'ratio') {
      lk.mode = 'ratio'; lk.joins = true; lk.conScale = 'P'; lk.initRatio = j.ratio;
      lk.con = (m, na, nb, sol) => p0(nb, Pout, lk.b, sol) - j.ratio * p0(na, Pin, lk.a, sol);
    } else if (j.mode === 'curve') {
      if (!lk.curve) return;
      lk.mode = 'ratio'; lk.joins = true; lk.conScale = 'P';
      lk.initRatio = lk.headRatio(s * s * H.evalCurve(lk.curve, 0.6 * lk.curve.xmax), cx.T); // for the first pressures
      // Below zero flow, or below the first point of the curve when that is lower, where the curve has no data, a flow back
      // keeps the head of the curve where its data end, s²·H1(x0) with x0 = min(0, first point) (G-73). The parabola carried
      // below zero flow fell below −c_p·T0/g, the ratio to its floor: a flow back of 5 kg/s with the discharge near vacuum
      // where 1.36 kg/s flows forward, and the adiabatic model stopped as a singular system (own reviews of e5b265d
      // and 5c9c0b5, TODO). The loss of its term in Q² that the water hammer adds there (W-67) left the gas without a
      // solution where the sink stands far above the supply: its first iteration choked the suction pipe forward
      const xLo = Math.min(0, lk.curve.xmin), Qlo = xLo * N * s, Hlo = s * s * H.evalCurve(lk.curve, xLo);
      lk.headAt = (Q) => (Q < Qlo ? Hlo : s * s * H.evalCurve(lk.curve, Q / (N * s)));
      lk.con = (m, na, nb, sol) => {
        const su = suction(m, na, sol);
        return p0(nb, Pout, lk.b, sol) - su.P0 * lk.headRatio(lk.headAt(su.Q), su.T0);
      };
    } else if (j.mode === 'fixedFlow') flowRow(j.fixedFlow);
    else if (j.mode === 'controlFlow') { flowRow(j.setQ); lk.controlled = true; }
    else if (j.mode === 'controlDischarge' || j.mode === 'controlSuction') {
      const v = si(j.setP, 'pressure'), down = j.mode === 'controlDischarge';
      lk.mode = down ? 'pDown' : 'pUp'; lk.value = v; lk.conScale = 'P'; lk.controlled = true;
      lk.con = (m, na, nb, sol) => S.gasBasisP(cx, down ? nb : na, 'static', S.gasMachAt(sol, down ? Pout : Pin, down ? lk.b : lk.a)) - v;
    }
    // the stagnation temperature the gas leaves with, for the temperature loop of the adiabatic model
    lk.T0ratio = (res, l) => {
      const m = res.m[l.idx];
      if (cx.iso || !(m > 0)) return 1;
      const na = S.gasNode(lk.pk, res, l.a), nb = S.gasNode(lk.pk, res, l.b);
      const r = p0(nb, Pout, l.b, res) / p0(na, Pin, l.a, res);
      if (!(r > 1)) return 1;
      const su = suction(m, na, res);
      return Math.pow(r, (k - 1) / (k * lk.etaUse(lk.etaAt(su.Q, lk.speedAt(su.Q, r, su.T0)))));
    };
  }
  const Fw = () => PumpIt.gas.flow;

  // results of a compressor: flow, pressure ratio, rise, isentropic head, discharge temperature and power to the gas
  function gasResults(j, jr, rc) {
    const { cx } = rc, el = rc.el, k = cx.k, m = rc.m;
    const r = { type: 'pump', m, Q: jr.Q, QN: jr.QN, state: j.state, mode: j.mode, speed: j.speed, stateTxt: t('junctions.pump.form.' + j.state) };
    r.dP = rc.P0out - rc.P0in;
    r.ratio = rc.P0out / rc.P0in;
    // (a compressor switched off gives no head and no power, as one at a fixed flow of zero)
    if (j.state !== 'on') { r.speed = 0; r.dHs = 0; r.Pgas = 0; rc.pumps[j.id] = r; return; }
    if (!el.etaAt) { r.speed = 0; rc.pumps[j.id] = r; return; }
    // a machine at a fixed flow of zero is stopped (T-14), as one switched off: no speed and no head of its own, whatever
    // the ratio of its ports (the speed was not known, and a start on a low speed never came; the back pressure read
    // 1643 m of isentropic head; item 49 of the review of ba4ac5e)
    if (j.mode === 'fixedFlow' && !(j.fixedFlow && j.fixedFlow.value > 0)) { r.speed = 0; r.dHs = 0; rc.pumps[j.id] = r; return; }
    const S = JS();
    const na = S.gasNode(el.pk, rc.res, el.a);
    const su = el.suction(m, na, rc.res);
    r.Q = su.Q; r.T0in = su.T0;
    // the volume flow of the junction and its density are those of the suction at rest, as the fixed flow and the curve
    // read them (the static state at the inlet gave 1.516 m³/s for 1.5 kg/s, which converted back gave 1.7034 kg/s:
    // review of e6b8f15, item 21)
    jr.rho = su.P0 / (cx.ZR * su.T0); jr.Q = m / jr.rho;
    r.dHs = el.headOf(r.ratio, su.T0); // isentropic head
    // the speed: of the control, the one whose curve gives the head the network asks for; the efficiency is read at it
    let sp = el.s;
    if (el.controlled && el.curve) {
      const c = el.controlSpeed(su.Q, r.dHs);
      sp = c.s;
      if (c.status === 'high') rc.warn('warning', t('junctions.pump.warn.speedTooHigh', { id: j.id }), 'j:' + j.id);
      if (c.status === 'low') rc.warn('warning', t('junctions.pump.warn.speedTooLow', { id: j.id }), 'j:' + j.id);
      if (c.status === 'unknown') rc.warn('warning', t('junctions.pump.warn.speedUnknown', { id: j.id }), 'j:' + j.id);
      r.speed = sp * 100;
    } else if (j.mode === 'fixedFlow' || j.mode === 'ratio') r.speed = NaN;
    r.eta = el.etaAt(su.Q, sp);
    // an efficiency outside 0 to 100 % (a fitted curve), or none (no speed): no power to the gas; the discharge
    // temperature takes the efficiency the network used
    const valid = r.eta > 0 && r.eta <= 1 + 1e-12;
    r.etaInvalid = !Number.isFinite(r.eta) || (!valid && m > 0);
    // A flow back through it is not heated (the network takes a ratio of temperatures of 1 then, T0ratio): its discharge
    // temperature is that of the gas that comes in, and it gives the gas no energy. The heating applied to a negative flow
    // read −2167.87 W, a credit no machine without a model of recovery gives (review of ba4ac5e, TODO)
    r.T0out = r.ratio > 1 && m > 0 ? su.T0 * Math.pow(r.ratio, (k - 1) / (k * el.etaUse(r.eta))) : su.T0;
    r.Pgas = valid ? Math.max(0, m) * cx.cp * (r.T0out - su.T0) : m > 0 ? NaN : 0;
    if (el.effCurve && !Number.isFinite(r.eta)) rc.warn('warning', t('junctions.pump.warn.effNoSpeed', { id: j.id }), 'j:' + j.id);
    else if (r.etaInvalid) rc.warn('warning', t('junctions.pump.warn.effRangeGas', { id: j.id, eta: (r.eta * 100).toFixed(2) }), 'j:' + j.id);
    bestEfficiency(r, el, sp, su.Q);
    if (jr.reversed) rc.warn('critical', t('junctions.pump.warn.reverse', { id: j.id }), 'j:' + j.id);
    if (el.curve && j.mode === 'curve' && su.Q / (el.N * el.s) > el.curve.xmax * 1.0001) rc.warn('warning', t('junctions.pump.warn.beyondCurve', { id: j.id }), 'j:' + j.id);
    // a ratio below 1 beyond the tolerance of the solution, shown with the digits that tell it from 1 (0.9999999999991 of a
    // ratio fixed at 1 read "1.000 is below 1"; review of ba4ac5e, TODO)
    const tolR = Math.max(1e-9, Number.isFinite(rc.tolRel) ? rc.tolRel : 1e-4);
    if (r.ratio < 1 - tolR && m > 0) rc.warn('warning', t('core.gas.compressorBelowOne', { id: j.id, r: r.ratio.toFixed(Math.max(3, Math.ceil(-Math.log10(1 - r.ratio)) + 1)) }), 'j:' + j.id);
    rc.pumps[j.id] = r;
  }
})(typeof window !== 'undefined' ? window : globalThis);
