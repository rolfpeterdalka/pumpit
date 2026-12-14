// The tank of a reservoir in the inspector (§6.1 of the specification of the time simulation): infinite (its level stays
// as given) or a finite tank whose level the simulation calculates, open or closed (a gas over the liquid, with its
// exponent and its relief and vent pressures), with its bottom, its height and its section: constant, a table of volume
// by height, or a horizontal cylinder. Its level or, closed, its pressure may be unknown at the start. Below them, the
// top, the capacity, the start and, with a run, the state at the time of the cursor. The section shows with the time
// simulation or the water hammer on (its finite reservoir, src/core/surge/devices.js, starts from the level of the
// steady state, so what is known at the start is not asked then), or for a finite tank kept while both are off.
(function (root) {
  const PumpIt = root.PumpIt;
  const UI = PumpIt.ui, M = PumpIt.model, U = PumpIt.units;
  const I = UI.inspector;
  const app = PumpIt.app;
  const F = UI.format;
  const { el } = UI.dom;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('time.tank.' + key, params);
  const TK = () => PumpIt.time.tanks;

  I.addSection('junction', (host, id) => {
    const key = 'j:' + id;
    const j = app.effObj(key);
    const def = j && PumpIt.junctionTypes.get(j.type);
    if (!def || !def.time || !def.time.tank) return;
    // a gas: the vessel of the compressible mode instead
    if (M.isCompressible(app.eff())) { vesselSection(host, id, j); return; }
    const surge = !!(app.surgeOn && app.surgeOn());
    const finite = TK().isFinite(j), on = app.timeOn() || surge;
    if (!on && !finite) return;
    const { section, qty, num, readout, hint, wrap } = UI.forms;
    const s = section(tx('title'), { info: tx('hint') });
    host.appendChild(s);
    if (!on) s.appendChild(hint(F.esc(tx('off'))));
    // the model: a finite tank starts from the bottom at the junction, with room for its level
    const model = el('select', { id: `tk-${id}-model` }, TK().MODELS.map((m) => F.option(m, tx('models.' + m), (j.tank && j.tank.model || 'infinite') === m)).join(''));
    // (the junction as it is at the change: a level typed and confirmed by it sets the height of a new tank)
    model.addEventListener('change', () => {
      const lj = app.effObj(key) || j;
      if (model.value === 'infinite' || (lj.tank && typeof lj.tank === 'object')) app.setVal(key, 'tank.model', model.value);
      else app.setVal(key, 'tank', Object.assign(TK().newTank(lj), { model: model.value }));
    });
    s.appendChild(wrap(key, 'tank.model', tx('model'), model));
    if (!finite) return;
    const tk = j.tank, closed = tk.model === 'closed', cyl = tk.shape === 'horizontalCylinder';
    s.appendChild(qty(key, 'tank.bottom', tx('bottom'), 'length'));
    if (!cyl) s.appendChild(qty(key, 'tank.height', tx('height'), 'length'));
    // the section: a table starts from the constant section it replaces (as it is at the change: an area typed and
    // confirmed by it), when it has no points yet or only those a new tank starts with (review of f309c58, item 13)
    const shape = el('select', { id: `f-j_${id}-tank_shape` }, TK().SHAPES.map((x) => F.option(x, tx('shapes.' + x), tk.shape === x)).join(''));
    shape.addEventListener('change', () => {
      const lt = ((app.effObj(key) || j).tank) || tk;
      const pairs = [['tank.shape', shape.value]];
      if (shape.value === 'table' && lt.shape !== 'table' && !ownTable(lt.table)) pairs.push(['tank.table', tableFrom(lt)]);
      // the table a scenario makes from its section is its own, also when equal to the hidden one of its parent: linked
      // to it, it became ten times larger when the parent made its own from another area (item 77 of the review of
      // ba4ac5e)
      app.setVals(key, pairs, { own: true });
    });
    s.appendChild(wrap(key, 'tank.shape', tx('shape'), shape));
    if (tk.shape === 'table') {
      const tb = tk.table && Array.isArray(tk.table.h) ? tk.table : { h: [], V: [], hUnit: 'm', vUnit: 'm³' };
      s.appendChild(UI.pointTable.build({
        id: `tk-${id}-tb`,
        x: { label: tx('h'), cat: 'length', unit: tb.hUnit || 'm' },
        y: { label: tx('V'), cat: 'volume', unit: tb.vUnit || 'm³' },
        xs: tb.h, ys: tb.V, steps: false,
        onChange: (x) => app.setVal(key, 'tank.table', { h: x.xs, V: x.ys, hUnit: x.xUnit, vUnit: x.yUnit, auto: false }),
      }));
    } else if (cyl) {
      s.appendChild(qty(key, 'tank.diameter', tx('diameter'), 'length', { info: tx('cylinderHint') }));
      s.appendChild(qty(key, 'tank.length', tx('length'), 'length'));
    } else s.appendChild(qty(key, 'tank.area', tx('area'), 'area'));
    // the gas of a closed tank
    if (closed) {
      s.appendChild(num(key, 'tank.gas.n', tx('gasN'), { info: tx('gasNHint') }));
      s.appendChild(qty(key, 'tank.gas.pMax', tx('pMax'), 'pressure', { info: tx('pHint') }));
      s.appendChild(qty(key, 'tank.gas.pMin', tx('pMin'), 'pressure', { info: tx('pHint') }));
    }
    // what is known at the start (both, unless the tank says otherwise; the pressure of an open tank is always known)
    const kn = TK().knownOf(tk);
    const known = (part, label) => {
      const c = el('input', { type: 'checkbox', id: `tk-${id}-known-${part}` });
      c.checked = kn[part];
      c.addEventListener('change', () => app.setVal(key, 'tank.known', Object.assign({}, kn, { [part]: c.checked })));
      return wrap(key, 'tank.known', label, c, { check: true, info: tx('knownHint') });
    };
    if (!surge) {
      s.appendChild(known('level', tx('knownLevel')));
      if (closed) s.appendChild(known('pressure', tx('knownPressure')));
    }
    // what the geometry gives, when it is complete
    let patm;
    try { patm = U.toSI(app.eff().system.patm.value, app.eff().system.patm.unit, 'pressure'); } catch (e) { /* the system checks it */ }
    if (TK().check(j, { patm }).length) return;
    try {
      const T = TK().prepare(j, app.eff(), (x, cat) => U.toSI(x.value, x.unit, cat, { patm }));
      const len = (v) => I.out(v, 'length'), vol = (v) => I.out(v, 'volume'), pr = (v) => I.out(v, 'pressure');
      s.appendChild(readout(tx('top'), len(T.zb + T.H)));
      s.appendChild(readout(tx('capacity'), vol(T.Vmax)));
      if (kn.level || surge) s.appendChild(readout(tx('start'), tx('levelVolume', { h: len(TK().levelOf(T, T.V0)), V: vol(T.V0) }) + (closed && (kn.pressure || surge) ? ' · ' + tx('gasAt', { V: vol(T.Vmax - T.V0), P: pr(T.P0) }) : '')));
      const run = app.timeRun(), i = app.cursorIndex();
      const sr = run && run.series.tanks[id];
      if (sr) {
        const gasNow = sr.Pg ? ' · ' + tx('gasAt', { V: vol(sr.Vg[i]), P: pr(sr.Pg[i]) }) : '';
        s.appendChild(readout(tx('atCursor', { t: UI.timeFormat.clock(run.times[i]) }), tx('levelVolume', { h: len(sr.h[i]), V: vol(sr.V[i]) }) + gasNow));
      }
      if (kn.level || surge) s.appendChild(hint(F.esc(tx('levelIsStart'))));
    } catch (e) { s.appendChild(hint(F.esc(e.message))); }
  });

  // the gas vessel of a reservoir in the compressible mode (§11 and item 1, 2 and 9 of D.10): infinite (its pressure as
  // given) or finite, whose gas the simulation follows. Its thermal model follows the system or is its own (adiabatic,
  // isothermal, or a heat and a volume given by a table by the clock); its state at the start is given, or found by the
  // first step. With a run, its state at the start and at the time of the cursor
  const tv = (key, params) => t('time.vessel.' + key, params);
  function vesselSection(host, id, j) {
    const key = 'j:' + id;
    const VS = PumpIt.time.vessels;
    const finite = VS.isFinite(j), on = app.timeOn();
    if (!on && !finite) return;
    const { section, qty, readout, hint, wrap, chk } = UI.forms;
    const s = section(tv('title'), { info: tv('hint') });
    host.appendChild(s);
    if (!on) s.appendChild(hint(F.esc(tv('off'))));
    if (TK().isFinite(j)) s.appendChild(hint(F.esc(tv('liquidKept'))));
    const model = el('select', { id: `vs-${id}-model` }, VS.MODELS.map((m) => F.option(m, tv('models.' + m), (j.vessel && j.vessel.model || 'infinite') === m)).join(''));
    model.addEventListener('change', () => {
      const lj = app.effObj(key) || j;
      if (lj.vessel && typeof lj.vessel === 'object') app.setVal(key, 'vessel.model', model.value);
      else app.setVal(key, 'vessel', Object.assign(VS.newVessel(), { model: model.value }));
    });
    s.appendChild(wrap(key, 'vessel.model', tv('model'), model));
    if (!finite) return;
    const v = j.vessel;
    s.appendChild(qty(key, 'vessel.volume', tv('volume'), 'volume'));
    // the thermal model: that of the system, or the vessel's own; heat and volume given start their table at the volume
    // of the vessel
    const adiabatic = app.eff().system.gasMode === 'adiabatic';
    const thermal = el('select', { id: `vs-${id}-thermal` }, VS.THERMAL.map((m) => F.option(m, m === 'system' ? tv('thermals.system', { mode: tv('thermals.' + (adiabatic ? 'adiabatic' : 'isothermal')) }) : tv('thermals.' + m), (v.thermal || 'system') === m)).join(''));
    // (the vessel as it is at the change: a volume typed and confirmed by it is the one the table starts with; the
    // table of a new vessel, no heat at its single point, takes it too: review of f309c58, item 11)
    thermal.addEventListener('change', () => {
      const lv = ((app.effObj(key) || j).vessel) || v;
      const pairs = [['vessel.thermal', thermal.value]];
      const d = lv.time, tb0 = d && Array.isArray(d.tables) && d.tables[0];
      // a table still as the program wrote it (auto), or, in a file without the mark, a single point without heat at the
      // volume of the vessel: a volume the user typed in it stays (it was replaced by the volume of the field, and the
      // mass of the vessel doubled; item 2 of the review of ba4ac5e)
      const si = (x, u) => { try { return U.toSI(x, u, 'volume'); } catch (e) { return NaN; } };
      const atField = (tb) => !(tb.v2 || []).length || (lv.volume && Math.abs(si(tb.v2[0], tb.v2Unit || 'm³') - si(lv.volume.value, lv.volume.unit)) <= 1e-9 * Math.abs(si(lv.volume.value, lv.volume.unit)));
      const fresh = !tb0 || tb0.auto === true || (tb0.auto === undefined && Array.isArray(tb0.t) && tb0.t.length <= 1 && (tb0.v || []).every((x) => x === 0) && atField(tb0));
      if (thermal.value === 'heatVolume' && lv.thermal !== 'heatVolume' && fresh) {
        const V = lv.volume && Number.isFinite(lv.volume.value) ? lv.volume : M.q(1, 'm³');
        const nd = VS.newHeatTable(V.value);
        nd.tables[0].v2Unit = V.unit;
        nd.tables[0].auto = true;
        pairs.push(['vessel.time', nd]);
      }
      app.setVals(key, pairs);
    });
    s.appendChild(wrap(key, 'vessel.thermal', tv('thermal'), thermal, { info: tv('thermalHint') }));
    if (v.thermal === 'heatVolume' && v.time && Array.isArray(v.time.tables) && v.time.tables[0]) {
      const tb = v.time.tables[0];
      const box = el('div', { class: 'td-block' });
      box.appendChild(el('div', { class: 'td-title' }, F.esc(tv('heatTable'))));
      box.appendChild(UI.pointTable.build({
        id: `vs-${id}-ht`,
        x: { label: t('time.data.time'), cat: 'time', unit: tb.tUnit || 's' },
        y: { label: tv('heat'), cat: 'power', unit: tb.vUnit || 'kW' },
        y2: { label: tv('volume'), cat: 'volume', unit: tb.v2Unit || 'm³' },
        xs: tb.t || [], ys: tb.v || [], ys2: tb.v2 || [], steps: v.time.interp === 'step',
        onChange: (x) => app.setVal(key, 'vessel.time.tables', [{ t: x.xs, v: x.ys, tUnit: x.xUnit, vUnit: x.yUnit, v2: x.ys2, v2Unit: x.y2Unit, auto: false }]),
      }));
      box.appendChild(hint(F.esc(tv('heatHint'))));
      s.appendChild(box);
      s.appendChild(chk(key, 'vessel.time.repeat', t('time.data.repeat')));
      s.appendChild(UI.forms.sel(key, 'vessel.time.interp', t('time.data.interp'), PumpIt.time.inputs.INTERP.map((x) => [x, t('time.data.interps.' + x)])));
    }
    // the state at the start: given (the pressure above and the temperature of the gas), or found by the first step
    const known = el('input', { type: 'checkbox', id: `vs-${id}-known` });
    known.checked = v.known !== false;
    known.addEventListener('change', () => app.setVal(key, 'vessel.known', known.checked));
    s.appendChild(wrap(key, 'vessel.known', tv('known'), known, { check: true, info: tv('knownHint') }));
    if (VS.check(j).length) return;
    const run = app.timeRun(), i = app.cursorIndex();
    const sr = run && run.series.tanks[id];
    const state = (k) => tv('gasState', { M: I.out(sr.M[k], 'mass'), P: I.out(sr.Pv[k], 'pressure'), T: I.out(sr.Tv[k], 'temperature') })
      + (sr.V ? ' · ' + tv('more', { V: I.out(sr.V[k], 'volume'), Q: I.out(sr.Qh[k], 'power'), U: I.out(sr.U[k], 'energy') }) : '');
    if (sr && sr.Pv) {
      s.appendChild(readout(tv('start'), state(0)));
      s.appendChild(readout(tv('atCursor', { t: UI.timeFormat.clock(run.times[i]) }), state(i)));
    }
    s.appendChild(hint(F.esc(tv(v.known === false ? 'startCalculated' : 'startIsGiven'))));
  }

  // whether a table of a tank holds points of the user: by its origin (auto, written by the program: a new tank or a
  // change of the section; false: typed). The points alone called a table of the user of 10 m² of section the one of a
  // new tank, and a change of the section replaced it (review of b26d626, item 9). A file without the mark: not the
  // points a new tank starts with (0 and its height, 10 m² of section, in m and m³: TK().newTank)
  function ownTable(tb) {
    if (!(tb && Array.isArray(tb.h) && tb.h.length)) return false;
    if (tb.auto === true || tb.auto === false) return !tb.auto;
    const auto = tb.h.length === 2 && tb.h[0] === 0 && tb.V[0] === 0 && tb.V[1] === 10 * tb.h[1] && tb.hUnit === 'm' && tb.vUnit === 'm³';
    return !auto;
  }
  // a table of volume by height with the bottom and the top of a constant section (m and m³)
  function tableFrom(tk) {
    try {
      const H = U.toSI(tk.height.value, tk.height.unit, 'length'), A = U.toSI(tk.area.value, tk.area.unit, 'area');
      if (H > 0 && A > 0) return { h: [0, +H.toPrecision(12)], V: [0, +(A * H).toPrecision(12)], hUnit: 'm', vUnit: 'm³', auto: true };
    } catch (e) { /* an incomplete section: the table of a new tank */ }
    return { h: [0, 10], V: [0, 100], hUnit: 'm', vUnit: 'm³', auto: true };
  }
  UI.tankSection = { tableFrom, ownTable };
})(window);
