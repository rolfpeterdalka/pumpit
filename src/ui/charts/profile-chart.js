// Profile chart: HGL, EGL and elevation (or static and stagnation pressures) along a continuous path of pipes.
(function (root) {
  const PumpIt = root.PumpIt;
  const U = PumpIt.units, UI = PumpIt.ui;
  const F = UI.format;
  const { lineChart, valuesTable } = UI.lineChart;
  const app = PumpIt.app;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('charts.profile.' + key, params);

  // whether the table of the values of the profile is open: it stays so while the chart is drawn again (a new unit, a
  // new path, a step of the time cursor)
  let valuesOpen = false;
  if (typeof document !== 'undefined') document.addEventListener('toggle', (e) => { if (e.target.id === 'pf-values') valuesOpen = e.target.open; }, true);

  // shortest chain of pipes between two junctions (breadth-first, any direction)
  // usable(p): whether pipe p may be on the path (the pipes in service: a closed bypass of fewer pipes took the place of
  // the line in service, and the chart said the bypass had no results: review of f309c58, item 18)
  function findPath(eff, a, b, usable = () => true) {
    if (a === b) return [];
    const adj = new Map();
    for (const p of eff.pipes) {
      if (!usable(p)) continue;
      if (!adj.has(p.up)) adj.set(p.up, []);
      if (!adj.has(p.down)) adj.set(p.down, []);
      adj.get(p.up).push([p, p.down, true]);
      adj.get(p.down).push([p, p.up, false]);
    }
    const prev = new Map([[a, null]]);
    const queue = [a];
    while (queue.length) {
      const u = queue.shift();
      if (u === b) break;
      for (const [p, v, fwd] of adj.get(u) || []) {
        if (prev.has(v)) continue;
        prev.set(v, [u, p, fwd]);
        queue.push(v);
      }
    }
    if (!prev.has(b)) return null;
    const path = [];
    for (let v = b; prev.get(v); v = prev.get(v)[0]) path.unshift({ pipe: prev.get(v)[1], fwd: prev.get(v)[2] });
    return path;
  }

  // The path from a to b through the junction via (none: the shortest one): the shortest path from a to via, then the
  // shortest from via to b that takes no pipe and no junction of the first part again (one of two parallel branches,
  // without coming back). null when there is none
  function pathThrough(eff, a, b, via, usable = () => true) {
    if (!(via > 0) || via === a || via === b) return findPath(eff, a, b, usable);
    const p1 = findPath(eff, a, via, usable);
    if (!p1) return null;
    const seen = new Set([a]);
    for (const { pipe } of p1) { seen.add(pipe.up); seen.add(pipe.down); }
    seen.delete(via);
    const used = new Set(p1.map(({ pipe }) => pipe.id));
    const p2 = findPath(eff, via, b, (p) => usable(p) && !used.has(p.id) && !seen.has(p.up) && !seen.has(p.down));
    return p2 ? p1.concat(p2) : null;
  }

  // head or pressure lines along the pipes between two junctions
  function profileChart(box, ctl, notes) {
    const eff = app.eff();
    const js = eff.junctions;
    if (js.length < 2) { ctl.innerHTML = ''; box.innerHTML = `<div class="empty">${tx('needsTwo')}</div>`; return; }
    const pf = app.prefs.profile || {};
    let a = js.some((j) => j.id === pf.a) ? pf.a : js[0].id;
    let b = js.some((j) => j.id === pf.b) ? pf.b : js[js.length - 1].id;
    const what = pf.what || 'heads';
    // a junction the path passes through (none by default)
    const via = js.some((j) => j.id === pf.via) ? pf.via : null;
    app.prefs.profile = { a, b, what, via };
    const opt = (sel) => js.map((j) => `<option value="${j.id}"${j.id === sel ? ' selected' : ''}>J${j.id} ${F.esc(j.name)}</option>`).join('');
    // a gas has no heads: its profile is always one of pressures
    const gas = PumpIt.model.isCompressible(eff);
    const isHead = what === 'heads' && !gas;
    const cat = isHead ? 'head' : 'pressure';
    const u = app.outUnit('profile.' + cat, cat);
    ctl.innerHTML = `<label>${tx('from')}<select id="pf-a">${opt(a)}</select></label><label>${tx('to')}<select id="pf-b">${opt(b)}</select></label>
      <label>${tx('via')}<select id="pf-via"><option value=""${via ? '' : ' selected'}>${F.esc(tx('viaNone'))}</option>${opt(via)}</select></label>
      <label>${tx('quantity')}<select id="pf-what">${gas ? '' : `<option value="heads"${isHead ? ' selected' : ''}>${tx('heads')}</option>`}<option value="pressure"${!isHead ? ' selected' : ''}>${tx('pressures')}</option></select></label>
      <label>${tx('unit')}<select class="unit-sel" data-t="profile" data-c="${cat}" data-cat="${cat}">${U.list(cat).map((x) => F.option(x, F.unit(x), x === u)).join('')}</select></label>`;
    const res = app.currentResults();
    if (!res || !res.ok) { box.innerHTML = `<div class="empty">${tx('needsResults')}</div>`; notes.textContent = ''; return; }
    // the shortest path through pipes that carry the results (not closed, not isolated), else through any pipe
    const live = (p) => { const r = res.pipes[p.id]; return !!r && !r.isolated && !r.closed && !p.closed; };
    const path = pathThrough(eff, a, b, via, live) || pathThrough(eff, a, b, via);
    if (!path || !path.length) { box.innerHTML = `<div class="empty">${via && via !== a && via !== b ? tx('noPathVia', { id: via }) : tx('noPath')}</div>`; notes.textContent = ''; return; }
    const ctx = { rho: res.fluid.rho, patm: res.patm };
    const cv = (v) => U.fromSI(v, u, cat, ctx);
    const lu = app.outUnit('profile.x', 'length');
    const ser = { a: [], b: [], z: [] };
    let s = 0;
    // stagnation pressure of a gas from its static pressure and Mach number
    const k = res.fluid.k, p0 = (P, M) => P * Math.pow(1 + (k - 1) / 2 * M * M, k / (k - 1));
    for (const { pipe, fwd } of path) {
      const r = res.pipes[pipe.id];
      const L = r.L;
      const st = fwd ? 'in' : 'out', en = fwd ? 'out' : 'in';
      const x0 = U.fromSI(s, lu, 'length'), x1 = U.fromSI(s + L, lu, 'length');
      if (gas && r.profile && r.profile.length > 1) {
        // the points of the march along the pipe (its pressure is not a straight line), in the direction of the path
        const pts = fwd ? r.profile : r.profile.slice().reverse();
        for (const [x, P, , M] of pts) {
          const xs = U.fromSI(s + (fwd ? x : L - x), lu, 'length');
          ser.a.push([xs, cv(P)]); ser.b.push([xs, cv(p0(P, M))]);
        }
      } else if (isHead) {
        ser.a.push([x0, cv(r['HGL' + st])], [x1, cv(r['HGL' + en])]);
        ser.b.push([x0, cv(r['EGL' + st])], [x1, cv(r['EGL' + en])]);
        ser.z.push([x0, cv(r['z' + st])], [x1, cv(r['z' + en])]);
      } else {
        ser.a.push([x0, cv(r['P' + st])], [x1, cv(r['P' + en])]);
        ser.b.push([x0, cv(r['P0' + st])], [x1, cv(r['P0' + en])]);
      }
      s += L;
    }
    const series = isHead
      ? [{ name: tx('hgl'), pts: ser.a, color: 'var(--accent)' }, { name: tx('egl'), pts: ser.b, color: '#c0612b', dash: '6 4' }, { name: tx('pipeElevation'), pts: ser.z, color: 'var(--ink-3)', width: 1.8 }]
      : [{ name: tx('static'), pts: ser.a, color: 'var(--accent)' }, { name: tx('stagnation'), pts: ser.b, color: '#c0612b', dash: '6 4' }];
    if (!isHead && Number.isFinite(res.fluid.pv)) series.push({ name: tx('vapor'), pts: [[0, cv(res.fluid.pv)], [U.fromSI(s, lu, 'length'), cv(res.fluid.pv)]], color: 'var(--crit)', dash: '2 4', width: 1.6 });
    const xLabel = tx('xLabel', { u: F.unit(lu) }), yLabel = tx(isHead ? 'yHead' : 'yPressure', { u: F.unit(u) });
    // the chart and, under it, its points in a table that opens by keyboard (kept open or shut across redrawings)
    box.innerHTML = lineChart({ title: tx('title'), xLabel, yLabel, series })
      + valuesTable({ id: 'pf-values', summary: t('charts.values.profile'), xHead: xLabel, yHead: yLabel, series, open: valuesOpen });
    // the note of the quantity shown: the grade lines and their absolute pressure, or the pressures and the vapour line
    notes.innerHTML = tx(gas ? 'notesGas' : isHead ? 'notes' : 'notesPressure', { path: path.map(({ pipe }) => 'P' + pipe.id).join(' → '), length: F.fmt(U.fromSI(s, lu, 'length'), 5), u: F.unit(lu) });
  }

  PumpIt.ui.profileChart = { render: profileChart, findPath, pathThrough };
})(typeof window !== 'undefined' ? window : globalThis);
