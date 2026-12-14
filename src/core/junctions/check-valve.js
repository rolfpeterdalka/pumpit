// Check valve: an in-line valve that lets the flow through in its reference direction only (§7.4 of the specification of
// the time simulation). Open, its loss is a K, a Cv or a Kv; it closes when the velocity in the forward direction falls
// below its closing velocity (0 by default) and opens again when the pressure difference across it reaches its
// reopening difference (0 by default). It is a stateful device, so its state carries from one time step to the next.
(function (root) {
  const PumpIt = root.PumpIt;
  const { t } = PumpIt.i18n;
  const q = PumpIt.model.q;
  const JS = PumpIt.junctionTypes.shared;

  // open or closed; the small margins keep it from chattering on a velocity or a difference that is zero but for rounding
  const device = {
    anyway: true,
    initial: () => 'open',
    trial: () => 'open',
    configure(lk, s) {
      if (s === 'closed') lk.mode = 'closed';
      else { lk.mode = 'loss'; lk.phi = lk.phiOpen; }
    },
    review(lk, sol, st, next, env) {
      if (st[lk.jid] === 'open') {
        const V = sol.m[lk.idx] / (env.rho * lk.Ain);
        if (V < lk.vClose - 1e-9) next[lk.jid] = 'closed';
      } else {
        // it opens at its set difference itself (T-25), within the rounding of the pressures: 300 kPa(a) against 200 kPa(a)
        // stayed shut on a setting of 100 kPa, and 0.002 Pa more opened it (item 56 of the review of ba4ac5e); without a
        // setting the margin of 1 mPa keeps it from chattering on a difference that is zero but for rounding
        const dP = sol.P[lk.a] - sol.P[lk.b];
        const reach = lk.dPopen > 0 ? dP >= lk.dPopen - 1e-9 * Math.max(Math.abs(sol.P[lk.a]), Math.abs(sol.P[lk.b])) : dP > 1e-3;
        if (reach) next[lk.jid] = 'open';
      }
    },
  };

  PumpIt.junctionTypes.register({
    type: 'check', order: 75, group: 'valves',
    pipes: [2, 2], directional: true,
    lossModels: ['K', 'Cv', 'Kv'],

    defaults: () => ({ lossModel: 'K', K: 2, Cv: 100, Kv: 86, vClose: q(0, 'm/s'), dPopen: q(0, 'kgf/cm²'), closed: false }),

    validate(j, miss, { fin }) {
      JS.checkValveLoss(j, miss);
      if (!fin(j.vClose)) miss.push(t('junctions.check.check.vClose'));
      if (!(fin(j.dPopen) && j.dPopen.value >= 0)) miss.push(t('junctions.check.check.dPopen'));
    },

    buildElement(j, lk, net) {
      lk.phiOpen = net.kElem(JS.valveK(j, j.K, net.Ain), JS.valveK(j, j.K, net.Aout));
      lk.phi = lk.phiOpen;
      if (j.closed) { lk.mode = 'closed'; lk.fixedClosed = true; return; }
      lk.Ain = net.Pin.A * net.Pin.N;
      lk.vClose = net.si(j.vClose, 'velocity');
      lk.dPopen = net.si(j.dPopen, 'dp');
      lk.device = device;
    },

    elementResults(j, jr, rc) {
      const vr = JS.inlineValveResult(j, jr, rc);
      const s = j.closed ? 'closed' : rc.st[j.id];
      vr.state = t('junctions.states.' + (s === 'closed' ? 'closed' : 'open'));
      rc.valves[j.id] = vr;
    },

    // water hammer (docs/water-hammer.md, decision W-11): the same device works at every step, in the step where it sees its
    // condition; one closed by its special condition starts closed and may open again. Phase G3 adds the dynamic models
    // (j.dynamic: by deceleration, a swinging disc or a sliding disc; src/core/surge/checks.js, decisions G3-04 to G3-06)
    surge: {
      quantities: () => [], reopens: 'closed',
      boundary: (j, ctx) => (PumpIt.surge.checks && j.dynamic && j.dynamic !== 'none' ? PumpIt.surge.checks.boundary(j, ctx) : null),
      validate: (j, miss, v) => { if (PumpIt.surge.checks) PumpIt.surge.checks.validate(j, miss, v); },
    },

    // time simulation: no table of its own; its state (open or closed) goes to the event log and to the conditions
    time: {
      results: 'valves', states: ['open', 'closed'], log: 'check',
      stateOf: (jc, sol) => (jc.closed ? 'closed' : sol && sol.states && sol.states[jc.id] ? sol.states[jc.id] : 'open'),
      isClosed: (jc) => !!jc.closed,
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
