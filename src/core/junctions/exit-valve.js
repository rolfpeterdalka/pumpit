// Exit valve: the end of a single pipe discharging to a given residual pressure, through a valve loss
// (K, Cv, Kv or an opening with its characteristic). A table of the time simulation may close it (closed).
(function (root) {
  const PumpIt = root.PumpIt;
  const { t } = PumpIt.i18n;
  const q = PumpIt.model.q;
  const JS = PumpIt.junctionTypes.shared;

  // isolated: no flow nor pressure to give, but its position is known, its own command (shut, or the opening of its
  // table): a condition on the opening of a shut exit valve read nothing, and the valve that was to open before it never
  // got its order (item 69 of the review of ba4ac5e)
  function isolatedResult(j, jr, rc) {
    const shut = j.closed || JS.shutByOpening(j);
    const vr = { type: j.type, m: NaN, Q: NaN, dP: NaN, Pin: NaN, P0in: NaN, Pout: jr.Pext, K: NaN, Cv: NaN, state: t(shut ? 'junctions.states.closed' : 'junctions.states.open') };
    if (j.lossModel === 'opening') vr.open = j.closed ? 0 : j.open;
    rc.valves[j.id] = vr;
  }

  PumpIt.junctionTypes.register({
    type: 'exitvalve', order: 90, group: 'valves',
    pipes: [1, 1], multi: true, ref: true,
    lossModels: ['K', 'Cv', 'Kv', 'opening'],

    defaults: () => ({ Pout: q(0, 'kgf/cm²(g)'), lossModel: 'K', K: 0, Cv: 100, Kv: 86, CvMax: 100, char: 'linear', R: 50, open: 100 }),

    validate(j, miss, { fin, gasP }) {
      if (!fin(j.Pout)) miss.push(t('junctions.exitvalve.check.Pout'));
      gasP(j.Pout, 'junctions.exitvalve.check.Pout');
      JS.checkValveLoss(j, miss);
    },

    buildNode(j, net, z) {
      const rho = net.rho;
      const nd = net.addNode({ z, jid: j.id });
      const ext = net.addNode({ kind: 'fixed', value: net.si(j.Pout, 'pressure'), z, jid: j.id, role: 'ext' });
      const pc = PumpIt.model.pipesAt(net.eff, j.id)[0];
      const P = pc && net.pp.get(pc.id);
      if (!P) { net.errors.push(t('junctions.exitvalve.error.noPipe', { id: j.id })); return nd; }
      const lk = net.addLink({
        kind: 'ext', jid: j.id, a: nd.ix, b: ext.ix, G: 0, mode: 'loss', P,
        // a K element of the K of its loss model at the area of the pipe (none when shut by its opening, then closed)
        phi: ((K) => (m) => net.kTerm(K, P, m / (rho * P.A * P.N)))(JS.shutByOpening(j) ? 0 : JS.valveK(j, j.K, P.A * P.N)),
        mref: rho * P.A * P.N * 0.01,
        m0: rho * P.A * P.N * 1,
      });
      if (j.closed || JS.shutByOpening(j)) { lk.mode = 'closed'; lk.fixedClosed = true; }
      return nd;
    },

    nodeResults(j, jr, rc) {
      JS.dischargeResults(j, jr, rc);
      if (rc.nd.isolated) { isolatedResult(j, jr, rc); return; }
      const { rho } = rc.env;
      const pc = rc.con[0], pr = pc && rc.pipeOf(pc.id);
      const vr = { type: j.type, m: jr.m, Q: jr.Q, dP: jr.dP, Pin: jr.Pin, P0in: rc.P0, Pout: jr.Pext, state: t('junctions.states.discharging') };
      // K and Cv by the loss along the flow, as an in-line valve: an inflow (from the outside pressure) through the same
      // valve has the same K and Cv; the flow and the drop keep their signs (review of e6b8f15, item 22)
      const loss = jr.m < 0 ? -jr.dP : jr.dP;
      vr.K = pr && pr.V ? loss / (rho * pr.V * pr.V / 2) : NaN;
      vr.Cv = JS.restCv(j, jr.m) ?? JS.flowCv(jr.m, jr.dP, rho);
      if (j.closed || JS.shutByOpening(j)) vr.state = t('junctions.states.closed');
      if (j.lossModel === 'opening') vr.open = j.closed ? 0 : j.open;
      if (JS.inflowOf(jr, rc)) rc.warn('warning', t('junctions.exitvalve.warn.inflow', { id: j.id }), 'j:' + j.id);
      rc.valves[j.id] = vr;
    },

    // time simulation: as a valve, the value of its loss model follows a table, which also closes it
    time: JS.valveTime,

    // compressible mode: a K element (K, or the K of Cv or Kv at the area of the pipe) from the end of the pipe to the
    // outside pressure, where the static pressure of the jet is the residual one; it chokes like a K element. A flow that
    // comes in takes the gas at rest outside, the residual pressure its stagnation pressure, as a nozzle and a liquid do
    // (decision G-47)
    gas: {
      node(j, net, z) {
        const nd = net.addNode({ z, jid: j.id });
        const ext = net.addNode({ kind: 'fixed', value: net.si(j.Pout, 'pressure'), pk: 'static', z, jid: j.id, role: 'ext' });
        const pc = PumpIt.model.pipesAt(net.eff, j.id)[0];
        const P = pc && net.pp.get(pc.id);
        if (!P) { net.errors.push(t('junctions.exitvalve.error.noPipe', { id: j.id })); return nd; }
        const A = P.A * P.N, K = JS.shutByOpening(j) ? 0 : JS.gasValveK(j, j.K, A);
        const lk = {
          kind: 'ext', jid: j.id, a: nd.ix, b: ext.ix, mode: 'loss', rel: 'duct', P,
          d: { L: 0, N: 1, A: [A, A], D: [P.Dh, P.Dh], K: [K, K], lam: [net.lamOf(P), net.lamOf(P)], fm: 'none', eD: 0, fx: 0, dz: 0, reLam: net.env.reLam, reTurb: net.env.reTurb, restIn: true },
        };
        // without a loss: the pressure the node needs for its flow, the jet out at the outside pressure, the gas in from rest
        // outside. A K element without a loss has no flow of its own for the pressures of its ends (in the adiabatic model
        // an inflow from a stagnation pressure into a stagnation node), so its flow is an unknown
        if (!(K > 0)) JS.gasExitTie(lk, net, A);
        if (j.closed || JS.shutByOpening(j)) { lk.mode = 'closed'; lk.fixedClosed = true; }
        net.addLink(lk);
        return nd;
      },
      // K and Cv: the drop referred to the density and the velocity of the end of the pipe at the valve (its "out" end when
      // the pipe is drawn towards the valve, its "in" end when drawn from it), so the drawing does not change them
      // (G-40); an inflow, which warns, takes the same end, and its K and Cv are those of the loss along the flow, as
      // for a liquid (review of e6b8f15, item 22). The loss out is the drop of static pressure from the end of the pipe to
      // the jet, as a valve between two pipes; in, the drop of stagnation pressure from the gas at rest outside to the end
      // of the pipe (G-47). The loss out took the pressure of the node, a stagnation one in the adiabatic model, so the
      // exit head of the jet counted as a loss: a K of 5 read 6.11 and an exit without a loss 1.00
      results(j, jr, rc) {
        JS.gasDischargeResults(j, jr, rc);
        if (rc.nd.isolated) { isolatedResult(j, jr, rc); return; }
        const pc = rc.con[0], pr = pc && rc.pipeOf(pc.id);
        const vr = { type: j.type, m: jr.m, Q: jr.Q, QN: jr.QN, dP: jr.dP, Pin: jr.Pin, P0in: jr.P0in, Pout: jr.Pext, state: t('junctions.states.discharging'), choked: jr.choked };
        const atOut = pc && pc.down === j.id, rhoE = pr ? (atOut ? pr.rhoOut : pr.rhoIn) : NaN, VE = pr ? (atOut ? pr.Vout : pr.Vin) : NaN;
        const PE = pr ? (atOut ? pr.Pout : pr.Pin) : NaN, P0E = pr ? (atOut ? pr.P0out : pr.P0in) : NaN;
        // (an exit without a loss within the rounding of the pressures: none, so no Cv)
        let loss = jr.m < 0 ? jr.Pext - P0E : PE - jr.Pext;
        if (Math.abs(loss) <= 1e-9 * jr.Pext) loss = 0;
        vr.K = VE && rhoE > 0 ? loss / (rhoE * VE * VE / 2) : NaN;
        // with a loss, the K of the relation of the valve itself for the flow, as a valve between two pipes (G-49)
        const el = rc.links.find((l) => l.kind === 'ext' && l.jid === j.id);
        if (el && el.d && loss > 0 && !jr.choked && jr.m) {
          const out = jr.m > 0, a = rc.nodeOf(el.a), b = rc.nodeOf(el.b);
          const Ke = PumpIt.gas.flow.elementK(rc.cx, el.d, out ? 1 : -1, out ? a : Object.assign({}, b, { pk: 'stagnation' }), Math.abs(jr.m) / el.d.A[0], out ? b.P : a.P, out ? b.pk : a.pk);
          if (Number.isFinite(Ke)) vr.K = Ke;
        }
        // an exit without a loss, open and not choked: K 0 and no Cv from its own relation, whatever residue of the
        // pressures of the solution (0.008 Pa gave a Cv of 2e6, which a condition read; item 11 of the review of f1e1e59)
        if (el && el.need && !jr.choked) vr.K = 0;
        vr.Cv = JS.restCv(j, jr.m) ?? (pr ? JS.gasEquivalentCv(vr.K, pr.A * pr.N) : NaN);
        // the stagnation pressures of its two sides, on the same basis: the end of the pipe, and outside the jet out at the
        // outside pressure with the velocity of the area of the pipe, or the gas at rest that comes in; the drop between
        // them along the drawing out of the pipe. The drop was that of the node to the static outside pressure, so an exit
        // without a loss showed its jet as a loss (41 kPa out adiabatic, −46 kPa in isothermal; item 10 of the review of
        // f1e1e59). A choked jet keeps the drop to the outside pressure
        if (pr && Number.isFinite(P0E)) {
          const Fw = PumpIt.gas.flow, A = pr.A * pr.N;
          let P0o = NaN;
          if (jr.m < 0) P0o = jr.Pext;
          else if (!jr.choked) {
            const T0 = el ? rc.nodeOf(el.a).T0 : NaN;
            const sj = Fw.inlet(rc.cx, { P: jr.Pext, pk: 'static', T0 }, Math.abs(jr.m) / A);
            if (sj) P0o = Fw.outEq(rc.cx, { P2: sj.P1, M2: sj.M1 }, 'stagnation');
          }
          vr.P0in = P0E;
          if (Number.isFinite(P0o)) { vr.P0out = P0o; vr.dP = P0E - P0o; }
        }
        if (j.closed || JS.shutByOpening(j)) vr.state = t('junctions.states.closed');
        if (j.lossModel === 'opening') vr.open = j.closed ? 0 : j.open;
        if (JS.inflowOf(jr, rc)) rc.warn('warning', t('junctions.exitvalve.warn.inflow', { id: j.id }), 'j:' + j.id);
        rc.valves[j.id] = vr;
      },
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
