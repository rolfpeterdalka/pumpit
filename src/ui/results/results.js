// Results view: summary (general), result tables per object kind and the warnings list. With a run of the time simulation,
// the tables show the step of the time cursor, and its own tabs follow (src/ui/time/results.js).
(function (root) {
  const PumpIt = root.PumpIt;
  const U = PumpIt.units, M = PumpIt.model, UI = PumpIt.ui;
  const F = UI.format;
  const { $ } = UI.dom;
  const C = UI.resultColumns;
  const views = UI.junctionTypes;
  const app = PumpIt.app;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('results.' + key, params);

  const OUT_TABS = ['general', 'pipes', 'junctions', 'pumps', 'valves', 'warnings'];
  // the button of the column window, in the head of every table
  const COLUMNS_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.1 3v10M9.9 3v10" stroke="currentColor" stroke-width="1.4"/></svg>';

  function resultTable(table, res, eff) {
    const cols = C.colsFor(table, res);
    const rows = C.sortedRows(table, res, eff);
    if (!rows.length) return `<div class="empty">${tx('noItems')}</div>`;
    const ctx = C.ctxOf(res);
    const dec = cols.map((c) => (c.x && !c.t ? C.decimalsOf(c, rows, ctx) : undefined));
    // a numeric column sorts the table at a click on its name: ascending, descending, then the order of the model
    const so = C.sortOf(table);
    const th = cols.map((c) => {
      const label = F.esc(C.colLabel(table, c));
      if (c.t) return `<th class="txt">${label}</th>`;
      const dir = so && so.k === c.k ? so.dir : 0;
      const sort = dir > 0 ? 'ascending' : dir < 0 ? 'descending' : 'none';
      const mark = dir > 0 ? ' ▲' : dir < 0 ? ' ▼' : '';
      return `<th aria-sort="${sort}"><button type="button" class="th-sort" data-sort="${F.esc(c.k)}" title="${F.esc(tx('sortTitle'))}">${label}${mark}</button>${c.c ? C.unitSelect(table, c) : ''}</th>`;
    }).join('');
    const body = rows.map((r) => `<tr data-key="${r.key}">${cols.map((c, i) => {
      const txt = C.cellValue(c, r, ctx, table, dec[i]);
      if (c.t === 'id') return `<td class="txt">${F.objId(txt)}</td>`; // the object: a button that finds it on the drawing
      return `<td class="${c.t ? 'txt' : 'num'}${txt === '—' ? ' na' : ''}">${F.esc(txt)}</td>`;
    }).join('')}</tr>`).join('');
    return `<div class="table-scroll"><table class="grid objects" data-table="${table}"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function render(container, tabsEl, subEl) {
    const res = app.currentResults();
    const eff = app.eff();
    const run = app.timeRun();
    const timeTabs = run ? UI.timeResults.TABS : [];
    // the water hammer, a module of its own (src/ui/surge/results.js), when it has a run
    const SR = UI.surgeResults, srun = SR && app.surgeRun ? app.surgeRun() : null;
    const surgeTabs = srun ? SR.TABS : [];
    const tab = OUT_TABS.concat(timeTabs, surgeTabs).includes(app.prefs.outTab) ? app.prefs.outTab : 'general';
    // the tabs are written again: a tab that had the focus (Enter on it, a click) keeps it, and the focus elsewhere (the
    // time cursor during a playback) stays where it is
    const focused = document.activeElement && tabsEl.contains(document.activeElement) ? document.activeElement.dataset.out : null;
    tabsEl.innerHTML = OUT_TABS.map((k) => {
      let extra = '';
      if (k === 'warnings' && res && res.ok) extra = ` (${res.warnings.length + (run ? run.warnings.length : 0) + (srun ? srun.warnings.length : 0)})`;
      return `<button data-out="${k}" class="${k === tab ? 'on' : ''}">${tx('tabs.' + k)}${extra}</button>`;
    }).join('') + timeTabs.map((k) => `<button data-out="${k}" class="time-tab${k === tab ? ' on' : ''}">${F.esc(t('time.results.tabs.' + k))}</button>`).join('')
      + surgeTabs.map((k) => `<button data-out="${k}" class="time-tab surge-tab${k === tab ? ' on' : ''}">${F.esc(t('surge.results.tabs.' + k))}</button>`).join('');
    UI.dom.markTabs(tabsEl, '[data-out]', (b) => b.dataset.out === tab);
    const again = focused && [...tabsEl.querySelectorAll('[data-out]')].find((b) => b.dataset.out === focused);
    if (again) again.focus();
    const scn = app.scenario();
    if (!res) {
      subEl.textContent = tx('subNoResults', { name: scn.name });
      // a model not yet complete: the same checklist as at the top, opened on its first entry
      const pending = !app.validation().ok ? `<p><button type="button" class="btn small" data-pending>${F.esc(tx('viewPending'))}</button></p>` : '';
      container.innerHTML = `<div class="card"><div class="empty">${tx('noResults')}${pending}</div></div>`;
      return;
    }
    if (!res.ok) {
      subEl.textContent = tx('subRefused', { name: scn.name });
      container.innerHTML = UI.timeResults.summaryCard() + (SR ? SR.summaryCard() : '') + `<div class="card"><div class="card-head"><h3>${tx('refused')}</h3></div><ul class="warn-list">${res.errors.map((e) => `<li><span class="lvl critical">${tx('error')}</span><span>${F.esc(e)}</span></li>`).join('')}</ul></div>`;
      return;
    }
    subEl.innerHTML = tx('sub', { name: F.esc(scn.name), state: res.converged ? tx('subConverged', { n: res.iterations }) : tx('subNotConverged'), passes: res.passes > 1 ? tx('subPasses', { n: res.passes }) : '', warnings: res.warnings.length });
    if (run) subEl.innerHTML += ' · ' + F.esc(t('time.results.atCursor', { t: UI.timeFormat.clock(app.cursorTime()) }));
    if (timeTabs.includes(tab)) UI.timeResults.render(tab, container);
    else if (surgeTabs.includes(tab)) SR.render(tab, container);
    else if (tab === 'general') container.innerHTML = UI.timeResults.summaryCard() + (SR ? SR.summaryCard() : '') + general(res, eff);
    else if (tab === 'warnings') container.innerHTML = UI.timeResults.warningsCard() + (SR ? SR.warningsCard() : '') + warningsCard(res);
    else {
      const title = tx('tabs.' + tab);
      const pick = F.esc(tx('setup.open'));
      const cols = `<button class="btn small cols-open" data-columns="${tab}" type="button" title="${pick}">${COLUMNS_ICON}<span>${F.esc(tx('columnsButton'))}</span></button>`;
      const xl = `<button class="btn small primary" data-xlsx type="button" title="${F.esc(tx('exportExcelTitle'))}">${tx('exportExcel')}</button>`;
      container.innerHTML = `<div class="card"><div class="card-head"><h3>${title}</h3><div class="btn-row">${cols}${xl}<button class="btn small" data-copy="${tab}" type="button">${tab === 'pipes' ? tx('copyExcel') : tx('copyTable')}</button></div></div>${resultTable(tab, res, eff)}</div>`;
    }
  }

  function warningsCard(res) {
    if (!res.warnings.length) return `<div class="card"><div class="empty">${tx('noWarnings')}</div></div>`;
    return `<div class="card"><div class="card-head"><h3>${tx('tabs.warnings')}</h3><span class="muted small">${tx('warningsHint')}</span></div><ul class="warn-list">${res.warnings.map((w) => `<li data-key="${w.obj || ''}"><span class="lvl ${w.level}">${C.level(w.level)}</span><span>${F.esc(w.text)}</span></li>`).join('')}</ul></div>`;
  }

  function general(res, eff) {
    const ctx = { rho: res.fluid.rho, patm: res.patm };
    const o = (v, cat, key) => `${F.fmt(F.conv(v, cat, app.outUnit(key, cat), ctx), 5)} <span class="muted small">${F.esc(F.unit(app.outUnit(key, cat)))}</span>`;
    const crit = res.warnings.filter((w) => w.level === 'critical').length;
    const gas = C.isGas(res);
    const fl = res.fluid;
    const kv = [
      [tx('general.situation'), res.converged ? (crit ? `<span class="pill crit">${tx('general.convergedCritical', { n: crit })}</span>` : `<span class="pill ok">${tx('general.converged')}</span>`) : `<span class="pill crit">${tx('general.notConverged')}</span>`],
      [tx('general.iterations'), `${res.iterations}${res.passes > 1 ? ` <span class="muted small">${tx('general.passes', { n: res.passes })}</span>` : ''}`],
      [tx('general.fluid'), F.esc(fl.name)],
    ].concat(gas ? [
      // a gas (R-25): its regime and thermal model, its constants, its temperature and its normal density
      [tx('general.regime'), F.esc(t('app.stamp.gas', { mode: t('app.stamp.modes.' + res.gasMode), gas: fl.name }))],
      [tx('general.gasConstants'), `MW ${F.fmt(fl.MW, 6)} · k ${F.fmt(fl.k, 4)} · Z ${F.fmt(fl.Z, 4)}`],
      [tx('general.temperature.' + res.gasMode), o(fl.T, 'temperature', 'gen.T')],
      [tx('general.viscosity'), o(fl.mu, 'viscosity', 'gen.mu')],
      [tx('general.normalDensity'), o(fl.rhoN, 'density', 'gen.rhoN')],
    ] : [
      [tx('general.density'), o(fl.rho, 'density', 'gen.rho')],
      [tx('general.viscosity'), o(fl.mu, 'viscosity', 'gen.mu')],
      [tx('general.vaporPressure'), Number.isFinite(fl.pv) ? o(fl.pv, 'pressure', 'gen.pv') : '—'],
    ]).concat([
      [tx('general.ambientPressure'), o(res.patm, 'pressure', 'gen.patm')],
      [tx('general.counts'), `${eff.pipes.length} · ${eff.junctions.length}`],
    ]);
    let html = `<div class="card"><div class="card-head"><h3>${tx('general.summary')}</h3></div><div class="kv">${kv.map(([k, v]) => `<div><span class="eyebrow">${k}</span><b>${v}</b></div>`).join('')}</div></div>`;
    // boundaries: what enters and leaves the system (junction views decide which types are listed); a gas in mass flow
    const bnd = eff.junctions.filter((j) => views.get(j.type).boundaryFlow)
      .map((j) => ({ j, r: res.junctions[j.id] }))
      .filter(({ j, r }) => r && views.get(j.type).boundaryFlow(r) !== null);
    if (bnd.length) {
      const fcat = gas ? 'massFlow' : 'volFlow', fkey = gas ? 'm' : 'net';
      const flowOf = (net) => U.fromSI(gas ? net : net / fl.rho, app.outUnit('bnd.' + fkey, fcat), fcat);
      html += `<div class="card"><div class="card-head"><h3>${tx('boundaries.title')}</h3><span class="muted small">${tx('boundaries.hint')}</span></div><div class="table-scroll"><table class="grid objects"><thead><tr><th class="txt">${tx('boundaries.junction')}</th><th class="txt">${tx('boundaries.type')}</th><th>${tx(gas ? 'boundaries.netMass' : 'boundaries.netFlow')}${C.unitSelect('bnd', { k: fkey, c: fcat }, tx('boundaries.flowUnit'))}</th><th>${tx('boundaries.stagnation')}${C.unitSelect('bnd', { k: 'P0', c: 'pressure' }, tx('boundaries.pressureUnit'))}</th></tr></thead><tbody>${bnd.map(({ j, r }) => {
        const net = views.get(j.type).boundaryFlow(r);
        return `<tr data-key="j:${j.id}"><td class="txt">${F.objId(`J${j.id} ${j.name || ''}`.trim())}</td><td class="txt">${M.JT[j.type].label}</td><td class="num">${F.fmt(flowOf(net), 5)}</td><td class="num">${F.fmt(F.conv(r.P0in, 'pressure', app.outUnit('bnd.P0', 'pressure'), ctx), 5)}</td></tr>`;
      }).join('')}</tbody></table></div></div>`;
    }
    html += warningsCard(res);
    return html;
  }

  function bind() {
    UI.timeResults.bind($('#view-out'));
    if (UI.surgeResults) UI.surgeResults.bind($('#view-out'));
    $('#out-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-out]');
      if (!b) return;
      app.prefs.outTab = b.dataset.out; app.savePrefs(); app.renderView();
    });
    UI.dom.tabKeys($('#out-tabs'), '[data-out]', (b) => b.dataset.out, (k) => { app.prefs.outTab = k; app.savePrefs(); app.renderView(); });
    // table buttons, and a click on a row (or warning) selects its object
    $('#view-out').addEventListener('click', (e) => {
      if (e.target.closest('[data-pending]')) { e.stopPropagation(); UI.checklist.open({ focus: true }); return; }
      const so = e.target.closest('[data-sort]');
      if (so) {
        const tb = so.closest('table[data-table]');
        if (tb) {
          C.cycleSort(tb.dataset.table, so.dataset.sort); app.renderView();
          const again = document.querySelector(`table[data-table="${tb.dataset.table}"] [data-sort="${CSS.escape(so.dataset.sort)}"]`);
          if (again) again.focus();
        }
        return;
      }
      const w = e.target.closest('[data-columns]');
      if (w) { UI.columnWindow.open(w.dataset.columns, C.regimeOf(app.currentResults())); return; }
      const x = e.target.closest('[data-xlsx]');
      if (x) { app.exportResultsXlsx(); return; }
      const c = e.target.closest('[data-copy]');
      if (c) { UI.dialogs.copyText(UI.resultExport.tableTSV(c.dataset.copy, app.okResults(), app.eff()), tx('copied')); return; }
      if (e.target.closest('select')) return;
      const r = e.target.closest('[data-key]');
      if (r && r.dataset.key) app.gotoKey(r.dataset.key);
    });
  }

  PumpIt.ui.results = { render, bind, OUT_TABS };
})(typeof window !== 'undefined' ? window : globalThis);
