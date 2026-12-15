// The named events of the model in the system window (§5.4 of the specification of the time simulation): each one is a
// condition, or several events joined by and, or or not. They belong to the model, the same in every scenario, and a
// junction starts its table with one of them ("Combined event"). A new name is carried to the events and the junctions
// that use the old one.
(function (root) {
  const PumpIt = root.PumpIt;
  const UI = PumpIt.ui, M = PumpIt.model;
  const app = PumpIt.app;
  const F = UI.format;
  const { el } = UI.dom;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('time.system.events.' + key, params);
  const JOINS = () => PumpIt.time.events.JOINS;

  // the events of the model become the list given (one undo step, a new calculation); snap: the model before as JSON,
  // when the caller changed the model already (a new name carried to the junctions and the scenarios)
  app.setEvents = (list, snap) => {
    app.pushUndo(snap);
    app.model.events = list;
    app.changed();
  };

  // a name changed from a to b: in the events that join it and in the data of the junctions that start with one (their
  // time data, and their water hammer data when the model has them), in every scenario
  const DATA = ['time', 'surge'];
  function rename(list, a, b) {
    for (const e of list) if (Array.isArray(e.of)) e.of = e.of.map((n) => (n === a ? b : n));
    const fix = (d) => { if (d && typeof d === 'object' && d.combined === a) d.combined = b; };
    for (const j of app.model.junctions) for (const f of DATA) fix(j[f]);
    for (const s of app.model.scenarios.list) {
      for (const k of Object.keys(s.overrides)) {
        const f = k.slice(k.indexOf('|') + 1);
        if (DATA.includes(f)) fix(s.overrides[k]);
        else if (DATA.some((x) => f === x + '.combined') && s.overrides[k] === a) s.overrides[k] = b;
      }
    }
  }

  // A name the junctions of any scenario start with (combined), or an event joins: a new event never takes it, so it
  // cannot start a table that waited for an event removed (item 10 of the review of f309c58)
  function referenced(list, name) {
    if (list.some((e) => Array.isArray(e.of) && e.of.includes(name))) return true;
    const uses = (d) => !!d && typeof d === 'object' && d.combined === name;
    if (app.model.junctions.some((j) => DATA.some((f) => uses(j[f])))) return true;
    return app.model.scenarios.list.some((s) => Object.keys(s.overrides).some((k) => {
      const f = k.slice(k.indexOf('|') + 1);
      return DATA.includes(f) ? uses(s.overrides[k]) : DATA.some((x) => f === x + '.combined') && s.overrides[k] === name;
    }));
  }

  function section() {
    const s = UI.forms.section(tx('title'), { info: tx('hint') });
    const list = (app.model.events || []).map((e) => M.clone(e));
    const save = () => app.setEvents(list);
    list.forEach((e, i) => {
      const box = el('div', { class: 'td-block te-event' });
      const field = (label, ctl) => { const f = el('div', { class: 'field' }); const l = el('label', { for: ctl.id }); l.textContent = label; const c = el('div', { class: 'ctl' }); c.appendChild(ctl); f.append(l, c); return f; };
      // its name: unique, not empty
      const name = el('input', { type: 'text', id: `te-${i}-name`, autocomplete: 'off' });
      name.value = e.name || '';
      name.addEventListener('change', () => {
        const v = name.value.trim();
        if (!v || list.some((x, k) => k !== i && x.name === v)) { name.value = e.name || ''; return; }
        // the name, the list and the references to it in the junctions and the scenarios: one edit, one undo step
        const snap = JSON.stringify(app.model);
        if (e.name && e.name !== v) rename(list, e.name, v);
        e.name = v;
        app.setEvents(list, snap);
      });
      box.appendChild(field(tx('name'), name));
      // a condition or a join of other events
      const kind = el('select', { id: `te-${i}-kind` }, ['cond'].concat(JOINS()).map((k) => F.option(k, tx('kinds.' + k), (e.op || 'cond') === k)).join(''));
      kind.addEventListener('change', () => {
        // the condition and the events joined are both kept, only the kind in use counts (the condition of 1 s came back
        // as the new condition of 1 h after a trial of a join; item 1 of the review of ba4ac5e)
        if (kind.value === 'cond') { delete e.op; e.cond = e.cond || UI.timeData.newCondition(); }
        else { e.op = kind.value; e.of = Array.isArray(e.of) ? e.of : []; }
        save();
      });
      box.appendChild(field(tx('kind'), kind));
      if (!e.op) box.appendChild(UI.timeData.conditionBlock(`te-${i}`, '', e.cond || UI.timeData.newCondition(), (c) => { e.cond = c; save(); }, () => e.cond));
      else {
        // the events it joins: every other one, ticked
        const others = list.filter((x, k) => k !== i && x.name);
        const g = el('div', { class: 'te-of', role: 'group', 'aria-label': tx('of') });
        g.appendChild(el('div', { class: 'td-title' }, F.esc(tx('of'))));
        others.forEach((x, k) => {
          const id = `te-${i}-of-${k}`;
          const c = el('input', { type: 'checkbox', id });
          c.checked = (e.of || []).includes(x.name);
          c.addEventListener('change', () => { e.of = list.filter((y) => y.name && y !== e && (y === x ? c.checked : (e.of || []).includes(y.name))).map((y) => y.name); save(); });
          const l = el('label', { for: id });
          l.textContent = x.name;
          const row = el('div', { class: 'check' });
          row.append(c, l);
          g.appendChild(row);
        });
        box.appendChild(g);
      }
      const rm = el('button', { class: 'btn small', type: 'button' }, F.esc(tx('remove')));
      // the event and every reference to it: the events that joined it leave it out, the junctions that started with it
      // wait for no event (their checklist asks for one); one undo step
      const remove = () => {
        const snap = JSON.stringify(app.model);
        list.splice(list.indexOf(e), 1);
        if (e.name) rename(list, e.name, '');
        for (const x of list) if (Array.isArray(x.of)) x.of = x.of.filter((n) => n !== '');
        app.setEvents(list, snap);
      };
      // an event that is a term of a group: the group fires on its other terms once it goes, so the removal asks first,
      // naming the groups (a lock of three terms lost one in silence and fired 9 s early; review of ba4ac5e, TODO)
      rm.addEventListener('click', () => {
        const groups = e.name ? list.filter((x) => x !== e && Array.isArray(x.of) && x.of.includes(e.name)).map((x) => x.name) : [];
        if (!groups.length) { remove(); return; }
        UI.dialogs.confirmBox(tx('remove'), tx('removeTerm', { name: e.name, groups: groups.join(', ') }), tx('removeOk'), remove);
      });
      const row = el('div', { class: 'btn-row' });
      row.appendChild(rm);
      box.appendChild(row);
      s.appendChild(box);
    });
    const add = el('button', { class: 'btn small', type: 'button' }, F.esc(tx('add')));
    add.addEventListener('click', () => {
      let n = list.length + 1;
      while (list.some((x) => x.name === tx('newName', { n })) || referenced(list, tx('newName', { n }))) n++;
      list.push({ name: tx('newName', { n }), cond: UI.timeData.newCondition() });
      save();
    });
    const row = el('div', { class: 'btn-row' });
    row.appendChild(add);
    s.appendChild(row);
    return s;
  }

  UI.timeEvents = { section };
})(window);
