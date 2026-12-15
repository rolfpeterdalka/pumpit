// Result exports: any result table as tab-separated text (to paste into a spreadsheet) and every result table as a
// sheet of one .xlsx file, with the columns, order and units chosen for the screen (column-setup.js). With a run of the
// time simulation, the tables are those of the step of the time cursor, and the series and the event log follow.
(function (root) {
  const PumpIt = root.PumpIt;
  const UI = PumpIt.ui;
  const F = UI.format;
  const C = UI.resultColumns;
  const Cat = UI.resultCatalog;
  const app = PumpIt.app;
  const { t } = PumpIt.i18n;

  // header of a column, with its unit
  const header = (table, c) => (c.c ? `${C.colLabel(table, c)} (${F.unit(c.u)})` : C.colLabel(table, c));
  // decimals of a column without a fixed format: five significant digits of its largest value
  function autoFormat(values) {
    const big = values.reduce((m, v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(m, Math.abs(v)) : m), 0);
    const d = big > 0 ? Math.min(6, Math.max(0, 4 - Math.floor(Math.log10(big)))) : 2;
    return d ? '0.' + '0'.repeat(d) : '0';
  }
  // widths of the classic columns of the pipe sheet, as before the columns could be chosen
  const PIPE_WIDTHS = { id: 8, dn: 16, schTxt: 16, zin: 14, zout: 14, Q: 13, V: 13, P0in: 22, P0out: 22, K: 9 };

  // a text cell stays text when pasted into a spreadsheet: a tab or a line break would split it, and a leading = + - @
  // would make it a formula there (a name read from someone else's model file could otherwise be one)
  const pasteText = (s) => {
    const v = String(s).replace(/[\t\r\n]+/g, ' ');
    return /^[=+\-@]/.test(v) ? "'" + v : v;
  };

  // TSV to paste into a spreadsheet: every number with its precision (12 significant digits, without the noise of the
  // binary arithmetic), whatever the screen shows; a spreadsheet formats it (review of f309c58, item 2)
  function tableTSV(table, res, eff) {
    const cols = C.colsFor(table, res);
    const ctx = C.ctxOf(res);
    const lines = C.sortedRows(table, res, eff).map((r) => cols.map((c) => {
      if (c.t) return pasteText(C.cellValue(c, r, ctx, table));
      const x = C.number(c, r, ctx);
      return Number.isFinite(x) ? String(+x.toPrecision(12)).replace('.', F.decimalSep()) : '';
    }).join('\t'));
    return [cols.map((c) => header(table, c)).join('\t')].concat(lines).join('\n');
  }

  // a sheet for Excel: the columns and order of the table, real numbers in the unit of each column
  function sheet(table, res, eff) {
    const cols = C.colsFor(table, res);
    const ctx = C.ctxOf(res);
    const rows = C.sortedRows(table, res, eff).map((r) => cols.map((c) => {
      if (c.t) return C.cellValue(c, r, ctx, table);
      const v = C.number(c, r, ctx);
      return Number.isFinite(v) ? v : '—';
    }));
    const source = C.rowsFor(table, res, eff);
    const columns = cols.map((c, i) => {
      const head = header(table, c);
      const d = c.x && !c.t ? C.decimalsOf(c, source, ctx) : -1, fixed = d > 0 ? '0.' + '0'.repeat(d) : d === 0 ? '0' : null;
      const cells = rows.map((row) => row[i]);
      const longest = c.t ? cells.reduce((m, v) => Math.max(m, String(v).length), 0) : 10;
      const width = (table === 'pipes' && PIPE_WIDTHS[c.k]) || Math.min(40, Math.max(9, Math.ceil(head.length / 2) + 3, longest + 2));
      return { header: head, width, format: c.t ? 'text' : fixed || autoFormat(cells) };
    });
    return { name: t('results.tabs.' + table), columns, rows };
  }
  // the sheets of every table with something in it
  const sheets = (res, eff) => Cat.TABLES.map((tb) => sheet(tb, res, eff)).filter((s) => s.rows.length);

  // The sheet that says where the tables of objects come from: the model, the scenario, the analysis and, with a run of
  // the time simulation, the time of the time cursor, the step of the simulation it shows (as the time bar numbers it),
  // the index of its recorded sample and, for a sample at the exact time of an event between two steps, those steps; they
  // gave the values of the tables (the series sheets cover every recorded sample). at = { time, step, sample, exact } of
  // the cursor, or null for the steady state.
  function contextSheet({ title, scenario, analysis, at, clock, res }) {
    const ex = (k, p) => t('results.export.context.' + k, p);
    const rows = [[ex('model'), title || '', ''], [ex('scenario'), scenario || '', ''], [ex('analysis'), ex('analyses.' + analysis), '']];
    if (at) {
      rows.push([ex('time'), at.time, 's'], [ex('clock'), clock || '', ''], [ex('step'), at.step, '']);
      if (at.exact) rows.push([ex('exact'), ex('exactBetween', { k: at.step, k1: at.step + 1 }), '']);
      rows.push([ex('sample'), at.sample, '']);
      rows.push([ex('tables'), ex('tablesAtCursor'), '']);
    } else rows.push([ex('tables'), ex('tablesSteady'), '']);
    // the state of the steady solution and its warnings: a solution that did not converge is a diagnostic, which the
    // file said nowhere (review of b26d626, item 33)
    if (res) {
      rows.push([ex('solution'), ex(res.converged === false ? 'notConverged' : 'converged'), '']);
      for (const w of res.warnings || []) if (w.level === 'critical' || w.level === 'warning') rows.push([ex('warning'), w.text, '']);
    }
    return {
      name: ex('sheet'),
      columns: [{ header: ex('item'), width: 34, format: 'text' }, { header: ex('value'), width: 44, format: 'General' }, { header: ex('unit'), width: 8, format: 'text' }],
      rows,
    };
  }
  // the time of the cursor in a file name: seconds, without trailing zeros ("t 3600 s", "t 0.5 s")
  const timeSuffix = (sec) => `t ${String(+sec.toPrecision(10))} s`;

  app.exportResultsXlsx = () => {
    const res = app.okResults();
    if (!res) { app.toast(t('results.export.noResults')); return; }
    // the tables of objects come from the same results as the screen: those of the step of the time cursor with a run
    const run = app.timeRun();
    const i = run ? app.cursorIndex() : -1;
    const at = run ? { time: app.cursorTime(), step: run.steps ? run.steps[i] : i, sample: i, exact: !!(run.exact && run.exact[i]) } : null;
    const surgeSheets = UI.surgeResults ? UI.surgeResults.sheets() : [];
    const analysis = run ? 'time' : surgeSheets.length ? 'surge' : 'steady';
    const ctx = contextSheet({ title: app.model.title, scenario: app.scenario().name, analysis, at, clock: at && UI.timeFormat ? UI.timeFormat.clock(at.time) : '', res });
    // the sheets of a solution that did not converge are named as a diagnostic
    const data = sheets(res, app.eff()).map((x) => (res.converged === false ? Object.assign({}, x, { name: t('results.export.context.diagnostic', { name: x.name }) }) : x));
    const blob = UI.xlsx.workbook({ sheets: data.concat(UI.timeResults.sheets(), surgeSheets, [ctx]) });
    const { saveFile, safeName } = UI.download;
    const when = at && Number.isFinite(at.time) ? ` - ${safeName(timeSuffix(at.time))}` : '';
    saveFile(`${safeName(app.model.title)} - ${safeName(app.scenario().name)} - ${t('results.export.fileSuffix')}${when}.xlsx`, blob);
  };

  PumpIt.ui.resultExport = { tableTSV, pasteText, sheet, sheets, autoFormat, contextSheet, timeSuffix };
})(typeof window !== 'undefined' ? window : globalThis);
