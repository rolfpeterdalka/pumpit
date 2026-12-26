// Nozzle / sprinkler: discharges to an external pressure through an effective area (Cd·A or a K factor). A table of the
// time simulation may change that area or close the nozzle (closed).
(function (root) {
  const PumpIt = root.PumpIt;
  const { t } = PumpIt.i18n;
  const q = PumpIt.model.q;
  const JS = PumpIt.junctionTypes.shared;

  PumpIt.junctionTypes.register({
    type: 'spray', order: 40, group: 'boundary',
    pipes: [1, 4], multi: true, ref: true,

    defaults: () => ({ sprayModel: 'CdA', Cd: 0.62, dHole: q(10, 'mm'), nHoles: 1, Kf: q(80, 'L/min/bar½'), Pext: q(0, 'kgf/cm²(g)') }),

    validate(j, miss, { fin, pos, gasP }) {
      if (j.sprayModel === 'CdA') {
        // a discharge coefficient is above 0 and at most 1: 62 is a percentage typed as a coefficient, and it is not
        // converted, since only the one who typed it knows what was meant (review of a952425)
        if (!cdOk(j)) miss.push(t('junctions.spray.check.Cd'));
        if (!(pos(j.dHole) && j.nHoles >= 1)) miss.push(t('junctions.spray.check.holes'));
      }
      if (j.sprayModel === 'K' && !pos(j.Kf)) miss.push(t('junctions.spray.check.Kf'));
      if (!fin(j.Pext)) miss.push(t('junctions.spray.check.Pext'));
      gasP(j.Pext, 'junctions.spray.check.Pext');
    },

    buildNode(j, net, z) {
      const rho = net.rho;
      cdCheck(j, net);
      const nd = net.addNode({ z, jid: j.id });
      const ext = net.addNode({ kind: 'fixed', value: net.si(j.Pext, 'pressure'), z, jid: j.id, role: 'ext' });
      const CdA = effectiveArea(j, net.si);
      const lk = net.addLink({
        kind: 'ext', jid: j.id, a: nd.ix, b: ext.ix, G: 0, mode: 'loss', CdA,
        phi: (m) => m * Math.abs(m) / (2 * rho * CdA * CdA),
        mref: rho * CdA * 1,
        m0: rho * CdA * 10,
      });
      if (j.closed) { lk.mode = 'closed'; lk.fixedClosed = true; }
      return nd;
    },

    // an external pressure above the line takes liquid in through the holes: told, as for an exit valve (the water hammer
    // takes a nozzle as a discharge only, W-10; own review of 5c9c0b5, TODO)
    nodeResults: (j, jr, rc) => { JS.dischargeResults(j, jr, rc); inflow(j, jr, rc); },

    // time simulation: the effective area Cd·A follows a table (an area, or % of the steady one); 0 closes the nozzle. A
    // step takes the area as holes of Cd = 1, whatever the model of the nozzle
    time: {
      special: (j) => (j.closed ? 'closed' : ''),
      quantities: () => [{
        what: 'area', cat: 'area', min: 0, noNegative: true, closes: (v) => !(v > 0), stopped: 0,
        steady: (j, si) => effectiveArea(j, si),
        apply(jc, v) {
          jc.closed = !(v > 0);
          if (v > 0) Object.assign(jc, { sprayModel: 'CdA', Cd: 1, nHoles: 1, dHole: q(Math.sqrt(4 * v / Math.PI), 'm') });
        },
      }],
    },

    // water hammer (docs/water-hammer.md): no table, and no liquid taken in from outside (decision W-10)
    surge: { quantities: () => [], outflowOnly: true },

    // compressible mode: the same effective area, with isentropic flow that chokes below the critical pressure ratio
    gas: {
      node(j, net, z) {
        cdCheck(j, net);
        const nd = net.addNode({ z, jid: j.id });
        const ext = net.addNode({ kind: 'fixed', value: net.si(j.Pext, 'pressure'), pk: 'static', z, jid: j.id, role: 'ext' });
        // fed by a single open pipe, the area of that pipe: a node of static pressure (isothermal) feeds the nozzle with the
        // stagnation pressure of the end of the pipe (decision G-45). A closed pipe feeds nothing (it took the area away
        // from the one open: item 8 of the review of f1e1e59)
        // Pipes drawn one by one from the same junction, alike in every datum the flow sees, are one feed of their areas
        // together, as a pipe of that many in parallel is (two drawn apart lost 26 % of the flow of the two drawn as
        // one; item 48 of the review of ba4ac5e); pipes from different junctions, or not alike, feed nothing in common
        const con = PumpIt.model.pipesAt(net.eff, j.id).map((p) => net.pp.get(p.id)).filter((P) => P && !P.closed);
        const far = (P) => (P.p.up === j.id ? P.p.down : P.p.up);
        const sig = (P) => JSON.stringify([far(P), P.p.up === j.id, P.A, P.Dh, P.phiLam, P.L, P.fm, P.eD, P.fx, P.C, P.Ksum, P.zUp, P.zDown, PumpIt.junctionTypes.shared.pipeEndK(j, P.id)]);
        const alike = con.length > 0 && con.every((P) => sig(P) === sig(con[0]));
        const Afeed = alike ? con.reduce((a, P) => a + P.A * P.N, 0) : NaN;
        const lk = net.addLink({ kind: 'ext', jid: j.id, a: nd.ix, b: ext.ix, mode: 'loss', rel: 'nozzle', CdA: effectiveArea(j, net.si), Text: net.env.fluid.T, Afeed });
        // holes as large as the pipe or larger (within the rounding of the units: 2.8 cm is a hair below 28 mm), in either
        // model: no contraction, the end of the pipe is at the outside pressure, the gas that comes in from rest outside (as
        // an exit valve without a loss, G-47). Only the isothermal model took it, so an adiabatic nozzle choked an inflow
        // and took holes larger than the pipe at their own area (items 7 and 9 of the review of f1e1e59)
        if (lk.Afeed > 0 && lk.CdA >= lk.Afeed * (1 - 1e-9)) JS.gasExitTie(lk, net, lk.Afeed);
        if (j.closed) { lk.mode = 'closed'; lk.fixedClosed = true; }
        return nd;
      },
      results: (j, jr, rc) => { JS.gasDischargeResults(j, jr, rc); inflow(j, jr, rc); },
    },
  });

  function inflow(j, jr, rc) {
    if (JS.inflowOf(jr, rc)) rc.warn('warning', t('junctions.spray.warn.inflow', { id: j.id }), 'j:' + j.id);
  }

  // the discharge coefficient of the holes: above 0 and at most 1 (the model by K factor has none). The solver refuses
  // one outside, as the checklist does
  const cdOk = (j) => j.Cd > 0 && j.Cd <= 1;
  function cdCheck(j, net) {
    if (j.sprayModel !== 'K' && !cdOk(j)) net.errors.push(t('junctions.spray.error.Cd', { id: j.id, Cd: String(j.Cd) }));
  }

  // effective area Cd·A of the holes, or the area of a K factor read as water (ρ = 1000 kg/m³): Q = K·√ΔP
  function effectiveArea(j, si) {
    if (j.sprayModel === 'K') return Math.sqrt(1000 / 2) * si(j.Kf, 'kfactor');
    const d = si(j.dHole, 'length');
    return j.Cd * j.nHoles * Math.PI * d * d / 4;
  }
})(typeof window !== 'undefined' ? window : globalThis);
