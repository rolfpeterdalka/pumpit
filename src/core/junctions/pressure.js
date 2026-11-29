// Imposed pressure: stagnation pressure at the junction, or static pressure in its single pipe.
(function (root) {
  const PumpIt = root.PumpIt;
  const { t } = PumpIt.i18n;
  const q = PumpIt.model.q;

  PumpIt.junctionTypes.register({
    type: 'pressure', order: 20, group: 'boundary',
    pipes: [1, 25], multi: true, ref: true,

    defaults: () => ({ P: q(2, 'kgf/cm²(g)'), ptype: 'stagnation', pipeK: {} }),

    // a static pressure is that of the end of its single pipe: the K values of that end are left out, in both modes and
    // in the water hammer (pipeEndK of shared.js; decision 2a of the review of a952425)
    atPipeEnd: (j) => j.ptype === 'static',

    validate(j, miss, { fin, pipeCount, gasP }) {
      if (!fin(j.P)) miss.push(t('junctions.pressure.check.P'));
      gasP(j.P, 'junctions.pressure.check.P');
      if (j.ptype === 'static' && pipeCount !== 1) miss.push(t('junctions.pressure.check.staticOnePipe'));
    },

    buildNode(j, net, z) {
      const P = net.si(j.P, 'pressure');
      return net.addNode({ kind: j.ptype === 'static' ? 'fixedStatic' : 'fixed', value: P, z, jid: j.id });
    },
    // the static pressure of the junction is the one imposed, at the end of its pipe, whichever way the liquid flows
    // (the rule of the inlet gave the stagnation pressure of a source: review of f309c58, item 12)
    nodeResults(j, jr, rc) {
      if (j.ptype === 'static' && rc.nd && rc.nd.kind === 'fixedStatic') jr.Pin = jr.Pout = rc.nd.value;
    },

    // time simulation: the pressure follows a table; for a gas in the adiabatic model, its temperature a second column
    time: {
      quantities: (j, ctx = {}) => [{
        what: 'P', cat: 'pressure', steady: (x, si) => si(x.P, 'pressure'), apply: (jc, v) => { jc.P = q(v, 'Pa(a)'); },
        second: ctx.adiabatic ? PumpIt.junctionTypes.shared.gasTemperature : undefined,
      }],
    },

    // water hammer (docs/water-hammer.md): the pressure follows a table, or the end is an infinite pipe that lets the waves
    // out (surgeSpecial 'infinitePipe', §6.5), whose tables are ignored
    surge: {
      quantities: (j) => (j.surgeSpecial === 'infinitePipe' ? [] : PumpIt.junctionTypes.get('pressure').time.quantities(j, {})),
      boundary: (j, ctx) => (j.surgeSpecial === 'infinitePipe' ? PumpIt.surge.devices.infinitePipe(j, ctx) : null),
    },

    // compressible mode: a fixed pressure, static or stagnation as chosen (the pipe relations convert at its end)
    gas: {
      node: (j, net, z) => net.addNode({ kind: 'fixed', value: net.si(j.P, 'pressure'), pk: j.ptype === 'static' ? 'static' : 'stagnation', z, jid: j.id, T0: net.sourceT(j) }),
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
