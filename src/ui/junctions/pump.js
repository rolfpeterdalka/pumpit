// Pump view.
(function (root) {
  const PumpIt = root.PumpIt;
  const F = PumpIt.ui.format;
  const JT = PumpIt.ui.junctionTypes;
  const S = PumpIt.view3d.solid;
  const { stroke, fill } = JT.SVG;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('junctions.pump.' + key, params);

  // the four-quadrant data of a pump in the water hammer (phase G3, decisions G3-01 to G3-03): in use or not, the reference
  // point (the steady state of the pump, its best efficiency, or one typed), and the table of the curves of Suter WH and
  // WB against θ, from 0 to 360°. Turning it on the first time brings new data, without a table
  // the curve of shaft power of a pump, or a button that adds one
  function powerEditor(s, key, j, curveEditor, sx) {
    if (j.power && Array.isArray(j.power.x)) {
      s.after(curveEditor(key, 'power', sx('power'), { xCat: 'volFlow', yCat: 'power', yName: sx('powerY'), min: 2 }));
      return;
    }
    const b = PumpIt.ui.dom.el('button', { class: 'btn small', type: 'button' }, F.esc(sx('addPower')));
    b.addEventListener('click', () => PumpIt.app.setVal(key, 'power', { x: [], y: [], xUnit: 'm³/h', yUnit: 'kW', fit: '2' }));
    s.appendChild(b);
  }
  const newFour = () => ({ use: true, ref: 'steady', theta: [], wh: [], wb: [], Q: { value: null, unit: 'm³/h' }, H: { value: null, unit: 'm' }, N: { value: null, unit: 'rpm' }, P: { value: null, unit: 'kW' } });
  function fourBlock(s, key, j, f) {
    const sx = (k, p) => t('surge.junction.pump.' + k, p);
    const { el } = PumpIt.ui.dom;
    const app = PumpIt.app;
    const fq = j.fourQuad && typeof j.fourQuad === 'object' ? j.fourQuad : null;
    const on = el('input', { type: 'checkbox', id: f.idOf(key, 'fourQuad.use') });
    on.checked = !!(fq && fq.use);
    on.addEventListener('change', () => { if (fq) app.setVal(key, 'fourQuad.use', on.checked); else app.setVal(key, 'fourQuad', newFour()); });
    s.appendChild(f.wrap(key, 'fourQuad.use', sx('four'), on, { check: true, info: sx('fourHint') }));
    if (!(fq && fq.use)) return;
    s.appendChild(f.sel(key, 'fourQuad.ref', sx('fourRef'), PumpIt.surge.pumps.FOUR_REFS.map((r) => [r, sx('fourRefs.' + r)]), { info: sx('fourRefHint') }));
    if (fq.ref === 'user') {
      s.appendChild(f.qty(key, 'fourQuad.Q', sx('fourQ'), 'volFlow'));
      s.appendChild(f.qty(key, 'fourQuad.H', sx('fourH'), 'head'));
      s.appendChild(f.qty(key, 'fourQuad.N', sx('fourN'), 'rotation'));
      s.appendChild(f.qty(key, 'fourQuad.P', sx('fourP'), 'power'));
    }
    const box = el('div', { class: 'td-block' });
    box.appendChild(el('div', { class: 'td-title' }, F.esc(sx('fourTable'))));
    box.appendChild(PumpIt.ui.pointTable.build({
      id: `pm-${key.replace(/\W/g, '_')}-four`,
      x: { label: sx('fourTheta'), cat: 'none' }, y: { label: 'WH', cat: 'none' }, y2: { label: 'WB', cat: 'none' },
      xs: Array.isArray(fq.theta) ? fq.theta : [], ys: Array.isArray(fq.wh) ? fq.wh : [], ys2: Array.isArray(fq.wb) ? fq.wb : [], steps: false,
      // θ, WH and WB are one table: a scenario that edits it owns its three columns, also those equal to its parent's
      // (only WH was kept, and the parent's rows moved under it: its 1.5 at 180° went to 193°, and the flow reversed;
      // item 78 of the review of ba4ac5e)
      onChange: (x) => app.setVals(key, [['fourQuad.theta', x.xs], ['fourQuad.wh', x.ys], ['fourQuad.wb', x.ys2]], { own: true }),
    }));
    box.appendChild(f.hint(F.esc(sx('fourTableHint'))));
    s.appendChild(box);
    if (!(j.noReverse && j.mode === 'curve')) s.appendChild(f.hint(F.esc(sx('fourReverse'))));
  }

  JT.register('pump', {
    symbol: `<circle r="11" ${stroke}/><path d="M-5 -7.5L9 0L-5 7.5z" ${fill}/>`,
    orient: 'ports',
    // 3D views: the casing between its nozzles, the motor on top, and on both faces of the casing an arrow along the
    // flow (D-29); red when off and closed
    solid: {
      parts: [
        S.cyl([-14.2, 0, 0], [-10, 0, 0], 4, 'steel', { cap0: false, cap1: false }), S.cyl([10, 0, 0], [14.2, 0, 0], 4, 'steel', { cap0: false, cap1: false }),
        S.cyl([-16, 0, 0], [-14.2, 0, 0], 5.6, 'steel'), S.cyl([14.2, 0, 0], [16, 0, 0], 5.6, 'steel'),
        S.cyl([0, -4.5, 0], [0, 4.5, 0], 10.5, 'pump'),
        S.plate([[-4.5, -4.56, 6.5], [8, -4.56, 0], [-4.5, -4.56, -6.5]], [0, -1, 0], 'mark'),
        S.plate([[-4.5, 4.56, 6.5], [8, 4.56, 0], [-4.5, 4.56, -6.5]], [0, 1, 0], 'mark'),
        S.cyl([0, 0, 9.3], [0, 0, 18], 5, 'motor', { cap0: false, cap1: false }),
        S.rev([0, 0, 18], [0, 0, 19.6], 5, 3.2, 'motor', { cap0: false }),
      ],
      reach: [S.cyl([-16, 0, 0], [16, 0, 0], 5.6), S.ball([0, 0, 0], 10.5)],
    },
    closed: (j) => j.state === 'offClosed',
    pressureRise: true,

    form(s, { key, j, f, gas }) {
      s.appendChild(f.sel(key, 'state', tx('form.state'), [['on', tx('form.on')], ['offClosed', tx('form.offClosed')], ['offOpen', tx('form.offOpen')]]));
      // a fixed pressure ratio belongs to the compressor of the compressible mode (§10.5)
      const modes = ['curve', 'fixedFlow', 'controlFlow', 'controlDischarge', 'controlSuction'];
      if (gas || j.mode === 'ratio') modes.unshift('ratio');
      s.appendChild(f.sel(key, 'mode', tx('form.mode'), modes.map((m) => [m, tx('form.modes.' + m)])));
      if (gas && j.state === 'on') {
        if (j.mode === 'ratio') s.appendChild(f.num(key, 'ratio', tx('form.ratio')));
        s.appendChild(f.num(key, 'etaGas', tx('form.etaGas'), { suffix: '%', info: tx('form.gasHint') }));
      }
      // a compressor at a fixed ratio or flow reads its efficiency curve at the suction flow of one machine: the number of
      // machines in parallel shown there too (it was hidden, and a model kept 3 that the form no longer showed; item 33 of
      // the review of f1e1e59)
      const machines = () => { if (gas) s.appendChild(f.num(key, 'nPumps', tx('form.nPumps'), { int: true, info: tx('form.nPumpsGas') })); };
      if (j.mode === 'ratio') { machines(); return; }
      if (j.mode === 'fixedFlow') {
        s.appendChild(f.qty(key, 'fixedFlow', tx('form.fixedFlow'), 'flow', { info: gas ? null : tx('form.fixedHint') }));
        machines();
        return;
      }
      if (j.mode === 'curve') s.appendChild(f.num(key, 'speed', tx('form.speed'), { suffix: tx('form.speedSuffix') }));
      // a check valve of its own, on its curve (liquids)
      if (j.mode === 'curve' && !gas) s.appendChild(f.chk(key, 'noReverse', tx('form.noReverse'), { info: tx('form.noReverseHint') }));
      // a controlling pump: its speed comes from the set point (affinity laws)
      if (j.mode === 'controlFlow') s.appendChild(f.qty(key, 'setQ', tx('form.setQ'), 'flow', { info: tx('form.affinityHint') }));
      if (j.mode === 'controlDischarge' || j.mode === 'controlSuction') s.appendChild(f.qty(key, 'setP', tx('form.setP'), 'pressure', { info: tx('form.affinityHint') }));
      s.appendChild(f.num(key, 'nPumps', tx('form.nPumps'), { int: true }));
    },

    // curves are not used in fixed-flow (sizing) mode; a compressor has no NPSH, and its efficiency curve also serves the
    // fixed ratio and the fixed flow (the heating of the gas)
    sections({ key, j, curveEditor, gas }) {
      const eff = curveEditor(key, 'eff', tx(gas ? 'curves.effGas' : 'curves.eff'), { xCat: 'volFlow', yCat: 'pct', yName: tx('curves.effY'), min: 0 });
      if (j.mode === 'fixedFlow' || j.mode === 'ratio') return gas ? [eff] : [];
      return [
        curveEditor(key, 'curve', tx(gas ? 'curves.headGas' : 'curves.head'), { xCat: 'volFlow', yCat: 'head', yName: tx('curves.headY'), min: 1 }),
        eff,
      ].concat(gas ? [] : [curveEditor(key, 'npshr', tx('curves.npshr'), { xCat: 'volFlow', yCat: 'head', yName: tx('curves.npshrY'), min: 0 })]);
    },

    // water hammer (src/ui/surge/junction-section.js): what a trip or a start needs, the moment of inertia of pump, motor
    // and shaft, the rated speed and the shaft power at that speed (a curve of its own, or from the efficiency curve); a
    // pump that may start (on its curve, off and closed), the torque of its motor against its speed (W-50); any pump with a
    // curve, its four-quadrant data (phase G3)
    surge(s, { key, j, f, curveEditor }) {
      const sx = (k, p) => t('surge.junction.pump.' + k, p);
      const start = j.state === 'offClosed';
      const fourable = j.mode !== 'fixedFlow' && j.mode !== 'ratio';
      if (!(j.mode === 'curve' && (j.state === 'on' || start))) {
        s.appendChild(f.hint(F.esc(sx('notCurve'))));
        // the rated speed a reference of the four-quadrant data other than the steady state is scaled by (it was hidden
        // out of the curve, and two pumps that looked the same ran 37 % apart; item 20 of the review of ba4ac5e)
        const fq = j.fourQuad;
        if (fourable && fq && fq.use && fq.ref && fq.ref !== 'steady') s.appendChild(f.qty(key, 'rpm', sx('rpm'), 'rotation', { info: sx('rpmFourHint') }));
        if (fourable) fourBlock(s, key, j, f);
        // a reference at the best efficiency names where it comes from, and its curve of power when that is it: the curve
        // was out of reach in a controlled mode, though it set the scale of the four-quadrant data (item 28 of the review
        // of ba4ac5e)
        if (fourable && fq && fq.use && fq.ref === 'bep') {
          const src = PumpIt.surge.pumps.bepSource(j);
          s.appendChild(f.hint(F.esc(sx(src === 'eff' ? 'bepFromEff' : 'bepFromPower'))));
          if (src === 'power') powerEditor(s, key, j, curveEditor, sx);
        }
        return;
      }
      s.appendChild(f.qty(key, 'inertia', sx('inertia'), 'inertia', { info: sx('inertiaHint') }));
      s.appendChild(f.qty(key, 'rpm', sx('rpm'), 'rotation'));
      // N identical pumps: the inertia, the power and the torque typed are those of one of them, as the calculation takes them
      if (j.nPumps > 1) s.appendChild(f.hint(F.esc(sx('perPump', { n: j.nPumps }))));
      if (start) {
        const c = j.motor && Array.isArray(j.motor.x) ? j.motor : { x: [], y: [], yUnit: 'N·m' };
        const { el } = PumpIt.ui.dom;
        const box = el('div', { class: 'td-block' });
        box.appendChild(el('div', { class: 'td-title' }, F.esc(sx('motor'))));
        box.appendChild(PumpIt.ui.pointTable.build({
          id: `pm-${key.replace(/\W/g, '_')}-motor`,
          x: { label: sx('motorSpeed'), cat: '%' },
          y: { label: sx('motorTorque'), cat: 'torque', unit: c.yUnit || 'N·m' },
          xs: c.x, ys: c.y, steps: false,
          onChange: (x) => PumpIt.app.setVal(key, 'motor', { x: x.xs, y: x.ys, yUnit: x.yUnit }),
        }));
        box.appendChild(f.hint(F.esc(sx('motorHint'))));
        s.appendChild(box);
      }
      fourBlock(s, key, j, f);
      if (j.power && Array.isArray(j.power.x)) { powerEditor(s, key, j, curveEditor, sx); return; }
      s.appendChild(f.hint(F.esc(sx('powerFromEff'))));
      powerEditor(s, key, j, curveEditor, sx);
    },

    summary: (j, q) => {
      const values = { speed: F.inputStr(j.speed), flow: q(j.mode === 'controlFlow' ? j.setQ : j.fixedFlow), pressure: q(j.setP), ratio: F.inputStr(j.ratio) };
      return tx('summary.' + j.mode, values) + (j.state !== 'on' ? tx('summary.off') : '');
    },

    quickResults(row, r, c) {
      const pr = c.res.pumps[c.id];
      if (!pr) return;
      if (c.gas) {
        // a compressor: the pressure ratio, the discharge temperature and the power given to the gas
        row(tx('quick.ratio'), F.fmt(pr.ratio, 4));
        if (Number.isFinite(pr.speed)) row(tx('quick.speed'), F.fmt(pr.speed, 4) + ' %');
        if (Number.isFinite(pr.T0out)) row(tx('quick.dischargeT'), c.out(pr.T0out, 'temperature'));
        if (Number.isFinite(pr.Pgas)) row(tx('quick.gasPower'), c.out(pr.Pgas, 'power'));
        return;
      }
      row(tx('quick.head'), c.out(pr.dH, 'head'));
      if (Number.isFinite(pr.speed)) row(tx('quick.speed'), F.fmt(pr.speed, 4) + ' %');
      if (Number.isFinite(pr.Pshaft)) row(tx('quick.shaftPower'), c.out(pr.Pshaft, 'power')); else row(tx('quick.hydraulicPower'), c.out(pr.Pideal, 'power'));
      // the NPSH required: a number, or "invalid fit" (a fit below zero there, or a curve that cannot be fitted)
      if (Number.isFinite(pr.NPSHA)) row(tx('quick.npsh'), pr.npshrInvalid ? `${F.fmt(pr.NPSHA, 3)} m / ${tx('invalidFit')}` : `${F.fmt(pr.NPSHA, 3)} / ${F.fmt(pr.NPSHR, 3)} m`);
    },

    infoResults(add, r, c) {
      const pr = c.res.pumps[c.id];
      if (!pr) return false;
      if (c.gas) {
        add(tx('info.massFlow'), c.out(Math.abs(pr.m), 'massFlow'), true);
        add(tx('info.flow'), c.out(Math.abs(pr.Q), 'volFlow'));
        add(tx('info.ratio'), F.fmt(pr.ratio, 4), true);
        add(tx('info.rise'), c.out(pr.dP, 'dp'));
        add(tx('info.suction'), c.out(r.P0in, 'pressure'));
        add(tx('info.discharge'), c.out(r.P0out, 'pressure'));
        if (Number.isFinite(pr.dHs)) add(tx('info.isentropicHead'), c.out(pr.dHs, 'head'));
        if (Number.isFinite(pr.speed)) add(tx('info.speed'), F.fmt(pr.speed, 4) + ' %');
        if (Number.isFinite(pr.eta)) add(tx('info.efficiency'), F.fmt(pr.eta * 100, 3) + ' %');
        if (Number.isFinite(pr.T0out)) add(tx('info.dischargeT'), c.out(pr.T0out, 'temperature'));
        if (Number.isFinite(pr.Pgas)) add(tx('info.gasPower'), c.out(pr.Pgas, 'power'));
        return;
      }
      add(tx('info.flow'), c.out(Math.abs(pr.Q), 'volFlow'), true);
      add(tx('info.head'), c.out(pr.dH, 'head'), true);
      add(tx('info.rise'), c.out(pr.dP, 'dp'));
      add(tx('info.suction'), c.out(r.P0in, 'pressure'));
      add(tx('info.discharge'), c.out(r.P0out, 'pressure'));
      if (Number.isFinite(pr.speed)) add(tx('info.speed'), F.fmt(pr.speed, 4) + ' %');
      add(tx('info.hydraulicPower'), c.out(pr.Pideal, 'power'));
      if (Number.isFinite(pr.Pshaft) && !pr.etaAssumed) { add(tx('info.efficiency'), F.fmt(pr.eta * 100, 3) + ' %'); add(tx('info.shaftPower'), c.out(pr.Pshaft, 'power')); }
      if (Number.isFinite(pr.NPSHA)) add(tx('info.npshA'), c.out(pr.NPSHA, 'head'));
      if (pr.npshrInvalid) add(tx('info.npshR'), tx('invalidFit'));
      else if (Number.isFinite(pr.NPSHR)) add(tx('info.npshR'), c.out(pr.NPSHR, 'head'));
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
