// Per-pipe losses of a single-node junction: K leaving to and arriving from each pipe and, where the junction
// type allows it (reservoir), where each pipe connects: at an elevation or at a depth below the liquid surface.
(function (root) {
  const PumpIt = root.PumpIt;
  const M = PumpIt.model, U = PumpIt.units, UI = PumpIt.ui;
  const F = UI.format;
  const { el, section, hint, wrap, idOf } = UI.forms;
  const NC = UI.numCell;
  const app = PumpIt.app;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('inspector.pipeLosses.' + key, params);

  const fin = (x) => x && Number.isFinite(x.value);
  const toM = (x) => U.toSI(x.value, x.unit, 'length');
  // a length (m) in the unit u, without the noise of the arithmetic
  const inUnit = (m, u) => +U.fromSI(m, u, 'length').toPrecision(12);

  function build(key, j) {
    const s = section(tx('title'), { info: tx('hint') });
    const pipes = M.pipesAt(app.model, j.id);
    if (!pipes.length) { s.appendChild(hint(tx('noPipes'))); return s; }
    const conn = UI.junctionTypes.get(j.type).connectionElevation ? connections(key, j, pipes, s) : null;
    const table = el('table', { class: 'mini-table' });
    table.innerHTML = `<thead><tr><th>${tx('pipe')}</th><th title="${tx('kOutTitle')}">${tx('kOut')}</th><th title="${tx('kInTitle')}">${tx('kIn')}</th>${conn ? `<th>${F.esc(conn.head)}</th>` : ''}</tr></thead>`;
    const tb = el('tbody');
    // a text that is not a number stays in its cell, with its message under the table, and the loss keeps its value
    const errs = NC.errors();
    for (const p of pipes) {
      const cur = (j.pipeK && j.pipeK[p.id]) || {};
      const path = 'pipeK.' + p.id;
      // field by field, so that a scenario keeps inheriting the fields it does not change, also in a row it fills first
      // (a field missing in a row is no loss, or the bottom)
      const write = (patch) => app.setVals(key, Object.entries(patch).map(([f, v]) => [path + '.' + f, v]));
      const tr = el('tr');
      const td0 = el('td', {}, `<span class="num">P${p.id}</span>`);
      const mk = (field, aria) => {
        const i = NC.input({
          id: `pk-${j.id}-${p.id}-${field}`, aria, value: cur[field] ?? 0, errs, check: (n) => (n >= 0 ? '' : tx('kNegative')),
          where: NC.where('P' + p.id, tx(field)), onCommit: (n) => write({ [field]: n }),
        });
        const td = el('td'); td.appendChild(i); return td;
      };
      tr.append(td0, mk('kOut', tx('kOutAria', { id: p.id })), mk('kIn', tx('kInAria', { id: p.id })));
      if (conn) tr.appendChild(conn.cell(p, cur, write, errs));
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    s.append(table, errs);
    // a static imposed pressure is that of the end of its pipe: the calculation leaves these K values out
    const def = PumpIt.junctionTypes.get(j.type);
    if (def && def.atPipeEnd && def.atPipeEnd(j)) s.appendChild(hint(tx('atPipeEnd')));
    // a pipe of a tank of liquid without a K in: below the surface it gives its kinetic energy back to the tank, above
    // it the liquid falls freely and loses it, so the flow changes where the surface reaches the connection (T-09: an
    // empty tank filled through its bottom takes the submerged flow of T3; item 39 of the review of ba4ac5e)
    if (conn && !M.isCompressible(app.eff()) && pipes.some((p) => !(((j.pipeK && j.pipeK[p.id]) || {}).kIn > 0))) s.appendChild(hint(tx('kInTank')));
    return s;
  }

  // Where each pipe of a reservoir connects. The reference is the elevation or the depth below the liquid surface (for a
  // gas, below the reference elevation); a blank cell is the bottom, the junction elevation. Switching the reference
  // keeps every connection where it is and leaves the old values in their own field, so restoring an inherited
  // reference in a scenario restores its values too. The column is in the unit of the liquid level.
  function connections(key, j, pipes, s) {
    const gas = M.isCompressible(app.eff());
    const depth = j.connBy === 'depth';
    const field = depth ? 'depth' : 'elev';
    const u = (j.liquidElev && j.liquidElev.unit) || 'm';
    const zL = fin(j.liquidElev) ? toM(j.liquidElev) : NaN;
    const zB = fin(j.elevation) ? toM(j.elevation) : NaN;
    // the elevation (m) where a pipe connects: its own value, or the bottom
    const zOf = (pk) => (fin(pk[field]) ? (depth ? zL - toM(pk[field]) : toM(pk[field])) : zB);

    // jj: the junction as it is at the click (a level typed and confirmed by the click on the switch is the one the
    // connections convert with: review of f309c58, item 1)
    function switchTo(to, jj) {
      const dep = jj.connBy === 'depth', fld = dep ? 'depth' : 'elev';
      const zL = fin(jj.liquidElev) ? toM(jj.liquidElev) : NaN, zB = fin(jj.elevation) ? toM(jj.elevation) : NaN;
      const u = (jj.liquidElev && jj.liquidElev.unit) || 'm';
      const zOf = (pk) => (fin(pk[fld]) ? (dep ? zL - toM(pk[fld]) : toM(pk[fld])) : zB);
      const field = fld;
      const pairs = [['connBy', to]];
      // a blank active cell is the bottom: so is the other reference, whatever old value it held (a blank, not the
      // elevation of the bottom, so that it follows a later change of the bottom); only where it holds a value
      const other = to === 'depth' ? 'depth' : 'elev';
      for (const p of pipes) {
        const pk = jj.pipeK && jj.pipeK[p.id];
        if (pk && !fin(pk[field]) && fin(pk[other])) pairs.push(['pipeK.' + p.id + '.' + other, null]);
      }
      if (!Number.isFinite(zL)) return pairs; // without a level nothing converts: the values wait in their own field
      for (const p of pipes) {
        const pk = jj.pipeK && jj.pipeK[p.id];
        if (!pk || !fin(pk[field])) continue;
        const z = zOf(pk);
        // only the field of the new reference: the losses and the old reference stay as they are (or inherited)
        pairs.push(to === 'depth' ? ['pipeK.' + p.id + '.depth', { value: inUnit(zL - z, u), unit: u }] : ['pipeK.' + p.id + '.elev', { value: inUnit(z, u), unit: u }]);
      }
      return pairs;
    }
    // A scenario below this one that takes the reference from it keeps each of its connections where it was: one whose
    // connection would move (a value of its own in the old reference, or a level of its own) gets the value of its own
    // in the new reference, from its own level (switchTo only sees the scenario that is open).
    function switchKeeping(to) {
      const def = PumpIt.junctionTypes.get(j.type);
      const zAt = (jj, pid) => {
        const z = def.pipeEndElevation(jj, jj.pipeK && jj.pipeK[pid], (x) => toM(x));
        return z !== undefined ? z : fin(jj.elevation) ? toM(jj.elevation) : NaN;
      };
      const measure = (jj) => pipes.map((p) => zAt(jj, p.id));
      const keep = (jj, i, z) => {
        const pid = pipes[i].id, uu = (jj.liquidElev && jj.liquidElev.unit) || 'm';
        if (jj.connBy !== 'depth') return [['pipeK.' + pid + '.elev', { value: inUnit(z, uu), unit: uu }]];
        return fin(jj.liquidElev) ? [['pipeK.' + pid + '.depth', { value: inUnit(toM(jj.liquidElev) - z, uu), unit: uu }]] : [];
      };
      const jj = app.effObj(key) || j;
      if ((jj.connBy === 'depth') === (to === 'depth')) { app.renderAll(); return; } // already there
      app.pushUndo();
      M.setKeeping(app.model, app.model.scenarios.current, key, switchTo(to, jj), measure, keep);
      app.changed();
    }
    const g = el('div', { class: 'seg', role: 'radiogroup', id: idOf(key, 'connBy'), 'aria-label': tx('connBy') });
    for (const [val, lab] of [['elevation', tx('byElevation')], ['depth', tx('byDepth')]]) {
      const on = (val === 'depth') === depth;
      const b = el('button', { type: 'button', role: 'radio', 'aria-checked': String(on), class: on ? 'on' : null }, F.esc(lab));
      b.addEventListener('click', () => { if (!on) switchKeeping(val); });
      g.appendChild(b);
    }
    s.appendChild(wrap(key, 'connBy', tx('connBy'), g, { wide: true, info: tx(gas ? 'connHintGas' : 'connHint') }));

    return {
      head: `${tx(depth ? 'depth' : 'elevation')} (${F.unit(u)})`,
      // an empty cell is the bottom; a text that is not a number is refused like in the other cells
      cell(p, cur, write, errs) {
        const v = cur[field];
        const i = NC.input({
          id: `pk-${j.id}-${p.id}-${field}`, aria: tx(depth ? 'depthAria' : 'elevationAria', { id: p.id }), attrs: { placeholder: tx('bottom') },
          value: fin(v) ? (v.unit === u ? v.value : inUnit(toM(v), u)) : null, empty: null, errs,
          where: NC.where('P' + p.id, tx(depth ? 'depth' : 'elevation'), F.unit(u)),
          onCommit: (n) => write({ [field]: n === null ? null : { value: n, unit: u } }),
        });
        // the other reference in the tooltip: the elevation of a depth, the depth of an elevation (six digits, as the
        // drawing of the reservoir shows it)
        const z = zOf(cur);
        const shown = (m) => `${F.inputStr(+U.fromSI(m, u, 'length').toPrecision(6))} ${F.unit(u)}`;
        if (Number.isFinite(z) && Number.isFinite(zL)) i.title = depth ? tx('atElevation', { z: shown(z) }) : tx('atDepth', { d: shown(zL - z) });
        const td = el('td'); td.appendChild(i); return td;
      },
    };
  }

  PumpIt.ui.pipeLossesTable = { build };
})(typeof window !== 'undefined' ? window : globalThis);
