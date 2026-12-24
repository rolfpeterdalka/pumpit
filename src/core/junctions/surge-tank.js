// Surge tank: an open tank on a node, which protects the network from a water hammer (§6.1 of the specification of the
// water hammer, docs/water-hammer.md). In the steady state it is a node without losses whose level is that of the
// pressure of the node, or it has a given level and is then a pressure reference. Its data for the transient (its
// shape, bottom and top, orifice, riser and check) are read by the water hammer only (src/core/surge/devices.js), and
// the type is offered while that module is in the page.
(function (root) {
  const PumpIt = root.PumpIt;
  const { t } = PumpIt.i18n;
  const q = PumpIt.model.q;
  const SD = () => PumpIt.surge && PumpIt.surge.devices;

  // the loss coefficients of the connection of a given level (Pa per (kg/s)²), into and out of the tank: its orifice and
  // the friction of its riser, as the water hammer takes them (connectionOf in src/core/surge/devices.js); none for data
  // the checklist of the water hammer would refuse
  function connection(j, net) {
    let c = null;
    try { c = SD() ? SD().connectionOf(j, net.si, net.rho) : null; } catch (e) { c = null; }
    const ok = (x) => (Number.isFinite(x) && x > 0 ? x : 0);
    const kf = c ? ok(c.kf) : 0;
    return { kIn: c ? ok(c.kIn) + kf : 0, kOut: c ? ok(c.kOut) + kf : 0 };
  }
  // the one-way check of a given level (its discharge link): 'open' or 'shut', shut when the liquid would go into the tank,
  // open again when the tank is above the pressure of the node. The small margins keep it from chattering on rounding
  const oneWayDevice = {
    anyway: true,
    initial: () => 'open',
    states: () => ['open', 'shut'],
    configure(lk, s) { if (s === 'shut') lk.mode = 'closed'; else { lk.mode = 'loss'; lk.phi = lk.phiOpen; } },
    review(lk, sol, st, next) {
      if (st[lk.jid] !== 'shut') { if (sol.m[lk.idx] > 1e-9 * lk.mref) next[lk.jid] = 'shut'; }
      else if (sol.P[lk.b] - sol.P[lk.a] > 1e-3) next[lk.jid] = 'open';
    },
  };

  PumpIt.junctionTypes.register({
    type: 'surgeTank', order: 120, group: 'protection',
    pipes: [1, 25], multi: true,
    offered: () => !!SD(),

    defaults: () => ({
      level: 'steady', liquidElev: q(10, 'm'),
      shape: 'constant', area: q(10, 'm²'), table: { h: [0, 10], V: [0, 100], hUnit: 'm', vUnit: 'm³' },
      bottom: q(null, 'm'), height: q(null, 'm'),
      orifice: false, CdAin: q(0.1, 'm²'), CdAout: q(0.1, 'm²'),
      riser: false, riserL: q(5, 'm'), riserD: q(0.5, 'm'), riserF: 0.015,
      oneWay: false, pipeK: {},
    }),

    validate(j, miss, { fin }) {
      if (j.level === 'given' && !fin(j.liquidElev)) miss.push(t('junctions.surgeTank.check.liquidElev'));
    },

    // a given level makes it a pressure reference at the elevation of the junction: the atmosphere and the liquid over it.
    // With its orifice, the friction of its riser or its one-way check, the tank is that pressure behind its connection: a
    // discharge from the node to the tank with the loss of the connection, which the check shuts while the liquid would go
    // in, as the water hammer takes it (own review of ba5b909, item 1)
    buildNode(j, net, z) {
      if (j.level !== 'given') return net.addNode({ z, jid: j.id });
      const Pt = net.env.patm + net.rho * net.g * (net.si(j.liquidElev, 'length') - z);
      const c = connection(j, net);
      if (!(c.kIn || c.kOut || j.oneWay)) return net.addNode({ kind: 'fixed', value: Pt, z, jid: j.id });
      const nd = net.addNode({ z, jid: j.id });
      const tank = net.addNode({ kind: 'fixed', value: Pt, z, jid: j.id, role: 'ext' });
      const mref = net.rho * 0.01; // 0.01 m³/s
      const lk = net.addLink({
        kind: 'ext', jid: j.id, a: nd.ix, b: tank.ix, G: 0, mode: 'loss', mref, m0: mref,
        phi: (m) => (m >= 0 ? c.kIn : c.kOut) * m * Math.abs(m),
      });
      if (j.oneWay) Object.assign(lk, { phiOpen: lk.phi, device: oneWayDevice });
      return nd;
    },

    // the level of the steady state: the one given, or the pressure of the node as a column of liquid over the atmosphere
    nodeResults(j, jr, rc) {
      const { rho, g, patm } = rc.env;
      jr.level = rc.nd.isolated ? NaN : j.level === 'given' ? PumpIt.units.toSI(j.liquidElev.value, j.liquidElev.unit, 'length') : jr.z + (rc.P0 - patm) / (rho * g);
    },

    // water hammer: its own boundary, no table
    surge: {
      quantities: () => [],
      boundary: (j, ctx) => SD().surgeTank(j, ctx),
      validate: (j, miss, v) => SD().validateSurgeTank(j, miss, v),
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
