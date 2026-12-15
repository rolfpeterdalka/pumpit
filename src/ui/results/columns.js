// Result tables: columns, rows and cell formatting. The columns of a table, their order and their units are the ones
// the user chose (column-setup.js), from the outputs of catalog.js; a unit can be changed at any time without
// recalculating. Shared by the results view and the exports.
(function (root) {
  const PumpIt = root.PumpIt;
  const U = PumpIt.units, UI = PumpIt.ui;
  const F = UI.format;
  const Cat = UI.resultCatalog;
  const app = PumpIt.app;
  const { t } = PumpIt.i18n;

  // warning level names
  const level = (lvl) => t('results.level.' + lvl);

  // compressible mode (R-25, §12.2): a gas has columns of its own; the "in" and "out" ends of a pipe are those of its
  // reference direction, as for a liquid
  const isGas = (res) => !!(res && res.regime === 'compressible');
  const regimeOf = (res) => (isGas(res) ? 'gas' : 'liquid');
  // the columns of a table for a set of results
  const colsFor = (table, res) => UI.columnSetup.columns(regimeOf(res), table);

  // header text of a column
  const colLabel = (table, col) => Cat.label(col.regime || 'liquid', table, col.k);

  // unit selector in a column header (label = the column name, for screen readers). A column of a result table carries
  // its unit and its regime, and the choice goes to the columns of that regime; any other (the boundaries of the
  // summary) keeps its unit in prefs.colUnits.
  function unitSelect(table, col, label = colLabel(table, col)) {
    const u = col.regime ? col.u : app.outUnit(table + '.' + col.k, col.c);
    const regime = col.regime ? ` data-regime="${col.regime}"` : '';
    return `<select class="unit-sel"${regime} data-t="${table}" data-c="${col.k}" data-cat="${col.c}" aria-label="${F.esc(t('results.unitOf', { label }))}">${U.list(col.c).map((x) => F.option(x, F.unit(x), x === u)).join('')}</select>`;
  }

  // what the rows need from the interface: the designation of a pipe and the net flow at a boundary
  const L = UI.pipeLabels;
  const HOOKS = {
    dn: (p, r) => (L.isCatalog(p.material) ? L.nominal(p.material) : Number.isFinite(r.Dh) ? t('results.innerDiameter', { d: F.fmt(r.Dh * 1000, 4) }) : '—'),
    series: (p) => (L.isCatalog(p.material) ? L.series(p.material) : '—'),
    boundary(j, r) {
      const v = UI.junctionTypes.get(j.type);
      const b = v && v.boundaryFlow ? v.boundaryFlow(r) : null;
      return b === null || b === undefined ? NaN : b;
    },
  };
  const rowsFor = (table, res, eff) => Cat.rows(table, res, eff, HOOKS);
  const ctxOf = Cat.ctxOf;

  // The order of a table: by one of its numeric columns, ascending or descending, or the order of the model. It lasts
  // while the app is open (app.tableSort, per table); the screen, the copy and the Excel sheet follow it. A cell without
  // a value goes last either way, and rows of equal values keep the order of the model
  const sortOf = (table) => (app.tableSort && app.tableSort[table]) || null;
  function sortedRows(table, res, eff) {
    const rows = rowsFor(table, res, eff);
    const s = sortOf(table);
    const col = s && colsFor(table, res).find((c) => c.k === s.k && !c.t);
    if (!col) return rows;
    const ctx = ctxOf(res);
    const keyed = rows.map((r, i) => ({ r, i, x: number(col, r, ctx) }));
    keyed.sort((a, b) => {
      const fa = Number.isFinite(a.x), fb = Number.isFinite(b.x);
      if (fa !== fb) return fa ? -1 : 1;
      if (fa && a.x !== b.x) return s.dir * (a.x - b.x);
      return a.i - b.i;
    });
    return keyed.map((o) => o.r);
  }
  // the next order of a column: ascending, descending, then the order of the model
  function cycleSort(table, k) {
    app.tableSort = app.tableSort || {};
    const s = sortOf(table);
    app.tableSort[table] = !s || s.k !== k ? { k, dir: 1 } : s.dir > 0 ? { k, dir: -1 } : null;
  }

  // the number of a cell in the unit of its column (NaN: no value)
  function number(col, r, ctx) {
    const v = Cat.value(col, r, ctx);
    if (typeof v !== 'number') return NaN;
    return col.c ? F.conv(v, col.c, col.u, ctx) : v;
  }

  // The decimals of a fixed-format column (the classic ones of the pipe table) for its rows: those of its format, more
  // when its smallest value other than zero would show fewer than two significant digits (15.22 m³/h in m³/s is
  // 0.0042, not 0.00: review of f309c58, item 2). The screen and the Excel file show the same decimals.
  function decimalsOf(col, rows, ctx) {
    const base = (col.x.split('.')[1] || '').length;
    let small = Infinity;
    for (const r of rows) { const x = Math.abs(number(col, r, ctx)); if (Number.isFinite(x) && x > 0 && x < small) small = x; }
    if (!Number.isFinite(small)) return base;
    return Math.min(10, Math.max(base, 1 - Math.floor(Math.log10(small))));
  }
  // d: the decimals of a fixed-format column (decimalsOf), those of its format when not given
  function cellValue(col, r, ctx, table, d) {
    if (col.t === 'id') return (table === 'pipes' ? 'P' : 'J') + r.id;
    if (col.t === 'txt') return Cat.value(col, r, ctx) ?? '';
    const x = number(col, r, ctx);
    if (col.x && Number.isFinite(x)) return F.fixed(x, d ?? (col.x.split('.')[1] || '').length);
    return Number.isNaN(x) ? '—' : F.fmt(x, 5);
  }

  PumpIt.ui.resultColumns = { level, colsFor, isGas, regimeOf, colLabel, unitSelect, rowsFor, sortedRows, sortOf, cycleSort, ctxOf, number, cellValue, decimalsOf };
})(typeof window !== 'undefined' ? window : globalThis);
