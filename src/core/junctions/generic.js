// Generic component: a given K, or a pressure-drop × flow curve. The curve is a loss: from no flow to its last point the
// fitted curve never goes below zero (a gain would make the component a pump), and in the compressible mode, where the
// flow is found from the loss, it rises too. Beyond its last point the curve is extrapolated, and an operating point
// there where it breaks the same rule gives no result.
(function (root) {
  const PumpIt = root.PumpIt;
  const { t } = PumpIt.i18n;
  const U = PumpIt.units, H = PumpIt.hyd;

  // the loss curve in SI (volume flow → pressure drop), with tol: the rounding a fit through the points may leave below
  // zero or in its slope (10⁻⁹ of the largest point)
  function lossCurve(c) {
    const ys = c.y.map((v) => U.toSI(v, c.yUnit, 'dp'));
    const cv = H.makeCurve(c.x.map((v) => U.toSI(v, c.xUnit, 'volFlow')), ys, c.fit);
    cv.tol = 1e-9 * Math.max(0, ...ys.filter(Number.isFinite).map(Math.abs));
    return cv;
  }
  // a flow of the curve in its own unit, for a message
  const flowText = (c, Q) => String(+U.fromSI(Q, c.xUnit, 'volFlow').toPrecision(4));
  // what is wrong with a loss curve, or null: { key: 'fit' | 'gain' | 'falls', and the parameters of its message }
  function curveIssue(c, gas) {
    let cv;
    try { cv = lossCurve(c); } catch (e) { return { key: 'fit', message: e.message }; }
    const top = Math.max(cv.xmax, 0), unit = U.label(c.xUnit);
    const below = H.belowZero(cv, 0, top, cv.tol);
    // (a range that starts at a flow too small to tell from none starts at 0)
    if (below) return { key: 'gain', from: flowText(c, below.from > 1e-6 * top ? below.from : 0), to: flowText(c, below.to), unit };
    if (gas && !H.curveRises(cv, 0, top, cv.tol)) return { key: 'falls', to: flowText(c, top), unit };
    return null;
  }

  PumpIt.junctionTypes.register({
    type: 'generic', order: 110, group: 'losses',
    pipes: [2, 2],

    defaults: () => ({
      genModel: 'K', K: 1,
      curve: { x: [0, 10, 20, 30], y: [0, 0.05, 0.2, 0.45], xUnit: 'm³/h', yUnit: 'kgf/cm²', fit: '2' },
    }),

    validate(j, miss, { curveOk, repeatedX, gas }) {
      if (j.genModel === 'K' && !(j.K >= 0)) miss.push('K');
      if (j.genModel !== 'curve') return;
      if (!curveOk(j.curve, 2)) {
        const x = j.curve && Array.isArray(j.curve.x) ? repeatedX(j.curve) : null;
        miss.push(x !== null ? t('junctions.generic.check.curveTwice', { x: String(x), unit: U.label(j.curve.xUnit) }) : t('junctions.generic.check.curve'));
        return;
      }
      let issue = null;
      try { issue = curveIssue(j.curve, gas); } catch (e) { return; } // a unit the checklist reports
      if (issue) miss.push(t('junctions.generic.check.' + issue.key, issue));
    },

    buildElement(j, lk, net) {
      if (j.genModel === 'curve') {
        const rho = net.rho;
        const c = j.curve;
        const issue = curveIssue(c, false);
        if (issue) { net.errors.push(t('junctions.generic.error.' + issue.key, Object.assign({ id: j.id }, issue))); return; }
        const cv = lossCurve(c);
        lk.phi = (m) => Math.sign(m) * H.evalCurve(cv, Math.abs(m) / rho);
        lk.curve = cv;
      } else lk.phi = net.kElem(j.K, j.K);
    },

    // an operating point beyond the last point of the curve, where the extrapolated loss is a gain: no result
    elementResults(j, jr, rc) {
      const cv = rc.el.curve;
      if (!cv || jr.isolated) return;
      const Q = Math.abs(rc.m) / rc.env.rho;
      if (!(Q > cv.xmax * (1 + 1e-9))) return;
      const v = H.evalCurve(cv, Q);
      if (v < -cv.tol) rc.refuse(t('junctions.generic.error.beyond', { id: j.id, flow: flowText(j.curve, Q), unit: U.label(j.curve.xUnit), dp: (v / 1000).toFixed(3) }));
    },

    // compressible mode: a K element, or the curve read against the volume flow at the inlet conditions (the gas
    // density of the node the flow comes from)
    gas: {
      element(j, lk, net) {
        if (j.genModel !== 'curve') { net.kElement(j.K, j.K); return; }
        const c = j.curve;
        const issue = curveIssue(c, true);
        if (issue) { net.errors.push(t('junctions.generic.error.' + issue.key, Object.assign({ id: j.id }, issue))); return; }
        const cv = lossCurve(c);
        const cx = net.cx;
        lk.curve = cv;
        // its flow is an unknown of its own, with the loss of the curve at the volume flow from the node the gas comes
        // from as its row: P0a − P0b = sign(ṁ)·ΔP(|ṁ|/ρ_up). The flow found from the drop jumped across a flat stretch
        // of the curve (two points of the same loss), and a demand within it did not converge (review of b26d626, item 31).
        // The loss is one of stagnation pressure in both models: the static nodes of the isothermal one took it as the
        // static drop, so a curve from 200 to 100 mm gained 75 Pa (item 14 of the review of f1e1e59; G-50)
        const Fw = PumpIt.gas.flow;
        lk.mode = 'fixedFlow'; lk.joins = true; lk.localVolume = true; lk.conScale = 'P';
        lk.value = cv.xmax * net.env.rhoN / 2; // a scale and a first value only
        lk.con = (m, na, nb) => {
          const up = m >= 0 ? na : nb, rho = Fw.rhoOf(cx, up.P, Fw.tempOf(cx, up));
          return net.P0a(na, m) - net.P0b(nb, m) - (m >= 0 ? 1 : -1) * H.evalCurve(cv, Math.abs(m) / rho);
        };
      },
      // an operating point beyond the last point of the curve, where the extrapolated loss falls: the flow found from the
      // loss is not the only one, so no result
      results(j, jr, rc) {
        const cv = rc.el && rc.el.curve;
        if (!cv || jr.isolated) return;
        const Fw = PumpIt.gas.flow;
        const up = rc.nodeOf(rc.m >= 0 ? rc.el.a : rc.el.b), rho = Fw.rhoOf(rc.cx, up.P, Fw.tempOf(rc.cx, up));
        const Q = rho > 0 ? Math.abs(rc.m) / rho : NaN;
        if (Q > cv.xmax * (1 + 1e-9) && !H.curveRises(cv, cv.xmax, Q, cv.tol)) {
          rc.refuse(t('junctions.generic.error.beyondFalls', { id: j.id, flow: flowText(j.curve, Q), unit: U.label(j.curve.xUnit) }));
        }
      },
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
