// The time data of a junction in the inspector (§4, §5 and §10.4 of the specification of the time simulation): used or
// kept aside, the quantity its table drives (from the hook of its type), absolute or relative values, how the tables
// start (by the clock or after events, with the condition of each event), the tables of time × value, whether they
// repeat and how they go between points. A pump driven by its speed also says what it does when the table stops it.
// The section shows with the time simulation on, or when the junction has time data kept. Every change writes the time
// data that changed, field by field (one undo step).
(function (root) {
  const PumpIt = root.PumpIt;
  const UI = PumpIt.ui, M = PumpIt.model, U = PumpIt.units;
  const I = UI.inspector;
  const app = PumpIt.app;
  const F = UI.format;
  const { el } = UI.dom;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('time.data.' + key, params);
  const E = () => PumpIt.time.events;

  // the unit a new table or condition starts with, by the category of its values
  const DEFAULT_UNIT = {
    flow: 'm³/h', pressure: 'kgf/cm²(g)', dp: 'kgf/cm²', length: 'm', area: 'cm²', percent: '%', none: '', time: 'h',
    volume: 'm³', volFlow: 'm³/h', massFlow: 'kg/s', velocity: 'm/s', head: 'm',
  };
  // a flow of a gas over time is a mass or a normal volume (a volume at the conditions of the pipe changes with them)
  const gasFlow = (cat) => cat === 'flow' && M.isCompressible(app.eff());
  const unitFor = (cat, basis) => (basis === 'relative' ? '%' : gasFlow(cat) ? 'Nm³/h' : DEFAULT_UNIT[cat] ?? U.list(cat)[0]);
  // the column of values of a table: its category on the screen ('%' or 'none' have no choice of unit)
  const valueCat = (qt, basis) => (basis === 'relative' || qt.cat === 'percent' ? '%' : qt.cat);

  // conversions with the fluid of the model (a volume flow needs the density, a normal volume flow of a gas its normal
  // density, a gauge pressure the ambient pressure)
  function fluidCtx() {
    const sys = app.eff().system;
    const ctx = {};
    try { ctx.patm = U.toSI(sys.patm.value, sys.patm.unit, 'pressure'); } catch (e) { /* incomplete: none */ }
    try {
      if (M.isCompressible(app.eff())) ctx.rhoN = PumpIt.fluids.normalDensity(PumpIt.fluids.evaluateGas(sys).MW);
      else ctx.rho = PumpIt.fluids.evaluate(sys).rho;
    } catch (e) { /* incomplete: none */ }
    return ctx;
  }
  // the steady value of a quantity of junction j in a unit (100 for a relative table); NaN when it cannot be told
  function steadyIn(j, qt, unit) {
    const ctx = fluidCtx();
    try {
      const v = qt.steady(j, (x, cat) => U.toSI(x.value, x.unit, cat, ctx));
      if (unit === '%' && qt.cat !== 'percent') return 100;
      return +U.fromSI(v, unit === '%' ? '%' : unit, qt.cat === 'none' ? 'none' : qt.cat, ctx).toPrecision(12);
    } catch (e) { return NaN; }
  }

  // the steady value of the second column of a quantity (the temperature of the gas a boundary supplies), in the unit
  // of the temperature of the system (100 for a relative table); NaN when it cannot be told
  function steady2In(j, qt, basis) {
    if (basis === 'relative') return 100;
    const sys = app.eff().system, unit = (sys.fluidGas && sys.fluidGas.T && sys.fluidGas.T.unit) || 'K';
    try {
      const T = qt.second.steady(j, (x, cat) => U.toSI(x.value, x.unit, cat), { T: PumpIt.fluids.evaluateGas(sys).T });
      return +U.fromSI(T, unit, 'temperature').toPrecision(12);
    } catch (e) { return NaN; }
  }
  const tempUnit = () => { const T = app.eff().system.fluidGas && app.eff().system.fluidGas.T; return (T && T.unit) || 'K'; };

  // The tables of junction j with their values in the basis v ('absolute' or 'relative'), through SI as the calculation
  // reads a relative table (src/core/time/tables.js): % of the steady value in SI (an absolute pressure; a speed in % of
  // the nominal one is its own SI). null when the numbers cannot follow, without a steady value other than zero or with
  // a unit that does not convert: the caller then leaves the tables and the basis as they were.
  function rebase(j, qt, tables, v) {
    const ctx = fluidCtx(), cat = qt.cat === 'none' ? 'none' : qt.cat;
    const unit = unitFor(qt.cat, v);
    // (zero: the value of 0 %, the bottom of a reservoir for its level, as tables.js reads a relative table)
    let steady = NaN, zero = 0;
    try {
      const si = (x, c) => U.toSI(x.value, x.unit, c, ctx);
      steady = qt.steady(j, si);
      if (qt.zero) { const z = qt.zero(j, si); zero = Number.isFinite(z) ? z : 0; }
    } catch (e) { /* not known */ }
    if (!Number.isFinite(steady) || steady === zero) return null;
    const conv = (x, vUnit) => {
      const y = v === 'relative' ? ((U.toSI(x, vUnit, cat, ctx) - zero) / (steady - zero)) * 100 : U.fromSI(zero + (x / 100) * (steady - zero), unit, cat, ctx);
      if (!Number.isFinite(y)) throw new Error('not finite');
      // 15 digits: the binary noise goes (150 %, not 150.00000000000003), the number stays the one typed (12 digits made
      // 300 kPa(a) 299 999.9999996 Pa after a trip to relative and back, short of a limit of 300 kPa(a); item 70 of the
      // review of ba4ac5e). The cells show fewer
      return +y.toPrecision(15);
    };
    // The temperature of a second column: % of the absolute steady temperature, or a temperature. A column the panel
    // does not show follows too, hidden in the isothermal mode or switched off (item 71 of the review of ba4ac5e: 300 °C
    // left as such in a relative table read 300 % of 373.15 K, and a column switched off came back as 100 %); without the
    // steady temperature the basis does not change.
    const Tu = tempUnit(), K = (x, u) => U.toSI(x, u, 'temperature');
    let T0K = NaN;
    try { T0K = PumpIt.junctionTypes.shared.gasTemperature.steady(j, (x, c) => U.toSI(x.value, x.unit, c), { T: PumpIt.fluids.evaluateGas(app.eff().system).T }); } catch (e) { /* not known */ }
    const second = (tb, col, uKey) => {
      const xs = tb[col];
      if (!Array.isArray(xs) || xs.length !== tb.t.length || (tb[uKey] === '%') === (v === 'relative')) return;
      if (!(T0K > 0)) throw new Error('no steady temperature');
      tb[col] = v === 'relative' ? xs.map((x) => +((K(x, tb[uKey]) / T0K) * 100).toPrecision(15)) : xs.map((x) => +U.fromSI((x / 100) * T0K, Tu, 'temperature').toPrecision(15));
      tb[uKey] = v === 'relative' ? '%' : Tu;
    };
    try {
      return tables.map((tb0) => {
        const tb = M.clone(tb0);
        tb.v = tb0.v.map((x) => conv(x, tb0.vUnit));
        tb.vUnit = unit;
        second(tb, 'v2', 'v2Unit');
        second(tb, 'v2Off', 'v2UnitOff');
        return tb;
      });
    } catch (e) { return null; }
  }

  // The tables of data whose start becomes v: as many as the start needs (a copy of the last), and their times. A table
  // moved to start at zero after an event keeps where it started (origin, in seconds), and by the clock again it is back
  // there (item 37 of the review of f1e1e59: a trial of an event moved a closure at 6 s to 1 s); the origin stays through
  // an edit of the table (item 17 of the review of 3ceb0df: an opening typed and typed back dropped it, and the closure
  // came at 1 s), and in seconds (originS) it stays through a change of the unit of the times; origin, in the unit of
  // the times, is that of the versions before
  const originOf = (tb) => (Number.isFinite(tb.originS) ? tb.originS : Number.isFinite(tb.origin) ? U.toSI(tb.origin, tb.tUnit, 'time') : null);
  function retime(tables, v) {
    const ts = tables.map((tb) => M.clone(tb));
    while (ts.length && ts.length < (E().TABLES[v] || 1)) ts.push(M.clone(ts[ts.length - 1]));
    for (const tb of ts) {
      if (!Array.isArray(tb.t)) continue;
      const was = originOf(tb);
      if (v !== 'time' && tb.t.length && tb.t[0] !== 0) {
        const t0 = tb.t[0];
        tb.t = tb.t.map((x) => +(x - t0).toPrecision(15));
        tb.originS = U.toSI(t0, tb.tUnit, 'time') + (was === null ? 0 : was);
        delete tb.origin;
      }
      if (v === 'time' && was !== null) {
        const t0 = +U.fromSI(was, tb.tUnit, 'time').toPrecision(15);
        tb.t = tb.t.map((x) => +(x + t0).toPrecision(15));
        delete tb.origin; delete tb.originS;
      }
    }
    return ts;
  }
  // a table written from the point table over the table was: its origin stays (retime)
  const keepOrigin = (tb, was) => { const o = was ? originOf(was) : null; if (o !== null && tb.t.length) tb.originS = o; return tb; };

  // new time data: the first quantity of the junction, by the clock, its steady value held for an hour
  function newData(j, qt) {
    const unit = unitFor(qt.cat, 'absolute');
    const v = steadyIn(j, qt, unit);
    const x = Number.isFinite(v) ? v : 0;
    return { use: true, what: qt.what, basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1], v: [x, x], tUnit: 'h', vUnit: unit }], repeat: false, interp: 'linear' };
  }
  // a new condition: the time, from one hour on
  const newCondition = () => ({ q: 'time', op: '>=', value: { value: 1, unit: 'h' } });

  // An edit of the time data (path 'time', or 'surge' for the water hammer) of the object key: fn changes a copy of the
  // data as they are when the edit happens (the panel may still show those of before: a number typed and confirmed by
  // the click that made the edit), and only the fields that changed are written, each one an override of its own in a
  // scenario, so that the others follow the parent (review of f309c58, items 3 and 7). One undo step.
  function writeData(key, path, fn) {
    const o = app.effObj(key), d = o && o[path];
    if (!d || typeof d !== 'object') return;
    const next = M.clone(d);
    fn(next, o);
    // (a field that goes, as the tables of the trip of a pump, leaves data of another kind: written whole)
    const whole = Object.keys(d).some((f) => next[f] === undefined);
    const pairs = whole ? [[path, next]] : [];
    if (!whole) for (const f of Object.keys(next)) if (!M.deepEqual(d[f], next[f])) pairs.push([path + '.' + f, next[f]]);
    if (!pairs.length) return;
    // A scenario below with tables of its own keeps the quantity and the basis its numbers were typed in: the quantity
    // or the basis changed above made its level of 1 m a surface pressure of 50 % (the flow reversed), and its 40 % of
    // the steady opening an opening of 40 % (items 35 and 36 of the review of f1e1e59)
    // ... and the options its tables run with that the edit removes (the repetition and the interpolation, gone with
    // the tables of a speed when the parent chose a trip: the second cycle of the child ran at 100 % instead of its
    // 80 %, or its data failed the checklist; item 79 of the review of ba4ac5e)
    const m = app.model, sid = m.scenarios.current;
    const fields = ['what', 'basis'].filter((x) => !M.deepEqual(d[x], next[x])).concat(whole ? Object.keys(d).filter((x) => next[x] === undefined && x !== 'tables') : []);
    const tablesKey = key + '|' + path + '.tables';
    const ownTables = (id) => Object.keys((m.scenarios.list.find((x) => x.id === id) || {}).overrides || {}).some((k) => k === tablesKey || k.startsWith(tablesKey + '.'));
    // (and the tables of its own follow a start it takes from above, as the tables there do: an event, to zero, with
    // their origin; two events, a second table from its own; its tables at 5 and 6 s failed the checklist after the start
    // above became an event, and it ran with one table for two events; item 20 of the review of 3ceb0df). A scenario with
    // its own start keeps it and its tables
    const moved = !whole && !M.deepEqual(d.start, next.start);
    const desc = fields.length || moved ? M.descendants(m, sid).filter(ownTables) : [];
    const seen = (id) => { const lo = M.getObj(M.effective(m, id), key); return lo && lo[path] && typeof lo[path] === 'object' ? lo[path] : null; };
    const before = desc.map(seen);
    app.setVals(key, pairs);
    let kept = false;
    desc.forEach((id, n) => {
      const was = before[n], now = seen(id);
      if (!was || !now) return;
      for (const x of fields) if (!M.deepEqual(was[x], now[x])) { M.setField(m, id, key, path + '.' + x, M.clone(was[x])); kept = true; }
      if (moved && was.start !== now.start && Array.isArray(now.tables) && now.tables.length) {
        const tables = retime(now.tables, now.start);
        if (!M.deepEqual(tables, now.tables)) { M.setField(m, id, key, path + '.tables', tables); kept = true; }
      }
    });
    if (kept) app.changed();
  }
  // the values of the data of key (path 'time' or 'surge') in the basis v, the numbers of the tables following (rebase);
  // without the steady value they stay, and a message tells why. restore: the dot of the field, the basis of the parent
  // back the same way and then followed, in the same undo step (item 27 of the review of 3ceb0df: it put the basis back
  // alone, and a relative 40 % of an opening of 50 % became an opening of 40 %)
  function toBasis(key, path, qt, v, restore) {
    const o = app.effObj(key), d = o && o[path];
    if (!d || d.basis === v) { if (restore) app.clearOv(key, path + '.basis'); return; }
    let none = false;
    writeData(key, path, (n, lo) => {
      const tables = rebase(lo, qt, n.tables || [], v);
      if (!tables) { none = true; return; }
      n.tables = tables; n.basis = v;
    });
    if (none) { app.toast(t('time.data.basisNoSteady')); app.renderAll(); return; }
    if (restore) { M.clearOverride(app.model, app.model.scenarios.current, key, path + '.basis'); app.changed(); }
  }

  // whether the tables of data d still hold the steady value of their quantity qt (as new data start), so that another
  // quantity loses nothing the user typed; steady(j, qt, unit): the steady value in a unit. A second column switched off
  // and kept aside (v2Off) is typed content too: a pressure at its steady value went to the level and back without a
  // question, and the temperatures of 900 K kept aside came back as 300 K (item 9 of the review of 3ceb0df)
  function untouched(j, qt, d, steady) {
    if (!qt || qt.noTable || !Array.isArray(d.tables)) return true;
    return d.tables.every((tb) => {
      const x = d.basis === 'relative' ? 100 : steady(j, qt, tb.vUnit);
      return Number.isFinite(x) && (tb.v || []).every((v) => Math.abs(v - x) <= 1e-9 * Math.max(1, Math.abs(x))) && !PumpIt.time.tables.hasSecond(tb)
        && !(Array.isArray(tb.v2Off) && tb.v2Off.length);
    });
  }
  // the tables of data d for another quantity nq: the times kept, the values at its steady value (100 % in a relative
  // table)
  function freshTables(j, nq, d, steady, unitOf) {
    const unit = d.basis === 'relative' ? '%' : unitOf(nq.cat, 'absolute');
    const x = d.basis === 'relative' ? 100 : steady(j, nq, unit);
    return (d.tables || []).map((tb) => ({ t: tb.t.slice(), v: tb.t.map(() => (Number.isFinite(x) ? x : 0)), tUnit: tb.tUnit, vUnit: unit }));
  }
  // a change of the quantity of the data of key (path 'time' or 'surge') to nq: the trigger, its conditions, the
  // repetition and the interpolation stay; the tables start again at the steady value of nq, after a confirmation when
  // they hold values of the user (item 9 of the review of f309c58). build(next, o) completes the data for nq.
  // restore: the dot of the field, the quantity of the parent back the same way, and then followed (item 26 of the
  // review of 3ceb0df: it put the quantity back alone, and 50 % typed for a level drove the surface pressure to half),
  // in the same undo step
  function changeQuantity(key, path, qs, v, steady, build, restore) {
    const o = app.effObj(key), d = o && o[path];
    const nq = qs.find((x) => x.what === v);
    if (!d || !nq || d.what === v) { if (restore) app.clearOv(key, path + '.what'); return; }
    const follow = () => { if (restore) { M.clearOverride(app.model, app.model.scenarios.current, key, path + '.what'); app.changed(); } };
    const apply = () => { writeData(key, path, (n, lo) => build(n, lo, nq)); follow(); };
    const qt = qs.find((x) => x.what === d.what);
    if (untouched(o, qt, d, steady)) { apply(); return; }
    app.renderAll(); // the selector shows the quantity in use until the user confirms
    UI.dialogs.confirmBox(tx('whatTitle'), tx('whatDiscard', { what: tx('whats.' + d.what) }), tx('whatOk'), apply);
  }

  I.addSection('junction', (host, id) => {
    const key = 'j:' + id;
    const j = app.effObj(key);
    const def = j && PumpIt.junctionTypes.get(j.type);
    if (!def || !def.time || !def.time.quantities) return;
    const on = app.timeOn();
    const d = j.time && typeof j.time === 'object' ? j.time : null;
    if (!on && !d) return;
    const qs = def.time.quantities(j, PumpIt.time.inputs.regimeOf(app.eff()));
    const s = UI.forms.section(tx('title'), { info: tx('hint') });
    host.appendChild(s);
    if (!on) s.appendChild(UI.forms.hint(F.esc(tx('off'))));
    if (!qs.length) { s.appendChild(UI.forms.hint(F.esc(tx('noQuantity')))); return; }
    if (!d) {
      const b = el('button', { class: 'btn small', type: 'button' }, F.esc(tx('add')));
      // the junction as it is at the click: a level typed and confirmed by this click is the steady value (item 7)
      b.addEventListener('click', () => {
        const lj = app.effObj(key);
        const lq = lj && def.time.quantities(lj, PumpIt.time.inputs.regimeOf(app.eff()))[0];
        if (lq && !(lj.time && typeof lj.time === 'object')) app.setVal(key, 'time', newData(lj, lq));
      });
      s.appendChild(b);
      return;
    }
    const write = (fn) => writeData(key, 'time', fn);
    // The mark of a field names that field, and its dot restores that field: the dot of the start brought back the whole
    // data of the parent, with them the ordinates the scenario typed, and ordinates of its own marked the quantity, the
    // basis and the start as changed (item 73 of the review of ba4ac5e). Data of a scenario whose parent has none are its
    // own as a whole; the whole data come back by a command of their own.
    const sc = app.model.scenarios.list.find((x) => x.id === app.model.scenarios.current);
    const parentData = () => { const pd = sc && sc.parent ? M.effValue(app.model, sc.parent, key, 'time') : null; return pd && typeof pd === 'object' ? pd : null; };
    const inherits = !!parentData();
    const field = (label, ctl, opts, sub) => UI.forms.wrap(key, inherits && sub ? 'time.' + sub : 'time', label, ctl, opts);
    const select = (id2, options, value, onChange) => {
      const sel = el('select', { id: `td-${id}-${id2}` }, options.map(([v, l]) => F.option(v, l, String(v) === String(value))).join(''));
      sel.addEventListener('change', () => onChange(sel.value));
      return sel;
    };

    s.appendChild(UI.forms.chk(key, 'time.use', tx('use')));
    const qt = qs.find((x) => x.what === d.what) || null;
    // the quantity: its tables start again at its steady value (the numbers of a level are no pressure), the trigger
    // stays; tables the user typed go only after a confirmation (by the selector or by the dot of the field)
    const toQuantity = (n, lo, nq) => { n.what = nq.what; n.tables = freshTables(lo, nq, n, steadyIn, unitFor); };
    const restoreWhat = () => { const pd = parentData(); if (pd) changeQuantity(key, 'time', qs, pd.what, steadyIn, toQuantity, true); };
    s.appendChild(field(tx('what'), select('what', (qt ? [] : [[d.what, '—']]).concat(qs.map((x) => [x.what, tx('whats.' + x.what)])), d.what, (v) => {
      changeQuantity(key, 'time', qs, v, steadyIn, toQuantity);
    }), inherits ? { restore: restoreWhat } : {}, 'what'));
    if (!qt) { s.appendChild(UI.forms.hint(F.esc(tx('whatGone')))); return; }
    // absolute or relative values: the numbers of the tables follow, when the steady value is known (by the selector or
    // by the dot of the field)
    s.appendChild(field(tx('basis'), select('basis', PumpIt.time.inputs.BASES.map((b) => [b, tx('bases.' + b)]), d.basis, (v) => toBasis(key, 'time', qt, v)),
      Object.assign({ info: tx('basisHint') }, inherits ? { restore: () => { const pd = parentData(); if (pd) toBasis(key, 'time', qt, pd.basis, true); } } : {}), 'basis'));
    // how the tables start: the conditions and the tables the trigger needs are added
    const startAt = (n, v) => {
      n.start = v;
      n.when = n.when || [];
      while (n.when.length < E().EVENTS[v]) n.when.push(newCondition());
      n.tables = retime(n.tables || [], v);
    };
    // the start of the parent back, with its conditions and its named event; the tables of the scenario stay its own
    const restoreStart = () => write((n) => {
      const pd = parentData();
      if (!pd) return;
      startAt(n, pd.start);
      n.when = M.clone(pd.when || []);
      if (typeof pd.combined === 'string') n.combined = pd.combined;
    });
    s.appendChild(field(tx('start'), select('start', E().STARTS.map((x) => [x, tx('starts.' + x)]), d.start, (v) => write((n) => startAt(n, v))),
      Object.assign({ info: tx('startHint') }, inherits ? { paths: ['time.start', 'time.when', 'time.combined'], restore: restoreStart } : {}), 'start'));
    // after an event, a table starts at its first point or where it takes the value in use (item 5 of D.10)
    if (d.start !== 'time') s.appendChild(field(tx('resume'), select('resume', PumpIt.time.inputs.RESUMES.map((x) => [x, tx('resumes.' + x)]), d.resume || 'start', (v) => write((n) => { n.resume = v; })), { info: tx('resumeHint') }, 'resume'));
    const nE = E().EVENTS[d.start] || 0, nT = E().TABLES[d.start] || 1;
    const liveWhen = (e) => () => { const lo = app.effObj(key); return lo && lo.time && (lo.time.when || [])[e]; };
    for (let e = 0; e < nE; e++) s.appendChild(conditionBlock(`td-${id}-e${e}`, tx('event', { n: e + 1 }), (d.when || [])[e] || newCondition(), (c) => write((n) => { n.when = n.when || []; n.when[e] = c; }), liveWhen(e)));
    // the temperature of the gas a boundary supplies, a second column of its tables (item 3 of D.10): on, every table gets
    // it, at the steady temperature; off, the steady temperature applies
    const second = qt.second && d.tables.slice(0, nT).every((tb) => PumpIt.time.tables.hasSecond(tb));
    if (qt.second) {
      const c = el('input', { type: 'checkbox', id: `td-${id}-second` });
      c.checked = second;
      c.addEventListener('change', () => write((n, lo) => {
        for (const tb of n.tables || []) {
          // off, the temperatures are kept aside (the calculation reads none) and on again they come back while the
          // times and the basis are those they were typed for (item 38 of the review of f1e1e59: they were all the
          // steady temperature again, and the flow at the outlet more than doubled)
          const back = Array.isArray(tb.v2Off) && tb.v2Off.length === tb.t.length && (tb.v2UnitOff === '%') === (n.basis === 'relative');
          if (c.checked) {
            if (back) { tb.v2 = tb.v2Off; tb.v2Unit = tb.v2UnitOff; }
            else { const T0 = steady2In(lo, qt, n.basis); tb.v2 = tb.t.map(() => (Number.isFinite(T0) ? T0 : 0)); tb.v2Unit = n.basis === 'relative' ? '%' : tempUnit(); }
            delete tb.v2Off; delete tb.v2UnitOff;
          } else {
            if (PumpIt.time.tables.hasSecond(tb)) { tb.v2Off = tb.v2; tb.v2UnitOff = tb.v2Unit; }
            delete tb.v2; delete tb.v2Unit;
          }
        }
      }));
      s.appendChild(UI.forms.wrap(key, 'time', tx('secondT'), c, { check: true, info: tx('secondTHint'), derived: inherits }));
    }
    // a combined event: one of the named events of the model (the system window holds them)
    if (d.start === 'combined') {
      const names = (app.eff().events || []).map((x) => x.name).filter((x) => typeof x === 'string' && x);
      if (!names.length) s.appendChild(UI.forms.hint(F.esc(tx('combinedNone'))));
      else s.appendChild(field(tx('combined'), select('combined', (names.includes(d.combined) ? [] : [['', '—']]).concat(names.map((x) => [x, x])), d.combined || '', (v) => write((n) => { n.combined = v; })), {}, 'combined'));
    }
    for (let i = 0; i < nT && i < d.tables.length; i++) {
      const tb = d.tables[i];
      const box = el('div', { class: 'td-block' });
      box.appendChild(el('div', { class: 'td-title' }, F.esc(nT > 1 ? tx('tableOf', { n: i + 1 }) : tx('table'))));
      const rel = d.basis === 'relative';
      box.appendChild(UI.pointTable.build({
        id: `td-${id}-t${i}`,
        x: { label: tx('time'), cat: 'time', unit: tb.tUnit },
        y: { label: tx('whats.' + d.what), cat: valueCat(qt, d.basis) === '%' ? '%' : qt.cat, unit: tb.vUnit, only: gasFlow(qt.cat) ? (u) => !U.isVolumetric(u) : undefined },
        y2: second ? { label: tx('whats.T'), cat: rel ? '%' : 'temperature', unit: tb.v2Unit } : undefined,
        xs: tb.t, ys: tb.v, ys2: second ? tb.v2 : undefined, steps: d.interp === 'step',
        onChange: (x) => write((n) => {
          const was = n.tables[i];
          n.tables[i] = keepOrigin({ t: x.xs, v: x.ys, tUnit: x.xUnit, vUnit: rel || qt.cat === 'percent' ? '%' : x.yUnit }, was);
          if (second) Object.assign(n.tables[i], { v2: x.ys2, v2Unit: rel ? '%' : x.y2Unit });
          // a second column not shown (switched off, or hidden in a regime without it, as the temperature of an
          // isothermal gas) stays with its rows: an edit of the pressure in the isothermal mode dropped the temperatures
          // and the source supplied the steady one back in the adiabatic mode (item 6 of the review of ba4ac5e). A row
          // keeps its value by its place while the rows are as many, else by its time (a new time takes that of the row
          // before it)
          // (and a change of the unit of the times keeps it: the times of before in the new unit; it dropped the column,
          // item 71 of the review of ba4ac5e)
          if (!second && was) {
            let tOld = was.t || [];
            try { if (was.tUnit !== x.xUnit) tOld = tOld.map((tt) => U.fromSI(U.toSI(tt, was.tUnit, 'time'), x.xUnit, 'time')); } catch (e) { tOld = []; }
            // A row added or removed: each row keeps its own value by its time and, among the rows of one time (a jump),
            // by its order there; a new time takes the value of the row before it. (By the time alone both rows of a
            // jump at 2 s took the value after it, and the heating came a second early; item 75 of the review of
            // ba4ac5e.)
            const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
            const rowsOf = (col) => {
              if (!Array.isArray(col) || col.length !== tOld.length) return null;
              if (x.xs.length === col.length) return col.slice();
              // a row removed by its button: that row goes (by the times, the second row of a jump at 2 s kept the value
              // of the first, and a heating to 900 K came a second late; item 10 of the review of 3ceb0df)
              if (x.op && Number.isInteger(x.op.removed) && x.xs.length === col.length - 1 && x.op.removed < col.length) {
                const c = col.slice();
                c.splice(x.op.removed, 1);
                return c;
              }
              const taken = tOld.map(() => false);
              return x.xs.map((tt) => {
                for (let r = 0; r < tOld.length; r++) if (!taken[r] && near(tOld[r], tt)) { taken[r] = true; return col[r]; }
                let k = 0;
                for (let r = 0; r < tOld.length; r++) if (tOld[r] <= tt + 1e-9 * Math.max(1, Math.abs(tt))) k = r;
                return col[k];
              });
            };
            const v2 = rowsOf(was.v2), off = rowsOf(was.v2Off);
            if (v2) Object.assign(n.tables[i], { v2, v2Unit: was.v2Unit });
            if (off) Object.assign(n.tables[i], { v2Off: off, v2UnitOff: was.v2UnitOff });
          }
        }),
      }));
      s.appendChild(box);
    }
    s.appendChild(UI.forms.chk(key, 'time.repeat', tx('repeat')));
    s.appendChild(UI.forms.sel(key, 'time.interp', tx('interp'), PumpIt.time.inputs.INTERP.map((x) => [x, tx('interps.' + x)])));
    // a pump stopped by its table: blocked or with the flow going through
    if (d.what === 'speed' || d.what === 'ratio') s.appendChild(UI.forms.sel(key, 'stopMode', tx('stopMode'), [['closed', tx('stopModes.closed')], ['open', tx('stopModes.open')]], { info: tx('stopModeHint') }));
    const rm = el('button', { class: 'btn small', type: 'button' }, F.esc(tx('remove')));
    rm.addEventListener('click', () => app.setVal(key, 'time', null));
    const row = el('div', { class: 'btn-row' });
    row.appendChild(rm);
    if (inherits && app.isOv(key, 'time')) {
      const back = el('button', { class: 'btn small', type: 'button', id: `td-${id}-inherit` }, F.esc(tx('inheritAll')));
      back.addEventListener('click', () => app.clearOv(key, 'time'));
      row.appendChild(back);
    }
    s.appendChild(row);
  });

  // ------------------------------------------------------------ the condition of an event (pfx: the start of the ids of
  // its fields; title: the title of its block, none when empty)
  // the name of a quantity of a condition: the head of a pump is, in the compressible mode, the isentropic head of a compressor
  const qLabel = (k, eff) => tx('cond.qs.' + (k === 'pumpHead' && eff && M.isCompressible(eff) ? 'pumpHeadGas' : k));
  const OP_LABEL = { '>': '>', '>=': '≥', '<': '<', '<=': '≤', '=': '=', '!=': '≠' };
  // live(): the condition as it is when a control changes (the panel may show the one of before: a number typed and
  // confirmed by the click on another control of the block), which every change starts from (item 16 of the review of
  // f309c58); without it, c
  function conditionBlock(pfx, title, c, onChange, live) {
    const eff = app.eff();
    const cur = () => M.clone((live && live()) || c);
    const Q = E().QUANTITIES;
    const box = el('div', { class: 'td-block' });
    if (title) box.appendChild(el('div', { class: 'td-title' }, F.esc(title)));
    const lab = (txt, ctl) => { const f = el('div', { class: 'field' }); const l = el('label', { for: ctl.id }); l.textContent = txt; const cc = el('div', { class: 'ctl' }); cc.appendChild(ctl); f.append(l, cc); return f; };
    const select = (suffix, options, value, fn) => {
      const s = el('select', { id: `${pfx}-${suffix}` }, options.map(([v, l]) => F.option(v, l, String(v) === String(value))).join(''));
      s.addEventListener('change', () => fn(s.value));
      return s;
    };
    const q = Q[c.q] || Q.time;
    // the objects where the quantity can be read
    const objects = () => {
      if (!q.at) return [];
      const list = eff.pipes.map((p) => ['p:' + p.id, `P${p.id}${p.name ? ' ' + p.name : ''}`]).concat(eff.junctions.map((j) => ['j:' + j.id, `J${j.id}${j.name ? ' ' + j.name : ''}`]));
      return list.filter(([k]) => { const ob = E().objectOf(eff, k); return ob && E().fits(q.at, ob); });
    };
    // a change of the quantity starts the rest of the condition again
    const fresh = (qn) => {
      const nq = Q[qn];
      const obs = nq.at ? objectsFor(nq) : [];
      const obj = nq.at ? (obs.find(([k]) => k === c.obj) || obs[0] || [undefined])[0] : undefined;
      const n = { q: qn, op: nq.at === 'state' ? '=' : '>=' };
      if (obj) n.obj = obj;
      if (E().needsEnd(nq.at)) n.end = c.end === 'out' ? 'out' : 'in';
      if (nq.at === 'state') { const ob = obj && E().objectOf(eff, obj); n.value = ob && ob.def.time.states ? ob.def.time.states[0] : ''; }
      else n.value = { value: 0, unit: unitFor(nq.cat, 'absolute') };
      return n;
    };
    const objectsFor = (nq) => eff.pipes.map((p) => ['p:' + p.id]).concat(eff.junctions.map((j) => ['j:' + j.id]))
      .filter(([k]) => { const ob = E().objectOf(eff, k); return ob && E().fits(nq.at, ob); });
    // only the quantities of the regime of the model; a stored one outside it (a grade line of a gas) shows as '—'
    const qs = Object.keys(Q).filter((k) => E().inRegime(k, eff)).map((k) => [k, qLabel(k, eff)]);
    box.appendChild(lab(tx('cond.q'), select('q', (qs.some(([k]) => k === c.q) ? [] : [['', '—']]).concat(qs), qs.some(([k]) => k === c.q) ? c.q : '', (v) => { if (v) onChange(fresh(v)); })));
    if (q.at) {
      const obs = objects();
      box.appendChild(lab(tx('cond.obj'), select('obj', (obs.some(([k]) => k === c.obj) ? [] : [['', '—']]).concat(obs), c.obj || '', (v) => {
        const n = Object.assign(cur(), { obj: v || undefined });
        if (q.at === 'state') { const ob = E().objectOf(eff, v); n.value = ob && ob.def.time.states.includes(n.value) ? n.value : ob ? ob.def.time.states[0] : ''; }
        onChange(n);
      })));
      if (E().needsEnd(q.at)) box.appendChild(lab(tx('cond.end'), select('end', [['in', tx('cond.ends.in')], ['out', tx('cond.ends.out')]], c.end, (v) => onChange(Object.assign(cur(), { end: v })))));
      // the difference to the same quantity of a second object (a pressure difference takes a unit of its own)
      if (E().canDiffer(c.q)) {
        box.appendChild(lab(tx('cond.diff'), select('obj2', [['', tx('cond.noDiff')]].concat(E().hasSecond(c) && !obs.some(([k]) => k === c.obj2) ? [['?', '—']] : [], obs), E().hasSecond(c) && !obs.some(([k]) => k === c.obj2) ? '?' : c.obj2 || '', (v) => {
          if (v === '?') return;
          const n = cur();
          if (v) { n.obj2 = v; if (E().needsEnd(q.at)) n.end2 = n.end2 === 'out' ? 'out' : 'in'; } else { delete n.obj2; delete n.end2; }
          const cat = E().valueCat(n);
          // a limit of another category (a pressure and a difference of pressures): the one of before is kept aside
          // (alt), and back to its category it comes back as it was (250 kPa(a) came back as 250 kgf/cm²(g); item 7 of
          // the review of ba4ac5e)
          if (n.value && typeof n.value === 'object' && !PumpIt.units.has(cat, n.value.unit)) {
            const alt = n.alt && typeof n.alt === 'object' && PumpIt.units.has(cat, n.alt.unit) ? n.alt : null;
            n.alt = n.value;
            n.value = alt || { value: n.value.value, unit: unitFor(cat, 'absolute') };
          }
          onChange(n);
        })));
        if (c.obj2 && E().needsEnd(q.at)) box.appendChild(lab(tx('cond.end2'), select('end2', [['in', tx('cond.ends.in')], ['out', tx('cond.ends.out')]], c.end2, (v) => onChange(Object.assign(cur(), { end2: v })))));
      }
    }
    const ops = q.at === 'state' ? E().STATE_OPS : E().NUMERIC_OPS;
    box.appendChild(lab(tx('cond.op'), select('op', ops.map((o) => [o, OP_LABEL[o]]), c.op, (v) => onChange(Object.assign(cur(), { op: v })))));
    if (q.at === 'state') {
      const ob = c.obj && E().objectOf(eff, c.obj);
      const states = ob && ob.def && ob.def.time && ob.def.time.states ? ob.def.time.states : [];
      box.appendChild(lab(tx('cond.value'), select('state', states.map((x) => [x, tx('cond.states.' + x)]), c.value, (v) => onChange(Object.assign(cur(), { value: v })))));
    } else {
      const vcat = E().valueCat(c);
      const v = c.value && typeof c.value === 'object' ? c.value : { value: NaN, unit: unitFor(vcat, 'absolute') };
      const inp = el('input', { type: 'text', inputmode: 'decimal', id: `${pfx}-v`, autocomplete: 'off' });
      inp.value = F.inputStr(v.value);
      let us = null;
      inp.addEventListener('change', () => { if (PumpIt.ui.forms.badNumber(inp)) return; const n = F.parseNum(inp.value); onChange(Object.assign(cur(), { value: { value: Number.isFinite(n) ? n : null, unit: us ? us.value : v.unit } })); });
      const f = lab(tx('cond.value'), inp);
      if (vcat !== 'none' && vcat !== 'percent') {
        const label = tx('cond.value');
        us = el('select', { class: 'unit', id: `${pfx}-u`, 'aria-label': t('inspector.fields.unitOf', { label }) }, UI.forms.unitOptions(vcat, v.unit));
        // the number in the field, which a click on the selector may have just confirmed (as forms.qty)
        us.addEventListener('change', () => {
          if (PumpIt.ui.forms.badNumber(inp)) { us.value = v.unit; return; }
          const n = F.parseNum(inp.value);
          onChange(Object.assign(cur(), { value: { value: Number.isFinite(n) ? n : null, unit: us.value } }));
        });
        f.querySelector('.ctl').appendChild(us);
      } else if (vcat === 'percent') f.querySelector('.ctl').appendChild(el('span', { class: 'muted small', style: 'align-self:center;padding:0 2px' }, '%'));
      box.appendChild(f);
    }
    return box;
  }

  // ------------------------------------------------------------ the model data view: the time data and the tanks
  const objLabel = (eff, key) => { const o = M.getObj(eff, key); return o ? (key[0] === 'p' ? 'P' : 'J') + o.id : key || '—'; };
  function conditionText(c, eff) {
    const Q = E().QUANTITIES[c && c.q];
    if (!Q) return '—';
    const parts = [qLabel(c.q, eff)];
    if (Q.at) parts.push(objLabel(eff, c.obj));
    if (c.end && E().needsEnd(Q.at)) parts.push(tx('cond.ends.' + c.end));
    if (E().hasSecond(c)) parts.push('− ' + objLabel(eff, c.obj2) + (c.end2 && E().needsEnd(Q.at) ? ' ' + tx('cond.ends.' + c.end2) : ''));
    const v = Q.at === 'state' ? tx('cond.states.' + c.value) : c.value && Number.isFinite(c.value.value) ? `${F.fmt(c.value.value, 5)} ${F.unit(c.value.unit)}`.trim() : '—';
    return `${parts.join(' ')} ${OP_LABEL[c.op] || '?'} ${v}`;
  }
  function modelData(eff) {
    const q = (v) => (v && Number.isFinite(v.value) ? `${F.fmt(v.value, 5)} ${F.unit(v.unit)}`.trim() : '—');
    const timed = eff.junctions.filter((j) => j.time && typeof j.time === 'object' && PumpIt.junctionTypes.get(j.type).time);
    // the finite tanks of a liquid, or the finite vessels of a gas
    const gas = M.isCompressible(eff);
    const tanks = gas ? [] : eff.junctions.filter((j) => PumpIt.time.tanks.isFinite(j));
    const vessels = gas ? eff.junctions.filter((j) => PumpIt.time.vessels.isFinite(j)) : [];
    if (!timed.length && !tanks.length && !vessels.length) return '';
    const off = eff.solution.time && eff.solution.time.on ? '' : ` <span class="muted small">${F.esc(t('time.modelData.off'))}</span>`;
    let html = '';
    if (timed.length) {
      const rows = timed.map((j) => {
        const d = j.time;
        const nT = E().TABLES[d.start] || 1, nE = E().EVENTS[d.start] || 0;
        const when = d.start === 'combined' ? d.combined || '—' : (d.when || []).slice(0, nE).map((c) => conditionText(c, eff)).join(' · ');
        const pts = (d.tables || []).slice(0, nT).map((tb) => (tb && tb.t ? tb.t.length : 0)).join(' · ');
        return `<tr data-key="j:${j.id}"><td class="txt num">${F.objId('J' + j.id)}</td><td class="txt">${F.esc(j.name)}</td><td class="txt">${F.esc(M.JT[j.type].label)}</td><td class="txt">${d.use ? '✓' : '—'}</td>
          <td class="txt">${F.esc(tx('whats.' + d.what))}</td><td class="txt">${F.esc(tx('bases.' + d.basis))}</td><td class="txt">${F.esc(tx('starts.' + d.start))}${when ? ': ' + F.esc(when) : ''}</td>
          <td class="num">${F.esc(pts)}</td><td class="txt">${d.repeat ? '✓' : '—'}</td><td class="txt">${F.esc(tx('interps.' + d.interp))}</td></tr>`;
      }).join('');
      const th = ['junction', 'name', 'type', 'use', 'what', 'basis', 'start', 'points', 'repeat', 'interp'].map((k) => `<th class="${k === 'points' ? '' : 'txt'}">${F.esc(t('time.modelData.col.' + k))}</th>`).join('');
      html += `<div class="card"><div class="card-head"><h3>${F.esc(tx('title'))}${off}</h3></div><div class="table-scroll"><table class="grid objects"><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
    }
    if (tanks.length) {
      const rows = tanks.map((j) => {
        const tk = j.tank, cyl = tk.shape === 'horizontalCylinder';
        const sec = tk.shape === 'table' ? t('time.modelData.tablePoints', { n: tk.table && tk.table.h ? tk.table.h.length : 0 })
          : cyl ? `${t('time.tank.shapes.horizontalCylinder')} ${q(tk.diameter)} × ${q(tk.length)}` : q(tk.area);
        // a level unknown at the start: a dash
        const level = PumpIt.time.tanks.knownOf(tk).level ? q(j.liquidElev) : '—';
        return `<tr data-key="j:${j.id}"><td class="txt num">${F.objId('J' + j.id)}</td><td class="txt">${F.esc(j.name)}</td><td class="txt">${F.esc(t('time.tank.models.' + tk.model))}</td><td class="num">${F.esc(q(tk.bottom))}</td><td class="num">${F.esc(q(cyl ? tk.diameter : tk.height))}</td><td class="txt">${F.esc(sec)}</td><td class="num">${F.esc(level)}</td></tr>`;
      }).join('');
      const th = ['junction', 'name', 'model', 'bottom', 'height', 'section', 'level'].map((k) => `<th class="${['bottom', 'height', 'level'].includes(k) ? '' : 'txt'}">${F.esc(t('time.modelData.col.' + k))}</th>`).join('');
      html += `<div class="card"><div class="card-head"><h3>${F.esc(t('time.modelData.tanks'))}${off}</h3></div><div class="table-scroll"><table class="grid objects"><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
    }
    if (vessels.length) {
      const rows = vessels.map((j) => `<tr data-key="j:${j.id}"><td class="txt num">${F.objId('J' + j.id)}</td><td class="txt">${F.esc(j.name)}</td><td class="num">${F.esc(q(j.vessel.volume))}</td><td class="num">${F.esc(q(j.surfP))}</td></tr>`).join('');
      const th = [['junction', 'txt'], ['name', 'txt'], ['volume', ''], ['level', '']].map(([k, c]) => `<th class="${c}">${F.esc(k === 'level' ? t('time.vessel.start') : t('time.modelData.col.' + k))}</th>`).join('');
      html += `<div class="card"><div class="card-head"><h3>${F.esc(t('time.modelData.vessels'))}${off}</h3></div><div class="table-scroll"><table class="grid objects"><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
    }
    return html;
  }

  UI.timeData = { newData, newCondition, DEFAULT_UNIT, modelData, conditionText, conditionBlock, rebase, writeData, untouched, freshTables, changeQuantity, toBasis, retime, keepOrigin };
})(window);
