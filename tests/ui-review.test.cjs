// Regression tests of the interface review (the fixes of a review of the app): a cell of a table that refuses a text
// that is not a number and keeps the value before (num-cell.js), and a paste from a spreadsheet that checks every line
// before the table changes (point-table.js), and another model that becomes one step of the history only once it is
// accepted, dropping the pipe being drawn (files.js, editing.js), and the legend and the table of values of a chart
// (line-chart.js), the time and the step of the cursor in an export to Excel (export.js), the differences of a scenario
// (scenarios.js, forms.js) and the water hammer of a scenario the user comes back to (scenarios.js, surge/run.js,
// calculation.js), and actions that must keep the physics: the material of a pipe back from the parent (editing.js),
// the ambient pressure converted to a gauge unit (value-convert.js) and the basis of a table over time
// (time/data-section.js), and inputs that are not possible: an annulus with a negative inner diameter and a negative
// quantity of fittings (validation.js, solver/network.js, fittings-editor.js), and the curve of a pump drawn at the speed
// its control found (pump-chart.js, solver/system-curve.js), and the links of a renamed event and of the conditions of
// a pasted pump (time/events-section.js, clipboard.js), and the numbers without unit of the chart over time
// (charts/time-chart.js), and a draft of a cell kept in the scenario it was typed in (num-cell.js), and the fixes of the
// UX script of d5fa5e9: a model the browser does not keep (state.js), what the import report compared
// (import-report.js), one colour for values that read the same (color-scales.js), keys that a control used
// (keyboard.js) and the tools of a closed group in a narrow window (responsive.css), and the quantities of a condition
// that exist in the regime of the model (time/data-section.js, review of ab3e0d1). The interface files run on a small
// stand-in of the DOM: only what these modules use of it.
// Usage: node tests/ui-review.test.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, coreScripts } = require('./load-core');

let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log((cond ? '  ok   ' : '  FAIL ') + name + (detail ? '  ' + detail : ''));
}

// ------------------------------------------------------------ a stand-in of the DOM
class Node {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.attrs = new Map(); this.children = []; this.parent = null; this.listeners = {}; this.value = ''; this.textContent = ''; this.className = '';
    const cls = new Set(); this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) }; }
  prepend(c) { c.parent = this; this.children.unshift(c); return c; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  append(...cs) { cs.forEach((c) => this.appendChild(c)); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  querySelector(sel) {
    const m = /^\[id="(.+)"\]$/.exec(sel);
    const tag = /^[a-z]+$/i.test(sel) ? sel.toUpperCase() : null; // a tag name, or an id, or a class
    const cl = /^\.([\w-]+)$/.exec(sel);
    const walk = (n) => { for (const c of n.children) { if ((m && c.id === m[1]) || (tag && c.tagName === tag) || (cl && String(c.className || '').split(' ').includes(cl[1]))) return c; const r = walk(c); if (r) return r; } return null; };
    return walk(this);
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  fire(type, extra = {}) {
    let stopped = false, prevented = false;
    const e = Object.assign({ type, target: this, stopPropagation() { stopped = true; }, preventDefault() { prevented = true; } }, extra);
    (this.listeners[type] || []).forEach((fn) => fn(e));
    return { stopped, prevented };
  }
  set innerHTML(h) { this.html = h; }
  insertAdjacentHTML(where, h) { this.html = (this.html || '') + h; }
}
const documentStub = { createElement: (tag) => new Node(tag) };

// the core, the catalogs and the given interface files in one context
function loadContext(files) {
  const ctx = vm.createContext({ console, document: documentStub, CSS: { escape: (s) => s } });
  ctx.window = ctx;
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  coreScripts().forEach(run);
  files.forEach(run);
  return ctx;
}
const load = (files) => loadContext(files).PumpIt;
const PumpIt = load(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js', 'src/ui/time/point-table.js']);
const NC = PumpIt.ui.numCell, PT = PumpIt.ui.pointTable;
const lang = (l) => PumpIt.i18n.setLanguage(l);

// ------------------------------------------------------------ what a cell reads
console.log('\nA number typed in a cell');
lang('pt-BR');
{
  const r = (s, o) => JSON.stringify(NC.read(s, o));
  ok('C1 an empty cell is refused', r('') === '{"error":"empty"}' && r('   ') === '{"error":"empty"}');
  ok('C1 a text that is not a number is refused', r('abc') === '{"error":"invalid"}' && r('4,5,6x') === '{"error":"invalid"}');
  ok('C2 the decimal comma of Portuguese, a point grouping the thousands', NC.read('45,5').value === 45.5 && NC.read('1.234,5').value === 1234.5 && NC.read('12.000').value === 12000);
  ok('C2 a point anywhere else is not a number with a decimal comma (no guess)', r('45.5') === '{"error":"invalid"}' && r('12.00') === '{"error":"invalid"}' && r('1.5e3') === '{"error":"invalid"}');
  // review of d05430d: the decimal mark of the Options menu, and the typographic minus of the exponent (TODO c)
  const F = PumpIt.ui.format;
  const nums = (list) => list.map((x) => F.parseNum(x)).join(' ');
  ok('C2 every typographic minus sign is a minus sign: −1,0000e−5 reads back', F.parseNum('−1,0000e−5') === -1e-5 && F.parseNum(F.fmt(-1e-5, 5)) === -1e-5, F.fmt(-1e-5, 5));
  ok('C2 the text of a table reads back to its number', F.parseNum(F.fmt(12000, 5)) === 12000 && F.parseNum(F.fixed(1234.5, 2)) === 1234.5, F.fmt(12000, 5));
  F.setDecimal('.');
  ok('C2 a decimal point chosen in Portuguese: 12,000 and 1.5, and 1,5 refused', nums(['12,000', '1.5', '1,234.5']) === '12000 1.5 1234.5' && Number.isNaN(F.parseNum('1,5')) && F.fmt(12000, 5) === '12,000' && F.fixed(1234.5, 1) === '1,234.5', F.fmt(12000, 5));
  lang('en');
  ok('C2 English keeps the chosen point', F.decimalSep() === '.' && F.fmt(1234.5, 5) === '1,234.5');
  F.setDecimal(',');
  ok('C2 a decimal comma chosen in English', F.fmt(1234.5, 5) === '1.234,5' && F.parseNum('1.234,5') === 1234.5 && Number.isNaN(F.parseNum('1.5')));
  F.setDecimal(null);
  ok('C2 without a choice, English has the point', F.decimalSep() === '.' && F.parseNum('1.5') === 1.5 && Number.isNaN(F.parseNum('1,5')));
  lang('es');
  ok('C2 and Spanish the comma', F.decimalSep() === ',' && F.parseNum('1,5') === 1.5);
  // review of e6b8f15, item 20: two cells of a spreadsheet pasted in one field are not one number
  ok('C2 a tab, a line break or a space inside is not a number (300 and 12 were read as 30012)',
    ['300\t12', '300\n12', '300 12', '1 200'].every((x) => Number.isNaN(F.parseNum(x))) && F.parseNum(' 1200\n') === 1200);
  ok('C2 … a cell refuses it too, and a paste in a table still splits its columns', r('300\t12') === '{"error":"invalid"}'
    && JSON.stringify(PT.parsePaste('300\t12\n400 5\t13', 2)) === '{"error":{"line":2,"col":0,"kind":"invalid","text":"400 5"}}'
    && JSON.stringify(PT.parsePaste('300\t12\n400\t13', 2).cols) === '[[300,400],[12,13]]');
  lang('pt-BR');
  ok('C2 a zero typed is a number', NC.read('0').value === 0 && NC.read('0,0').value === 0);
  ok('C3 an empty cell that stands for a value (the bottom of a reservoir)', NC.read('', { empty: null }).value === null);
  const where = NC.where(NC.row(2), 'Altura', 'm');
  ok('C4 the cell in words: row, quantity and unit', where === 'Linha 2 · Altura (m)', where);
  const msg = NC.message({ where, value: 46.5 }, 'abc', 'invalid');
  ok('C4 the message tells the text refused and the value Esc brings back', msg === 'Linha 2 · Altura (m): “abc” não é um número, e o valor anterior continua valendo. Esc restaura 46,5.', msg);
  ok('C4 an empty cell has its own message', NC.message({ where, value: 46.5 }, '', 'empty').startsWith('Linha 2 · Altura (m): a célula está vazia'));
  ok('C4 a quantity named with markup is told in plain text', NC.where('P3', 'K<sub>out</sub>') === 'P3 · Kout');
}

// ------------------------------------------------------------ the cell in a table
console.log('\nThe cell keeps the value before');
{
  const commits = [];
  const errs = NC.errors();
  const mk = (value) => NC.input({ id: 'cv-j:2-curve-y-1', aria: 'Altura do ponto 2', value, errs, where: 'Linha 2 · Altura (m)', onCommit: (n) => commits.push(n) });
  let inp = mk(46.5);
  ok('T1 the cell shows the value of the model', inp.value === '46,5' && !inp.hasAttribute('aria-invalid'));
  inp.value = ''; inp.fire('change');
  ok('T2 an empty cell writes nothing', commits.length === 0);
  ok('T2 it is marked invalid, tied to its message under the table', inp.getAttribute('aria-invalid') === 'true' && inp.getAttribute('aria-describedby') === 'cv-j:2-curve-y-1-err' && errs.children.length === 1 && errs.children[0].textContent.includes('Linha 2 · Altura (m)'));
  inp.value = 'abc'; inp.fire('change');
  ok('T3 a text that is not a number writes nothing, and the message follows it', commits.length === 0 && errs.children.length === 1 && errs.children[0].textContent.includes('“abc”'));
  // the panel drawn again (a run that ends draws everything again): the text is still there, with its message
  const errs2 = NC.errors();
  const again = NC.input({ id: 'cv-j:2-curve-y-1', aria: 'x', value: 46.5, errs: errs2, where: 'Linha 2 · Altura (m)', onCommit: (n) => commits.push(n) });
  ok('T4 the draft outlives a redraw of the panel', again.value === 'abc' && again.getAttribute('aria-invalid') === 'true' && errs2.children.length === 1);
  const esc = again.fire('keydown', { key: 'Escape' });
  ok('T5 Esc brings the value before back and clears the message', again.value === '46,5' && !again.hasAttribute('aria-invalid') && errs2.children.length === 0 && commits.length === 0);
  ok('T5 and keeps the Esc to itself (the window around stays open)', esc.stopped && esc.prevented);
  const calm = again.fire('keydown', { key: 'Escape' });
  ok('T5 Esc on a cell as it was lets the key go on', !calm.stopped);
  const after = NC.input({ id: 'cv-j:2-curve-y-1', aria: 'x', value: 46.5, errs: NC.errors(), where: 'w', onCommit: () => {} });
  ok('T5 the draft is gone after Esc', after.value === '46,5');
  inp = mk(46.5);
  inp.value = '45,5'; inp.fire('change');
  ok('T6 a number is written once', commits.length === 1 && commits[0] === 45.5);
  inp = mk(46.5);
  inp.value = '46,50'; inp.fire('change');
  ok('T6 the same number written another way writes nothing', commits.length === 1 && inp.value === '46,5');
  const z = []; const zc = NC.input({ id: 'tf-table-x-0', aria: 't', value: 5, errs: NC.errors(), where: 'w', onCommit: (n) => z.push(n) });
  zc.value = '0'; zc.fire('change');
  ok('T7 a zero typed is written', z.length === 1 && z[0] === 0);
  // a draft whose value changed in the model since (undo, another scenario) is dropped
  inp = mk(46.5); inp.value = 'abc'; inp.fire('change');
  const moved = mk(40);
  ok('T8 a draft is dropped when the model has another value now', moved.value === '40' && !moved.hasAttribute('aria-invalid'));
  inp = mk(46.5); inp.value = 'abc'; inp.fire('change');
  NC.clearDrafts();
  ok('T8 opening another model drops every draft', mk(46.5).value === '46,5');
  const b = []; const bottom = NC.input({ id: 'pk-1-1-elev', aria: 'e', value: 2, empty: null, errs: NC.errors(), where: 'w', onCommit: (n) => b.push(n) });
  bottom.value = ''; bottom.fire('change');
  ok('T9 an empty cell that stands for the bottom is written as such', b.length === 1 && b[0] === null);
}

console.log('\nNo cell writes zero for a text that is not a number');
{
  const files = ['src/ui/inspector/curve-editor.js', 'src/ui/time/point-table.js', 'src/ui/inspector/fittings-editor.js', 'src/ui/inspector/pipe-losses-table.js'];
  for (const f of files) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
    ok(`Z1 ${f}: its cells go through numCell`, !/isFinite\(n\) \? n : 0/.test(s) && /NC\.input\(/.test(s));
  }
}

// ------------------------------------------------------------ a paste from a spreadsheet
console.log('\nA paste checks every line first');
{
  const P = (text, n = 2) => PT.parsePaste(text, n);
  const cols = (r) => JSON.stringify(r.cols);
  const labels = ['Hora', 'Preço por kWh'];
  let r = P('0\t0,50\n8\t\n18\t1,20');
  ok('P1 a missing price refuses the whole paste, by its line and column', r.error && r.error.line === 2 && r.error.col === 1 && r.error.kind === 'missing', JSON.stringify(r));
  const m = PT.pasteMessage(r.error, labels);
  ok('P1 the message names the line and the column', m === 'Linha 2 · Preço por kWh: falta o valor.', m);
  r = P('0\t0,50\n8\t0,80\n18\t1,20');
  ok('P2 complete, the three points in the order pasted', cols(r) === '[[0,8,18],[0.5,0.8,1.2]]', cols(r));
  ok('P3 blank lines at the end of the copy', cols(P('0\t0,50\n8\t0,80\n\n\r\n')) === '[[0,8],[0.5,0.8]]');
  r = P('0\t\t5\n1\t2\t3', 3);
  ok('P4 three columns, the middle one empty: refused at its column', r.error && r.error.line === 1 && r.error.col === 1 && r.error.kind === 'missing', JSON.stringify(r));
  r = P('\t5');
  ok('P4 an empty first cell stays in its column', r.error && r.error.col === 0 && r.error.kind === 'missing');
  ok('P5 a price of zero is a price', cols(P('0\t0\n12\t0,0')) === '[[0,12],[0,0]]');
  r = P('0\tabc');
  ok('P6 a text that is not a number', r.error && r.error.kind === 'invalid' && r.error.text === 'abc' && PT.pasteMessage(r.error, labels) === 'Linha 1 · Preço por kWh: “abc” não é um número.');
  r = P('0\t1\t2');
  ok('P7 a column too many is refused', r.error && r.error.kind === 'columns' && r.error.has === 3 && PT.pasteMessage(r.error, labels) === 'Linha 1: 3 colunas, e a tabela tem 2.');
  ok('P7 empty cells after the last column say nothing', cols(P('0\t1\t\t\n2\t3\t')) === '[[0,2],[1,3]]');
  r = P('0;0,5\n8;');
  ok('P8 semicolons keep an empty cell too', r.error && r.error.line === 2 && r.error.col === 1);
  ok('P9 numbers between spaces', cols(P('0 0,5\n8   0,8')) === '[[0,8],[0.5,0.8]]');
  ok('P9 a comma between numbers with a point is refused with a decimal comma', P('0,0.5\n8,0.8').error && P('0,0.5\n8,0.8').error.kind === 'invalid');
  PumpIt.ui.format.setDecimal('.');
  ok('P9 … and read with a decimal point', cols(P('0,0.5\n8,0.8')) === '[[0,8],[0.5,0.8]]');
  PumpIt.ui.format.setDecimal(null);
  r = P('0 0,5\n8');
  ok('P9 a line short of a number, between spaces', r.error && r.error.line === 2 && r.error.col === 1);
  ok('P10 blank lines in the middle are skipped, and the lines keep their numbers', P('0\t1\n\n2\tx').error.line === 3);
  ok('P11 nothing pasted', P('').none && P('\n \n').none);
}

lang('en');
{
  const m = PT.pasteMessage({ line: 2, col: 1, kind: 'missing' }, ['Time', 'Price per kWh']);
  ok('L1 the messages in English', m === 'Row 2 · Price per kWh: the value is missing.', m);
}

// ------------------------------------------------------------ the history when the model is replaced
// The application state, the editing and the files of the app, with the drawing, the views and the calculation left
// out: what they are asked is counted.
console.log('\nThe history when another model comes');
{
  const c2 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P2 = c2.PumpIt;
  const UI = P2.ui, M = P2.model;
  const toasts = [];
  let drops = 0, boom = false;
  UI.dialogs = { toast: (s) => toasts.push(s) };
  UI.canvas = { dropDraft: () => { drops++; } };
  UI.scene3d = { carryView() {}, ensureVisible() {} };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c2, { filename: f });
  run('src/ui/app/state.js');
  const app = P2.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/files.js');
  run('src/ui/results/column-setup.js');
  app.recalc = () => { if (boom) throw new Error('boom'); };
  app.renderAll = () => {};
  app.save = () => {};
  app.changed = () => { app.version++; };
  app.pruneSelection = () => {};
  c2.requestAnimationFrame = () => {};
  P2.i18n.setLanguage('pt-BR');

  const titled = (s) => Object.assign(M.newModel(), { title: s });
  app.loadModel(titled('T0'));
  const title = () => app.model.title;
  // the reproduction of the review: a title changed, undone, then a file refused
  app.pushUndo(); app.model.title = 'T1';
  app.undo();
  const st = () => `${app.undoStack.length}/${app.redoStack.length}`;
  const before = st();
  let threw = false;
  try { app.replaceModel({ format: 'pumpit-profile', version: 1, outputs: {}, templates: [] }); } catch (e) { threw = true; }
  ok('H1 a file that is not a model is refused', threw && title() === 'T0');
  ok('H1 the undo and the redo stacks are as they were', st() === before && before === '0/1', st());
  app.redo();
  ok('H1 redo still brings the new title back', title() === 'T1');
  app.undo();
  ok('H1 and undo the first one', title() === 'T0');

  boom = true; threw = false;
  try { app.replaceModel(titled('X')); } catch (e) { threw = true; }
  boom = false;
  ok('H2 a model that fails to calculate leaves the model and the history', threw && title() === 'T0' && st() === '0/1', st());

  for (let i = 0; i < 80; i++) app.pushUndo();
  app.undoStack[0] = { json: JSON.stringify(titled('oldest')), gen: app.modelGen };
  threw = false;
  try { app.replaceModel({ pipes: 'x' }); } catch (e) { threw = true; }
  ok('H3 a full undo stack keeps its oldest step when a model is refused', threw && app.undoStack.length === 80 && JSON.parse(app.undoStack[0].json).title === 'oldest');
  app.undoStack = []; app.redoStack = ['{}'];

  app.replaceModel(titled('T2'));
  ok('H4 a model accepted is one step of the history', title() === 'T2' && st() === '1/0', st());
  app.undo();
  ok('H4 undo brings the model before back', title() === 'T0');

  const profileText = (() => { toasts.length = 0; const r = UI.files.profileRefused({ format: 'pumpit-profile' }); return r && toasts[0]; })();
  ok('H5 a profile of columns is pointed to where it opens', profileText === 'Este arquivo é um perfil de colunas de resultados, e não um modelo. Ele entra por Resultados → Colunas → Importar perfil.', profileText);
  ok('H5 a model is not a profile', UI.files.profileRefused(titled('Y')) === false);

  drops = 0;
  app.replaceModel(titled('T3')); app.undo(); app.redo();
  ok('H6 the pipe being drawn is dropped by another model, by undo and by redo', drops === 3, String(drops));

  // a pipe only between junctions of the model
  app.loadModel(M.newModel());
  const a = app.addJunction('branch', 0, 0), b = app.addJunction('branch', 100, 0);
  const n = app.undoStack.length;
  ok('H7 a pipe towards a junction that is not in the model is refused', app.addPipe(a, 99) === null && app.addPipe(98, b) === null && app.model.pipes.length === 0);
  ok('H7 and the history stays as it was', app.undoStack.length === n);
  const p = app.addPipe(a, b);
  ok('H7 a pipe between two junctions of the model', p !== null && app.model.pipes.length === 1 && app.model.pipes[0].up === a && app.model.pipes[0].down === b);
}

// ------------------------------------------------------------ the legend and the values of a chart
console.log('\nThe legend draws the line of each series, and the values open under the chart');
{
  const P = load(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/charts/line-chart.js']);
  const LC = P.ui.lineChart, fmt = (v) => P.ui.format.fmt(v, 5), lang = (l) => P.i18n.setLanguage(l);
  const series = [
    { name: 'Static', pts: [[0, 100], [10, 90], [10, 80], [20, 70]], color: 'var(--accent)' },
    { name: 'Stagnation', pts: [[0, 102], [20, 72]], color: '#c0612b', dash: '6 4' },
    { name: 'Vapour', pts: [[0, 3], [20, 3]], color: 'var(--crit)', dash: '2 4', width: 1.6 },
    { name: 'Curve', pts: [[0, 1], [5, 2]], color: 'red', marker: true },
  ];
  const html = LC.lineChart({ title: 'Profile', xLabel: 'x', yLabel: 'y', series });
  const legend = html.slice(html.indexOf('chart-legend'));
  const swatches = legend.match(/<svg class="swatch"[^]*?<\/svg>/g) || [];
  ok('I1 one sample per named series', swatches.length === 4, String(swatches.length));
  ok('I1 a solid line has no dashes', !/stroke-dasharray/.test(swatches[0]) && /stroke-width="2.4"/.test(swatches[0]));
  ok('I1 the dashes and the width of the series', /stroke-dasharray="6 4"/.test(swatches[1]) && /stroke-dasharray="2 4"/.test(swatches[2]) && /stroke-width="1.6"/.test(swatches[2]));
  ok('I1 the marker of a series with markers', /<circle/.test(swatches[3]) && !/<circle/.test(swatches[0]));
  ok('I1 the samples are hidden from screen readers (the name is the text)', swatches.every((s) => /aria-hidden="true"/.test(s)));

  lang('en');
  const tbl = LC.valuesTable({ id: 'v', summary: 'See the values', xHead: 'Distance (m)', yHead: 'Pressure (kPa)', series: series.slice(0, 3) });
  const rows = tbl.match(/<tr><td/g) || [];
  ok('I2 the values open in a <details> with its summary', /^<details class="chart-values" id="v">/.test(tbl) && /<summary>See the values<\/summary>/.test(tbl) && !/ open/.test(tbl.slice(0, 40)));
  ok('I2 the headings give the series, the distance and the quantity with their units', /<th class="txt">Series<\/th><th>Distance \(m\)<\/th><th>Pressure \(kPa\)<\/th>/.test(tbl));
  ok('I2 one row per point, a step at the same distance kept as two rows', rows.length === 8, String(rows.length));
  const cell = (x, y) => `<td class="num">${fmt(x)}</td><td class="num">${fmt(y)}</td>`;
  ok('I2 both values at the step, in the format of the tables', tbl.includes(cell(10, 90)) && tbl.includes(cell(10, 80)), fmt(10));
  ok('I2 a point repeated exactly is shown once', (LC.valuesTable({ summary: 's', xHead: 'x', yHead: 'y', series: [{ name: 'A', pts: [[0, 1], [5, 2], [5, 2], [9, 3]] }] }).match(/<tr><td/g) || []).length === 3);
  ok('I2 shown open when asked', / open>/.test(LC.valuesTable({ summary: 's', xHead: 'x', yHead: 'y', series, open: true }).slice(0, 60)));
  ok('I2 nothing without points', LC.valuesTable({ summary: 's', xHead: 'x', yHead: 'y', series: [{ name: 'A', pts: [] }] }) === '');
  const esc = LC.valuesTable({ summary: '<b>', xHead: 'x', yHead: 'y', series: [{ name: '<i>P1</i>', pts: [[0, 1]] }] });
  ok('I2 the names are escaped', !/<i>P1/.test(esc) && !/<summary><b>/.test(esc));
  lang('pt-BR');
  ok('I2 the heading of the series follows the language', /<th class="txt">Série<\/th>/.test(LC.valuesTable({ summary: 's', xHead: 'x', yHead: 'y', series })));
  lang('en');
}

// ------------------------------------------------------------ the instant of an export to Excel
console.log('\nAn export at the time cursor says which step its tables come from');
{
  const c3 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js']);
  const P3 = c3.PumpIt, UI = P3.ui;
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c3, { filename: f });
  UI.dialogs = { toast() {} };
  P3.app = P3.app || {};
  run('src/ui/common/download.js');
  UI.resultCatalog = { TABLES: [] }; // no tables of objects: the sheets around them are what is checked
  run('src/ui/results/export.js');
  const app = P3.app, E = UI.resultExport;
  P3.i18n.setLanguage('pt-BR');
  // the tables, the series and the file are counted, not built
  let book = null, file = null, run1 = null;
  UI.timeResults = { sheets: () => (run1 ? [{ name: 'Séries', columns: [], rows: [] }] : []) };
  UI.surgeResults = { sheets: () => [] };
  UI.timeFormat = { clock: (s) => (s === 3600 ? '01:00:00' : '00:00:00') };
  UI.xlsx = { workbook: (o) => { book = o; return 'blob'; } };
  UI.download.saveFile = (name) => { file = name; };
  app.model = { title: 'Bombeamento entre tanques' };
  app.scenario = () => ({ name: 'Base' });
  app.okResults = () => ({ ok: true });
  app.eff = () => ({});
  let cur = 0;
  app.timeRun = () => run1;
  app.cursorIndex = () => cur;
  app.cursorTime = () => run1.times[cur];
  const ctxRows = () => book.sheets[book.sheets.length - 1];
  const val = (label) => (ctxRows().rows.find((r) => r[0] === label) || [])[1];

  app.exportResultsXlsx();
  ok('J1 the steady state keeps its file name', file === 'Bombeamento entre tanques - Base - resultados.xlsx', file);
  ok('J1 and ends with the Context sheet', ctxRows().name === 'Contexto' && val('Análise') === 'Regime permanente' && val('Modelo') === 'Bombeamento entre tanques' && val('Cenário') === 'Base');
  ok('J1 with no time nor step', val('Instante do cursor de tempo') === undefined && val('Tabelas de objetos') === 'Resultados do regime permanente');

  run1 = { times: [0, 600, 1200, 1800, 2400, 3000, 3600] };
  cur = 0;
  app.exportResultsXlsx();
  const f0 = file;
  ok('J2 at 0 h: the time in the name', f0 === 'Bombeamento entre tanques - Base - resultados - t 0 s.xlsx', f0);
  ok('J2 at 0 h: 0 s and step 0, as numbers', val('Instante do cursor de tempo') === 0 && val('Passo da simulação do cursor de tempo') === 0 && val('Análise') === 'Simulação no tempo');
  ok('J2 the series stay, before the Context sheet', book.sheets.length === 2 && book.sheets[0].name === 'Séries');
  cur = 6;
  app.exportResultsXlsx();
  ok('J2 at 1 h: another name', file === 'Bombeamento entre tanques - Base - resultados - t 3600 s.xlsx' && file !== f0, file);
  ok('J2 at 1 h: 3600 s, its clock and step 6', val('Instante do cursor de tempo') === 3600 && val('Instante do cursor de tempo (relógio)') === '01:00:00' && val('Passo da simulação do cursor de tempo') === 6);
  ok('J2 the unit of the time is the second', ctxRows().rows.find((r) => r[0] === 'Instante do cursor de tempo')[2] === 's');
  ok('J2 every step recorded: the sample is the step', val('Índice da amostra gravada do cursor de tempo (a partir de 0)') === 6);
  ok('J3 a time with decimals in a file name', E.timeSuffix(0.5) === 't 0.5 s' && E.timeSuffix(86400) === 't 86400 s' && E.timeSuffix(0.1 + 0.2) === 't 0.3 s');
  const cols = ctxRows().columns;
  ok('J3 the values are real numbers in the sheet (a number format on the value column)', cols[1].format !== 'text' && cols[0].format === 'text');

  // one step in three recorded (item 10 of the bug report): the step of the simulation and the index of the sample
  run1 = { times: [0, 1800, 3600], steps: [0, 3, 6], exact: [0, 0, 0] };
  const stepOf = () => [val('Passo da simulação do cursor de tempo'), val('Índice da amostra gravada do cursor de tempo (a partir de 0)')].join('/');
  cur = 1; app.exportResultsXlsx();
  ok('J5 recorded every 3 steps, at 30 min: step 3, sample 1', val('Instante do cursor de tempo') === 1800 && stepOf() === '3/1', stepOf());
  cur = 2; app.exportResultsXlsx();
  ok('J5 at 60 min: step 6, sample 2', val('Instante do cursor de tempo') === 3600 && stepOf() === '6/2' && val('Instante exato de um evento') === undefined, stepOf());
  // a sample at the exact time of an event between steps 1 and 2, as the time bar tells it
  run1 = { times: [0, 600, 750, 1200], steps: [0, 1, 1, 2], exact: [0, 0, 1, 0] };
  cur = 2; app.exportResultsXlsx();
  ok('J5 a sample at the exact time of an event: between steps 1 and 2', stepOf() === '1/2' && val('Instante exato de um evento') === 'entre os passos 1 e 2', stepOf());
  // the file itself: the Context sheet read back from the .xlsx written
  const stub = UI.xlsx;
  run('src/ui/common/xlsx.js');
  // a Blob that keeps its parts, to read the file back at once
  c3.Blob = class { constructor(parts) { this.parts = parts; } };
  c3.TextEncoder = TextEncoder;
  const realBook = UI.xlsx.workbook(book);
  const bytes = Buffer.concat(realBook.parts.map((p) => (typeof p === 'string' ? Buffer.from(p) : Buffer.from(p.buffer, p.byteOffset, p.byteLength)))).toString('utf8');
  const sheetsXml = bytes.split('<worksheet').slice(1);
  const last = sheetsXml[sheetsXml.length - 1];
  // the cells of the row that starts with a label: numbers as <v>, texts as <t>
  const cells = (label) => {
    const row = last.split('</row>').find((r) => r.includes(`<t>${label}</t>`));
    return row ? [...row.matchAll(/<v>([^<]*)<\/v>|<t>([^<]*)<\/t>/g)].map((m) => m[1] ?? m[2]) : null;
  };
  ok('J6 the .xlsx written: its Context sheet has step 1, the exact event and sample 2', JSON.stringify(cells('Passo da simulação do cursor de tempo')) === '["Passo da simulação do cursor de tempo","1",""]'
    && JSON.stringify(cells('Índice da amostra gravada do cursor de tempo (a partir de 0)')) === '["Índice da amostra gravada do cursor de tempo (a partir de 0)","2",""]'
    && cells('Instante exato de um evento')[1] === 'entre os passos 1 e 2', JSON.stringify(cells('Passo da simulação do cursor de tempo')));

  UI.xlsx = stub;
  run1 = null;
  UI.surgeResults = { sheets: () => [{ name: 'Golpe', columns: [], rows: [] }] };
  app.exportResultsXlsx();
  ok('J4 with the water hammer the tables are of the steady state', val('Análise') === 'Golpe de aríete' && val('Tabelas de objetos') === 'Resultados do regime permanente' && !/ t /.test(file));
}

// ------------------------------------------------------------ the differences of a scenario
console.log('\nThe differences of a scenario are named and written as the inspector does');
{
  const c4 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const P4 = c4.PumpIt, UI = P4.ui;
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c4, { filename: f });
  UI.dialogs = { toast() {}, modal() {}, askText() {}, confirmBox() {} };
  P4.app = Object.assign(P4.app || {}, { getVal: (k, p) => (p === 'mode' ? 'curve' : 90), isOv: () => false });
  run('src/ui/inspector/forms.js');
  run('src/ui/topbar/scenarios.js');
  P4.i18n.setLanguage('pt-BR');
  const Fm = UI.forms, S = UI.scenarios;

  // the fields built while describe runs: label and what reads the value; nothing is kept outside it
  const got = Fm.describe(() => {
    Fm.num('j:2', 'speed', 'Rotação', { suffix: '%' });
    Fm.sel('j:2', 'mode', 'Modo', [['curve', 'Curva'], ['fixedFlow', 'Vazão fixa']]);
    Fm.remember('j:2', 'curve', { label: 'Curva de altura', curve: { xCat: 'volFlow', yCat: 'head', yName: 'Altura' } });
  });
  ok('K1 describe gives the label and the suffix of a number', got['j:2|speed'] && got['j:2|speed'].label === 'Rotação' && got['j:2|speed'].suffix === '%');
  ok('K1 the options of a list and the axes of a curve', got['j:2|mode'].options.length === 2 && got['j:2|curve'].curve.yName === 'Altura');
  ok('K1 fields built outside describe are not kept', Object.keys(Fm.describe(() => {})).length === 0 && (Fm.num('j:9', 'x', 'X'), true) && !Fm.describe(() => {})['j:9|x']);

  const fmt = (v) => P4.ui.format.inputStr(v);
  ok('K2 a speed as the inspector: 90% and 100%', S.showValue(90, got['j:2|speed']) === '90%' && S.showValue(100, got['j:2|speed']) === '100%');
  ok('K2 a quantity as typed, with its unit', S.showValue({ value: 46.5, unit: 'm' }) === `${fmt(46.5)} m`, S.showValue({ value: 46.5, unit: 'm' }));
  ok('K2 an option by its text, a check box by yes or no', S.showValue('fixedFlow', got['j:2|mode']) === 'Vazão fixa' && S.showValue(true) === 'sim' && S.showValue(false) === 'não');
  ok('K2 a value not there, and a curve by its points', S.showValue(undefined) === '—' && S.showValue({ x: [0, 40, 80], y: [1, 2, 3] }) === '3 pontos');

  const o = got['j:2|curve'].curve;
  const parent = { x: [0, 40, 80, 120], y: [48, 46.5, 41, 33], xUnit: 'm³/h', yUnit: 'm', fit: '2' };
  const one = S.curveDiff(Object.assign({}, parent, { y: [48, 45.5, 41, 33] }), parent, o);
  ok('K3 one point changed: Altura a 40 m³/h, 45,5 m here and 46,5 m in the parent', one.length === 1 && one[0].label === `Altura a ${fmt(40)} m³/h` && one[0].here === `${fmt(45.5)} m` && one[0].parent === `${fmt(46.5)} m`, JSON.stringify(one));
  ok('K3 the same curve has no rows', S.curveDiff(parent, parent, o).length === 0);
  const add = S.curveDiff(Object.assign({}, parent, { x: [0, 40, 60, 80, 120], y: [48, 46.5, 44, 41, 33] }), parent, o);
  ok('K3 a point added', add.length === 1 && add[0].label === `Ponto incluído a ${fmt(60)} m³/h` && add[0].parent === '—');
  const rem = S.curveDiff(Object.assign({}, parent, { x: [0, 40, 120], y: [48, 46.5, 33] }), parent, o);
  ok('K3 a point removed', rem.length === 1 && rem[0].label === `Ponto removido a ${fmt(80)} m³/h` && rem[0].here === '—' && rem[0].parent === `${fmt(41)} m`);
  // the same curve typed in L/s and ft: no point changed, but the units differ and each side keeps its own
  const ls = { x: [0, 40 / 3.6, 80 / 3.6, 120 / 3.6], y: [48, 46.5, 41, 33].map((h) => h / 0.3048), xUnit: 'L/s', yUnit: 'ft', fit: '2' };
  const u = S.curveDiff(ls, parent, o);
  ok('K4 flows matched in SI across units: only the units differ', u.length === 1 && u[0].label === 'Unidades' && u[0].here === 'L/s · ft' && u[0].parent === 'm³/h · m', JSON.stringify(u));
  const uf = S.curveDiff(Object.assign({}, ls, { y: ls.y.map((v, i) => (i === 1 ? 45.5 / 0.3048 : v)) }), parent, o);
  ok('K4 a changed point in other units shows each value in the units of its curve', uf.length === 2 && uf[0].here.endsWith(' ft') && uf[0].parent === `${fmt(46.5)} m`);
  const fit = S.curveDiff(Object.assign({}, parent, { fit: 'xy' }), parent, o);
  ok('K4 a different fit', fit.length === 1 && fit[0].label === 'Tipo de ajuste');
  ok('K4 a curve where the parent has none: every point added', S.curveDiff(parent, undefined, o).length === 4);
  P4.i18n.setLanguage('en');
}

// ------------------------------------------------------------ back to a scenario while the water hammer runs
// The calculation, the run of the water hammer and the scenario switch of the app, on the gravity example, with the
// run itself replaced by one of a few slices and the timers run by hand: two switches in the same cycle, as the
// keyboard on the scenario list does, and back to the child.
console.log('\nBack to a scenario, its water hammer starts again or keeps its result');
{
  const c5 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const P5 = c5.PumpIt, UI = P5.ui, M = P5.model;
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c5, { filename: f });
  const timers = [];
  c5.setTimeout = (fn) => { timers.push(fn); };
  c5.performance = { now: () => 0 };
  const flush = (n = Infinity) => { while (n-- > 0 && timers.length) timers.shift()(); };
  // a run of the water hammer in four slices
  let made = 0, cancelled = 0;
  P5.surge.start = () => {
    made++;
    return { k: 0, N: 100, stopped: false, step() { this.k += 25; return { done: this.k >= this.N }; }, cancel() { cancelled++; this.stopped = true; }, result() { return { ok: true, times: [0, 1], stopped: this.stopped, n: made }; } };
  };
  const nodes = {};
  UI.dom = Object.assign({}, UI.dom, { $: (sel) => nodes[sel] || (nodes[sel] = new Node('select')) });
  UI.dialogs = { toast() {}, modal() {}, askText() {}, confirmBox() {} };
  UI.surgeBar = { renderProgress() {} };
  const m = P5.examples.get('gravity').build();
  m.solution.surge = Object.assign(P5.surge.inputs.newControl(), { on: true });
  const alt = M.addScenario(m, 'base', 'Alternativa');
  const app = Object.assign(P5.app || (P5.app = {}), {
    model: m, version: 1, results: {}, save() {}, renderAll() {}, startTime() {}, timeResult: () => null, timeProgress: () => null,
    eff: () => M.effective(m, m.scenarios.current), validation: () => ({ ok: true }),
  });
  app.steadyResults = () => app.results[m.scenarios.current] || null;
  run('src/ui/app/calculation.js');
  run('src/ui/surge/run.js');
  run('src/ui/topbar/scenarios.js');
  UI.scenarios.bind();
  let starts = 0;
  const startSurge = app.startSurge;
  app.startSurge = () => { starts++; startSurge(); };
  const sel = nodes['#scenario-select'];
  const go = (sid) => { sel.value = sid; sel.fire('change'); };

  app.recalc(); flush();
  const baseRun = app.surgeResult();
  ok('L1 the base has its steady state and its water hammer', app.steadyResults().ok && baseRun && baseRun.ok && !baseRun.stopped);
  go(alt.id); flush(1);
  const progress = app.surgeProgress();
  ok('L2 in the child, its steady state is calculated and its water hammer is going', app.steadyResults().ok && progress && progress.k === 25, JSON.stringify(progress));
  go('base');
  ok('L2 back in the base in the same cycle: its result is kept, nothing starts', app.surgeResult() === baseRun && !app.surgeProgress() && starts === 2, String(starts));
  flush();
  ok('L2 the run of the child stops without a result', cancelled === 1 && !app.surgeRuns[alt.id]);
  go(alt.id);
  ok('L3 back in the child with its steady state: its water hammer starts again', starts === 3 && !!app.surgeProgress());
  flush();
  ok('L3 and gives its result, so its cursor and tab come back', app.surgeRun() && app.surgeResult().ok && !app.surgeResult().stopped);
  const altRun = app.surgeResult();
  go('base'); go(alt.id);
  ok('L4 a complete result is kept on the way back', starts === 3 && app.surgeResult() === altRun);
  app.startSurge(); flush(1); app.cancelSurge();
  const stopped = app.surgeResult();
  go('base'); go(alt.id);
  ok('L4 a run stopped by the user is kept as stopped', stopped && stopped.stopped && app.surgeResult() === stopped && starts === 4, String(starts));
  app.surgeRuns[alt.id] = { ok: false, error: 'refused' };
  go('base'); go(alt.id);
  ok('L4 a refused run keeps its error', starts === 4 && app.surgeResult().error === 'refused');
  go('base');
  ok('L5 the base still shows its own result', app.surgeResult() === baseRun);
}

// ------------------------------------------------------------ a physical quantity an action must not change
// The editing of the app on the example of pumping between tanks, in its 90 % speed scenario: the material of a pipe
// back from the parent, the ambient pressure converted to a gauge unit and the basis of a table over time.
console.log('\nA restore, a conversion and a change of basis keep the physics');
{
  const c6 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P6 = c6.PumpIt, UI = P6.ui, M = P6.model, U = P6.units, D = P6.data;
  const toasts = [];
  UI.dialogs = { toast: (s) => toasts.push(s), modal() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.inspector = { addSection() {} };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c6, { filename: f });
  run('src/ui/app/state.js');
  const app = P6.app;
  run('src/ui/app/editing.js');
  run('src/ui/inspector/value-convert.js');
  run('src/ui/time/data-section.js');
  let renders = 0;
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll: () => { renders++; }, save() {}, okResults: () => null });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  P6.i18n.setLanguage('pt-BR');
  const fresh = (sid = 's1') => { app.model = P6.examples.get('pump').build(); app.model.scenarios.current = sid; app.undoStack = []; app.redoStack = []; };
  const pipe = () => M.getObj(app.eff(), 'p:1');
  const dmm = () => { const g = pipe().geometry; return U.toSI(g.d.value, g.d.unit, 'length') * 1000; };
  const flow = (m = app.model, sid = m.scenarios.current) => P6.solver.run(M.effective(m, sid)).pipes[1].Q * 3600;
  const own = (sid = 's1') => Object.keys(app.model.scenarios.list.find((s) => s.id === sid).overrides).filter((k) => k.startsWith('p:1|')).sort().join(',');
  const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

  // item 1: the nominal size back from the parent brings its bore back
  fresh();
  const q0 = flow();
  ok('M1 the pipe of the child as in the base: 6", 154.05 mm, 89.29 m³/h', pipe().material.nps === '6' && near(dmm(), 154.05) && near(q0, 89.294, 1e-4), q0.toFixed(3));
  app.setVal('p:1', 'material.nps', '2');
  const q2 = flow();
  ok('M1 2" in the child: 52.50 mm and 44.62 m³/h', near(dmm(), 52.5) && near(q2, 44.62, 1e-3), `${dmm()} ${q2.toFixed(3)}`);
  app.clearOv('p:1', 'material.nps');
  ok('M1 the size restored: 6", 154.05 mm and the flow of the base', pipe().material.nps === '6' && near(dmm(), 154.05) && near(flow(), q0), `${dmm()} ${flow().toFixed(3)}`);
  ok('M1 nothing of the pipe is left changed in the child', own() === '', own());
  const reopened = JSON.parse(JSON.stringify(app.model));
  ok('M1 saved and opened again: the same flow', near(flow(reopened, 's1'), q0));
  app.undo();
  ok('M1 one undo brings back the 2" line', pipe().material.nps === '2' && near(dmm(), 52.5) && near(flow(), q2));
  app.redo();
  ok('M1 and redo the restored 6"', pipe().material.nps === '6' && near(dmm(), 154.05));
  // a series with another wall
  app.setVal('p:1', 'material.sch', '80');
  ok('M1 schedule 80 in the child: a thicker wall, 146.33 mm', near(dmm(), 146.33, 1e-4), String(dmm()));
  app.clearOv('p:1', 'material.sch');
  ok('M1 the schedule restored: 154.05 mm, nothing left changed', near(dmm(), 154.05) && own() === '' && near(flow(), q0), own());
  // a material back: its bore and its roughness, but a roughness of the user stays
  app.setVal('p:1', 'material.kind', 'hdpe');
  ok('M1 another material in the child changes the bore and the roughness', !near(dmm(), 154.05) && pipe().friction.eps.value !== 0.046);
  app.clearOv('p:1', 'material.kind');
  ok('M1 the material restored: steel 6", its roughness and the flow of the base', pipe().material.kind === 'steel' && pipe().material.nps === '6' && pipe().friction.eps.value === 0.046 && own() === '' && near(flow(), q0), own());
  app.setVal('p:1', 'material.kind', 'hdpe');
  app.setVal('p:1', 'friction.eps', { value: 0.2, unit: 'mm' });
  app.clearOv('p:1', 'material.kind');
  ok('M1 a roughness typed in the child stays when the material comes back', pipe().material.kind === 'steel' && near(dmm(), 154.05) && pipe().friction.eps.value === 0.2, JSON.stringify(pipe().friction.eps));
  // another change of the child stays
  fresh();
  app.setVal('p:1', 'length', { value: 30, unit: 'm' });
  app.setVal('p:1', 'material.nps', '2');
  app.clearOv('p:1', 'material.nps');
  ok('M1 a change of the child on its own stays', own() === 'p:1|length' && pipe().length.value === 30 && near(dmm(), 154.05), own());

  // review of d05430d, item 14: P3 of the pump example (NPS 5 Sch 40). A child picks Sch 80, then the base goes to
  // NPS 10: the child calculates NPS 10 Sch 80 (242.87 mm), as the same pipe chosen in one scenario does
  {
    fresh('base');
    const child = M.addScenario(app.model, 'base', 'child').id;
    const grand = M.addScenario(app.model, child, 'grandchild').id;
    const p3 = (sid) => M.getObj(M.effective(app.model, sid), 'p:3');
    const q3 = (m, sid) => P6.solver.run(M.effective(m, sid)).pipes[3].Q * 1000;
    app.model.scenarios.current = child;
    app.setVal('p:3', 'material.sch', '80');
    ok('M14 Sch 80 in the child: 122.25 mm and 29.0063 L/s', p3(child).geometry.d.value === 122.25 && near(q3(app.model, child), 29.0063, 1e-5), String(q3(app.model, child)));
    app.model.scenarios.current = 'base';
    app.setVal('p:3', 'material.nps', '10');
    const ctl = P6.examples.get('pump').build();
    // the control: NPS 10 Sch 80 typed in a single scenario (the bore of the catalogue, P-05)
    Object.assign(M.getObj(ctl, 'p:3'), { material: { kind: 'steel', nps: '10', sch: '80' }, geometry: { kind: 'circular', d: M.q(+P6.data.pipeDims({ kind: 'steel', nps: '10', sch: '80' }).id.toFixed(2), 'mm') } });
    const direct = q3(ctl, 'base');
    const saved = JSON.parse(JSON.stringify(app.model));
    ok('M14 NPS 10 in the base: the child calculates NPS 10 Sch 80, 242.87 mm and 43.0443 L/s, as the direct choice',
      p3(child).material.nps === '10' && p3(child).material.sch === '80' && p3(child).geometry.d.value === 242.87 && near(q3(app.model, child), direct, 1e-12) && near(direct, 43.0443, 1e-5),
      `${p3(child).geometry.d.value} mm ${q3(app.model, child)}`);
    ok('M14 … and so does the scenario below it, which inherits from the child', p3(grand).geometry.d.value === 242.87);
    ok('M14 the base keeps Sch 40: 254.51 mm and 43.2264 L/s', p3('base').material.sch === '40' && p3('base').geometry.d.value === 254.51 && near(q3(app.model, 'base'), 43.2264, 1e-5));
    ok('M14 saved and opened again: the same pair in the child', M.getObj(M.effective(saved, child), 'p:3').geometry.d.value === 242.87 && near(q3(saved, child), direct, 1e-12));
    app.undo();
    ok('M14 one undo brings back NPS 5 in both (122.25 mm in the child)', p3('base').material.nps === '5' && p3(child).geometry.d.value === 122.25);
    app.redo();
    // a child with a user-defined material keeps its geometry
    app.model.scenarios.current = child;
    app.setVal('p:3', 'material.kind', 'user');
    app.setVal('p:3', 'geometry.d', { value: 50, unit: 'mm' });
    app.model.scenarios.current = 'base';
    app.setVal('p:3', 'material.nps', '8');
    ok('M14 a child with a user-defined material keeps its own 50 mm', p3(child).material.kind === 'user' && p3(child).geometry.d.value === 50);
  }

  // item 2: the ambient pressure converted to a gauge unit keeps its value
  fresh('base');
  app.setVal('sys', 'patm', { value: 80, unit: 'kPa(a)' });
  const npsh = () => P6.solver.run(app.eff()).pumps[2].NPSHA;
  const n0 = npsh();
  ok('M2 80 kPa(a) of ambient pressure: NPSH available 10.485 m', near(n0, 10.485, 1e-4), n0.toFixed(4));
  const cs = UI.valueConvert.context('sys', 'patm');
  ok('M2 its own field converts against the standard atmosphere', cs.ctx.patm === U.PATM);
  const g = U.convert(80, 'kPa(a)', 'kPa(g)', 'pressure', cs.ctx);
  ok('M2 80 kPa(a) is −21.325 kPa(g) for the ambient field', near(g, -21.325), String(g));
  app.setVal('sys', 'patm', { value: Number(g.toPrecision(12)), unit: 'kPa(g)' });
  ok('M2 applied: 80 000 Pa and the same NPSH', near(U.toSI(app.eff().system.patm.value, app.eff().system.patm.unit, 'pressure'), 80000) && near(npsh(), n0), npsh().toFixed(4));
  const back = U.convert(g, 'kPa(g)', 'kPa(a)', 'pressure', UI.valueConvert.context('sys', 'patm').ctx);
  ok('M2 and back to kPa(a): 80', near(back, 80), String(back));
  const reread = JSON.parse(JSON.stringify(app.model));
  ok('M2 saved and opened again: the same NPSH', near(P6.solver.run(M.effective(reread, 'base')).pumps[2].NPSHA, n0));
  const cp = UI.valueConvert.context('j:2', 'setP');
  ok('M2 a process pressure still uses the ambient pressure of the scenario: 0 kPa(g) is 80 kPa(a)', near(U.convert(0, 'kPa(g)', 'kPa(a)', 'pressure', cp.ctx), 80));

  // item 4: the basis of the speed table of a pump, in the 90 % scenario
  fresh();
  app.model.solution.time = Object.assign(M.newTimeControl(), { on: true, start: M.q(0, 'h'), stop: M.q(1, 'h'), step: M.q(10, 'min') });
  const absolute = { use: true, what: 'speed', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1], v: [90, 81], tUnit: 'h', vUnit: '%' }], repeat: false, interp: 'linear' };
  M.setField(app.model, 's1', 'j:2', 'time', absolute);
  const last = () => {
    const eff = app.eff();
    const v = M.validate(eff);
    if (!v.ok) return { err: v.items.filter((i) => !i.ok).map((i) => i.text || JSON.stringify(i)).join('; ') };
    const r = P6.time.run(eff);
    const n = r.times.length - 1;
    return { Q: r.series.pipes[1].Q[n] * 3600, s: r.series.pumps[2].speed[n] };
  };
  const a0 = last();
  ok('M4 absolute 90 and 81: at the end 81 % and 66.455 m³/h', near(a0.s, 81) && near(a0.Q, 66.455, 1e-4), JSON.stringify(a0));
  const j2 = M.getObj(app.eff(), 'j:2'), qt = P6.junctionTypes.get('pump').time.quantities(j2, {})[0];
  const rel = UI.timeData.rebase(j2, qt, absolute.tables, 'relative');
  ok('M4 to % of the steady state: 100 and 90', rel && rel[0].v.join() === '100,90' && rel[0].vUnit === '%', rel && rel[0].v.join());
  M.setField(app.model, 's1', 'j:2', 'time', Object.assign({}, absolute, { basis: 'relative', tables: rel }));
  const a1 = last();
  ok('M4 the relative table calculates the same run', near(a1.Q, a0.Q) && near(a1.s, 81), JSON.stringify(a1));
  const abs = UI.timeData.rebase(M.getObj(app.eff(), 'j:2'), qt, rel, 'absolute');
  ok('M4 and back to absolute: 90 and 81', abs && abs[0].v.join() === '90,81', abs && abs[0].v.join());
  const stopped = Object.assign(M.clone(j2), { speed: 0 });
  ok('M4 a steady value of zero cannot be a basis: nothing is converted', UI.timeData.rebase(stopped, qt, absolute.tables, 'relative') === null);
  // own review of 5c9c0b5 (TODO): the level of an infinite reservoir is a share of its depth above its elevation, as the run
  // reads a relative table (it was a share of the elevation of the surface): 103 and 102.7 m over an elevation of 100 m are
  // 100 and 90 %, and back
  const resv = Object.assign(M.newJunction('reservoir', 9, 0, 0), { elevation: M.q(100, 'm'), liquidElev: M.q(103, 'm') });
  const qlev = P6.junctionTypes.get('reservoir').time.quantities(resv, {}).find((x) => x.what === 'level');
  const levRel = UI.timeData.rebase(resv, qlev, [{ t: [0, 1], v: [103, 102.7], tUnit: 'h', vUnit: 'm' }], 'relative');
  const levAbs = levRel && UI.timeData.rebase(resv, qlev, levRel, 'absolute');
  ok('M4 a level of a reservoir to % of its depth above its elevation: 100 and 90, and back to 103 and 102.7 m',
    !!levRel && levRel[0].v.map((x) => +x.toFixed(9)).join() === '100,90' && !!levAbs && levAbs[0].v.map((x) => +x.toFixed(9)).join() === '103,102.7',
    JSON.stringify([levRel && levRel[0].v, levAbs && levAbs[0].v]));

  // review of ab3e0d1: the quantities of a condition follow the regime; a stored one outside it shows as '—'
  const find = (n, id) => (n.id === id ? n : n.children.reduce((o, c) => o || find(c, id), null));
  const forms0 = UI.forms;
  UI.forms = Object.assign({}, forms0, { unitOptions: () => '' });
  const qSelect = (c) => { const box = UI.timeData.conditionBlock('tq', '', c, (n) => { changed.push(n); }); return find(box, 'tq-q'); };
  const changed = [];
  const html = (sel) => sel.html || sel.innerHTML || '';
  app.model = P6.examples.get('air').build();
  const gasSel = qSelect({ q: 'hgl', obj: 'p:1', end: 'in', op: '>', value: M.q(0, 'm') });
  ok('ab3e0d1 a gas: no grade line, level or surface among the quantities; the stored grade line shows as —', gasSel && !/value="(hgl|egl|tankLevel|tankVolume|surfaceElev)"/.test(html(gasSel)) && /value="pStatic"/.test(html(gasSel)) && /<option value="" selected[^>]*>—/.test(html(gasSel)), gasSel ? html(gasSel).slice(0, 160) : 'no select');
  gasSel.value = ''; (gasSel.listeners.change || []).forEach((fn) => fn());
  ok('ab3e0d1 choosing — changes nothing', changed.length === 0);
  app.model = P6.examples.get('pump').build();
  const liqSel = qSelect({ q: 'hgl', obj: 'p:1', end: 'in', op: '>', value: M.q(0, 'm') });
  ok('ab3e0d1 a liquid keeps every quantity, the grade line selected', liqSel && /value="hgl" selected/.test(html(liqSel)) && /value="tankLevel"/.test(html(liqSel)) && !/>—</.test(html(liqSel)));
  UI.forms = forms0;
}

// ------------------------------------------------------------ an input that is not possible
// An annulus whose inner diameter is negative or not less than the outer one, and a fitting with a negative quantity:
// the checklist holds the calculation, the solver refuses them on its own, and the cell of the quantity keeps the
// value before.
console.log('\nAn impossible annulus or quantity of fittings');
{
  const c7 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P7 = c7.PumpIt, UI = P7.ui, M = P7.model;
  P7.i18n.setLanguage('pt-BR');
  const near = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const mk = () => P7.examples.get('pump').build();
  const check = (m) => { const v = M.validate(M.effective(m, 'base')); return { ok: v.ok, p1: (v.undef.get('p:1') || []).join(' | ') }; };
  const flow = (m) => { const r = P7.solver.run(M.effective(m, 'base')); return r.ok ? r.pipes[1].Q * 3600 : NaN; };

  // item 5: the annulus
  const m = mk();
  const g = m.pipes[0].geometry;
  m.pipes[0].material = { kind: 'user' };
  g.kind = 'annulus'; g.dOuter = M.q(100, 'mm'); g.dInner = M.q(50, 'mm');
  ok('N1 an annulus of 100 and 50 mm: 93.39 m³/h', check(m).ok && near(flow(m), 93.39), flow(m).toFixed(2));
  const bad = P7.i18n.t('core.checklist.pipe.annulusInner');
  for (const [v, u] of [[-50, 'mm'], [100, 'mm'], [0.11, 'm']]) {
    g.dInner = M.q(v, u);
    const c = check(m);
    const r = P7.solver.run(M.effective(m, 'base'));
    ok(`N1 an inner diameter of ${v} ${u} with 100 mm outside is not an annulus`, !c.ok && c.p1 === bad && !r.ok, c.p1);
  }
  g.dOuter = M.q(0.1, 'm'); g.dInner = M.q(50, 'mm');
  ok('N1 0.10 m outside and 50 mm inside, compared in one unit: 93.39 m³/h again', check(m).ok && near(flow(m), 93.39), flow(m).toFixed(2));
  g.dInner = M.q(0, 'mm');
  ok('N1 an inner diameter of zero is a full pipe', check(m).ok);
  // a model file with the annulus that is not one
  g.dInner = M.q(-50, 'mm');
  const opened = JSON.parse(JSON.stringify(m));
  ok('N1 a file with it waits in the checklist', !check(opened).ok && check(opened).p1 === bad);

  // item 6: the quantity of a fitting
  const m2 = mk();
  m2.pipes[0].fittings.push(Object.assign(P7.data.customFitting(), { qty: 1, value: 5 }));
  const q1 = flow(m2);
  ok('N2 a K of 5 once with the fittings of the example: 109.86 m³/h', check(m2).ok && near(q1, 109.86), q1.toFixed(2));
  m2.pipes[0].fittings[2].qty = -1;
  const c2 = check(m2);
  ok('N2 a file with a quantity of −1 waits in the checklist', !c2.ok && c2.p1 === P7.i18n.t('core.checklist.pipe.fittingQty'), c2.p1);
  const r2 = P7.solver.run(M.effective(m2, 'base'));
  ok('N2 and the solver refuses it on its own, never as a gain', !r2.ok && r2.errors.join().includes('P1'), r2.errors.join());
  m2.pipes[0].fittings[2].qty = 0;
  ok('N2 a quantity of zero is accepted', check(m2).ok);
  m2.pipes[0].fittings[2].qty = 1;
  ok('N2 back to 1: 109.86 m³/h', near(flow(m2), 109.86));

  // the editor of fittings: −1 typed in the quantity
  const commits = [];
  const app = P7.app || (P7.app = {});
  app.setVal = (key, p, v) => commits.push(v);
  UI.forms = { el: UI.dom.el, section: () => new Node('div'), readout: () => new Node('div') };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/ui/inspector/fittings-editor.js'), 'utf8'), c7, { filename: 'fittings-editor.js' });
  const p = M.getObj(M.effective(m2, 'base'), 'p:1');
  const box = UI.fittingsEditor.build('p:1', p, { Dh: 0.15405 });
  const find = (n, id) => { if (n.id === id) return n; for (const c of n.children || []) { const r = find(c, id); if (r) return r; } return null; };
  const cell = find(box, 'fit-q-p:1-2');
  cell.value = '-1'; cell.fire('change');
  const err = find(box, 'fit-q-p:1-2-err');
  ok('N3 −1 typed in the quantity is refused: nothing written, the cell marked', commits.length === 0 && cell.getAttribute('aria-invalid') === 'true', String(commits.length));
  ok('N3 its message tells the row and why', err && err.textContent.startsWith('Linha 3 · ') && err.textContent.includes('“-1” não é aceito (a quantidade é zero ou mais)') && err.textContent.endsWith('Esc restaura 1.'), err && err.textContent);
  cell.value = '2'; cell.fire('change');
  ok('N3 a quantity of 2 is written', commits.length === 1 && commits[0][2].qty === 2 && !cell.hasAttribute('aria-invalid'));
}

// ------------------------------------------------------------ the curve of a pump its control drives
// The chart of a pump against the system on the example of pumping between tanks, with the drawing of the chart
// replaced by one that keeps what it is given: the curve, its legend and the operating point must agree.
console.log('\nThe curve of a controlled pump is drawn at the speed its control found');
{
  const c8 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const P8 = c8.PumpIt, UI = P8.ui, M = P8.model;
  P8.i18n.setLanguage('pt-BR');
  let drawn = null;
  UI.lineChart = { lineChart: (o) => { drawn = o; return ''; } };
  const app = P8.app || (P8.app = {});
  let m = null, res = null;
  Object.assign(app, {
    version: 1, prefs: {}, outUnit: (k, cat) => (cat === 'volFlow' ? 'm³/h' : 'm'), validation: () => ({ ok: true }),
    timeRun: () => null, currentResults: () => res, scenario: () => ({ id: 'base', name: 'Base' }),
    eff: () => M.effective(m, 'base'),
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/ui/charts/pump-chart.js'), 'utf8'), c8, { filename: 'pump-chart.js' });
  const setUp = (fields) => { m = P8.examples.get('pump').build(); Object.assign(m.junctions[1], fields); app.version++; res = P8.solver.run(M.effective(m, 'base')); };
  const draw = () => { drawn = null; const notes = new Node('p'); UI.pumpChart.render(new Node('div'), new Node('div'), notes); return { d: drawn, notes: notes.html || '' }; };
  // the head of the drawn pump curve at the flow of the operating point, between its two points around it
  const onCurve = (d) => {
    const pump = d.series.find((s) => s.name.startsWith('Bomba a'));
    const p = d.points[0];
    const k = pump.pts.findIndex(([q], i) => i > 0 && q >= p.x);
    const [[q0, h0], [q1, h1]] = [pump.pts[k - 1], pump.pts[k]];
    return h0 + ((h1 - h0) * (p.x - q0)) / (q1 - q0) - p.y;
  };
  const control = { mode: 'controlFlow', setQ: M.q(80, 'm³/h') };
  setUp(control);
  const pr = res.pumps[2];
  ok('O1 the control of 80 m³/h finds 86.147 % and 29.622 m', Math.abs(pr.speed - 86.147) < 1e-3 && Math.abs(pr.dH - 29.622) < 1e-3, `${pr.speed} ${pr.dH}`);
  const a = draw();
  const name = (d) => d.series.find((s) => s.name.startsWith('Bomba a')).name;
  ok('O1 typed at 100 %: the curve is named at the speed found', name(a.d) === 'Bomba a 86,147%', name(a.d));
  ok('O1 and passes through the operating point', Math.abs(onCurve(a.d)) < 0.05, onCurve(a.d).toFixed(4));
  setUp(Object.assign({ speed: 70 }, control));
  const b = draw();
  ok('O2 typed at 70 % first: the same curve, legend and point', name(b.d) === name(a.d) && JSON.stringify(b.d.series[0].pts) === JSON.stringify(a.d.series[0].pts) && Math.abs(onCurve(b.d)) < 0.05);
  setUp({ mode: 'curve', speed: pr.speed });
  const c = draw();
  ok('O3 on its curve at 86.147 % imposed: 80.00 m³/h and 29.62 m on the curve', Math.abs(res.pumps[2].Q * 3600 - 80) < 0.01 && Math.abs(res.pumps[2].dH - 29.62) < 0.01 && Math.abs(onCurve(c.d)) < 0.05, `${res.pumps[2].Q * 3600}`);
  setUp({ mode: 'curve', speed: 90 });
  ok('O3 on its curve the speed typed names it', name(draw().d) === 'Bomba a 90%');
  setUp({ mode: 'fixedFlow', fixedFlow: M.q(80, 'm³/h') });
  const f = draw();
  ok('O4 sizing by a fixed flow: the system alone, the head it needs', f.d.series.length === 1 && f.d.series[0].name === 'Sistema (altura necessária)');
  setUp({ mode: 'controlFlow', setQ: M.q(500, 'm³/h') });
  const h = draw();
  ok('O5 a set point no speed reaches: no pump curve, and the note says why', res.pumps[2].control === 'high' && h.d.series.length === 1 && h.notes.includes('não encontrou rotação'), h.notes);
}

// ------------------------------------------------------------ the links between objects
// A named event renamed and the rename undone (time/events-section.js, with its fields on the stand-in of the DOM), and
// a network copied and pasted with the conditions of its pump (clipboard.js), in the same model and in another one.
console.log('\nThe links of an event and of a condition');
{
  const c9 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const P9 = c9.PumpIt, UI = P9.ui, M = P9.model;
  P9.i18n.setLanguage('pt-BR');
  UI.dialogs = { toast() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.forms = { section: () => new Node('div') };
  UI.timeData = { conditionBlock: () => new Node('div'), newCondition: () => ({ q: 'time', op: '>=', value: M.q(1, 'h') }) };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c9, { filename: f });
  run('src/ui/app/state.js');
  const app = P9.app;
  run('src/ui/app/editing.js');
  run('src/ui/time/events-section.js');
  run('src/ui/app/clipboard.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, hitOf: (k) => ({ key: k }) });
  const timeOn = (m) => { m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: M.q(0, 'h'), stop: M.q(1, 'h'), step: M.q(10, 'min') }); return m; };
  const valid = (m, sid) => { const v = M.validate(M.effective(m, sid)); return v.ok ? 'ok' : JSON.stringify([...v.undef]); };
  const find = (n, id) => { if (n.id === id) return n; for (const c of n.children || []) { const r = find(c, id); if (r) return r; } return null; };

  // item 7: rename, undo, redo
  const m = timeOn(P9.examples.get('pump').build());
  m.events = [{ name: 'Partida A', cond: { q: 'time', op: '>=', value: M.q(0.5, 'h') } }];
  const data = (v) => ({ use: true, what: 'speed', basis: 'absolute', start: 'combined', combined: 'Partida A', when: [], tables: [{ t: [0, 1], v, tUnit: 'h', vUnit: '%' }], repeat: false, interp: 'linear' });
  m.junctions[1].time = data([100, 100]);
  // the child changes the time data of the pump: its own copy names the event too
  m.scenarios.list[1].overrides['j:2|time'] = data([90, 80]);
  app.model = m; app.undoStack = []; app.redoStack = [];
  const names = () => [app.model.events[0].name, app.model.junctions[1].time.combined, M.effective(app.model, 's1').junctions[1].time.combined].join(' / ');
  ok('P1 the event and both scenarios calculate', valid(app.model, 'base') === 'ok' && valid(app.model, 's1') === 'ok', valid(app.model, 'base'));
  const sec = UI.timeEvents.section();
  const name = find(sec, 'te-0-name');
  name.value = 'Partida B'; name.fire('change');
  ok('P1 renamed: the event, the pump and the child follow', names() === 'Partida B / Partida B / Partida B', names());
  ok('P1 a single undo step', app.undoStack.length === 1);
  app.undo();
  ok('P1 undo: the event and the pump in both scenarios point to Partida A', names() === 'Partida A / Partida A / Partida A', names());
  ok('P1 and both calculate', valid(app.model, 'base') === 'ok' && valid(app.model, 's1') === 'ok');
  app.redo();
  ok('P1 redo: all to Partida B, and both calculate', names() === 'Partida B / Partida B / Partida B' && valid(app.model, 'base') === 'ok' && valid(app.model, 's1') === 'ok', names());
  const saved = JSON.parse(JSON.stringify(app.model));
  ok('P1 the file written agrees', saved.events[0].name === saved.junctions[1].time.combined);

  // item 8: the conditions of a pasted pump
  const src = timeOn(P9.examples.get('pump').build());
  src.junctions[1].time = {
    use: true, what: 'speed', basis: 'absolute', start: 'dualSequential', combined: '', repeat: false, interp: 'linear',
    when: [
      { q: 'flowVol', obj: 'p:1', op: '>=', value: M.q(10, 'm³/h') },
      // a difference between two copied objects: the static pressure from the start of P1 to the end of P3
      { q: 'pStatic', obj: 'p:1', end: 'in', obj2: 'p:3', end2: 'out', op: '>=', value: M.q(-10, 'kgf/cm²') },
    ],
    tables: [{ t: [0, 1], v: [100, 100], tUnit: 'h', vUnit: '%' }, { t: [0, 1], v: [100, 100], tUnit: 'h', vUnit: '%' }],
  };
  src.junctions[1].surge = { use: true, what: 'speed', basis: 'relative', start: 'single', when: [{ q: 'flowVol', obj: 'p:2', op: '>=', value: M.q(1, 'm³/h') }], tables: [{ t: [0, 1], v: [100, 100], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' };
  app.model = src; app.undoStack = [];
  ok('P2 the pump with its conditions calculates', valid(app.model, 'base') === 'ok', valid(app.model, 'base'));
  app.selSet = new Set(['j:1', 'j:2', 'j:3', 'j:4', 'p:1', 'p:2', 'p:3']);
  app.copySelection();
  app.paste();
  const pump = (id) => app.model.junctions.find((j) => j.id === id);
  const conds = (j) => j.time.when.map((c) => [c.obj, c.obj2].filter(Boolean).join('→')).join(', ') + ' | ' + j.surge.when[0].obj;
  ok('P2 duplicated: J2 still watches P1', conds(pump(2)) === 'p:1, p:1→p:3 | p:2', conds(pump(2)));
  ok('P2 and J6 watches the copies P4 and P6, P5 for its water hammer', conds(pump(6)) === 'p:4, p:4→p:6 | p:5', conds(pump(6)));
  ok('P2 both networks calculate', valid(app.model, 'base') === 'ok');
  // the same copy into another model, emptied first
  const other = P9.examples.get('gravity').build();
  other.junctions = []; other.pipes = []; other.scenarios.list.forEach((s) => { s.overrides = {}; });
  app.model = other; app.undoStack = []; app.clipboard.pastes = 0;
  app.paste();
  timeOn(app.model);
  const pids = app.model.pipes.map((p) => p.id).join(',');
  const jp = app.model.junctions.find((j) => j.type === 'pump');
  ok(`P3 pasted into another model (pipes ${pids}): J${jp.id} watches P${app.model.pipes[0].id}, the copy of P1`, conds(jp) === `p:${app.model.pipes[0].id}, p:${app.model.pipes[0].id}→p:${app.model.pipes[2].id} | p:${app.model.pipes[1].id}`, conds(jp));
  ok('P3 and it calculates at once', valid(app.model, 'base') === 'ok', valid(app.model, 'base'));
  // a condition on an object left out of the copy keeps watching it
  app.model = src; app.undoStack = [];
  app.selSet = new Set(['j:2']);
  app.copySelection(); app.paste();
  const alone = app.model.junctions[app.model.junctions.length - 1];
  ok('P4 the pump copied alone keeps watching P1 of the same model', conds(alone) === 'p:1, p:1→p:3 | p:2', conds(alone));

  // TODO (review of ba4ac5e): an event that is a term of a group is removed only once the removal is confirmed, naming
  // the group; one no group uses goes at once
  const lock = timeOn(P9.examples.get('pump').build());
  const c = (h) => ({ q: 'time', op: '>=', value: M.q(h, 's') });
  lock.events = [{ name: 'Partida', cond: c(1) }, { name: 'Permissão', cond: c(0) }, { name: 'Espera', cond: c(10) }, { name: 'Corte', op: 'and', of: ['Partida', 'Permissão', 'Espera'] }, { name: 'Sozinho', cond: c(5) }];
  app.model = lock; app.undoStack = [];
  const asked = [];
  let answer = false;
  UI.dialogs.confirmBox = (title, text, okLabel, onOk) => { asked.push(text); if (answer) onOk(); };
  const removeOf = (i) => { const sec = UI.timeEvents.section(); const btns = []; const walk = (n) => (n.children || []).forEach((x) => { if (x.tagName === 'BUTTON' && x.html === P9.i18n.t('time.system.events.remove')) btns.push(x); walk(x); }); walk(sec); btns[i].fire('click'); };
  const terms = () => (app.model.events.find((e) => e.name === 'Corte') || {}).of.join(',');
  removeOf(2);
  const kept = terms() === 'Partida,Permissão,Espera' && app.model.events.length === 5 && asked.length === 1 && /Espera/.test(asked[0]) && /Corte/.test(asked[0]);
  answer = true; removeOf(2);
  const gone = terms() === 'Partida,Permissão' && app.model.events.length === 4;
  removeOf(3);
  ok('TODO removing Espera, a term of Corte, asks first naming both: cancelled, the three terms stay; confirmed, Corte keeps two; Sozinho goes without a question',
    kept && gone && asked.length === 2 && app.model.events.map((e) => e.name).join(',') === 'Partida,Permissão,Corte', asked.join(' | '));
}

// ------------------------------------------------------------ the quantities of the chart over time
// The chart over time with the drawing replaced by one that keeps what it is given, on a real run: the numbers of the
// table over time without a unit (a speed, an efficiency worked out from eta, a Mach number, a Reynolds number) can be
// drawn, with the values of the table, the percentages on a scale in %.
console.log('\nThe chart over time draws every number of the table over time');
{
  const c10 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const P10 = c10.PumpIt, UI = P10.ui, M = P10.model;
  P10.i18n.setLanguage('pt-BR');
  let panels = [];
  UI.lineChart = { lineChart: (o) => { panels.push(o); return ''; } };
  UI.timeFormat = { unitFor: () => 'h', clock: () => '00:00:00' };
  const app = P10.app || (P10.app = {});
  let m = null, run = null;
  Object.assign(app, {
    prefs: { colUnits: {} }, outUnit: (k, cat) => P10.units.list(cat)[0],
    eff: () => M.effective(m, 'base'), timeRun: () => run, cursorIndex: () => 0,
    currentResults: () => run.snapshotAt(0),
  });
  const run1 = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c10, { filename: f });
  ['src/ui/results/catalog.js', 'src/ui/results/columns.js', 'src/ui/time/results.js', 'src/ui/charts/time-chart.js'].forEach(run1);
  const simulate = (id) => {
    m = P10.examples.get(id).build();
    m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: M.q(0, 'h'), stop: M.q(1, 'h'), step: M.q(10, 'min') });
    run = P10.time.run(M.effective(m, 'base'));
  };
  // the quantities offered for an object, and the panels drawn for the series chosen
  const offered = (obj) => { app.prefs.timeChart = { obj, series: [] }; const ctl = new Node('div'); UI.timeChart.render(new Node('div'), ctl, new Node('p')); return [...ctl.html.match(/<select id="tch-q">([\s\S]*?)<\/select>/)[1].matchAll(/value="([^"]+)"/g)].map((x) => x[1]); };
  const draw = (obj, series) => { panels = []; app.prefs.timeChart = { obj, series }; UI.timeChart.render(new Node('div'), new Node('div'), new Node('p')); return panels; };
  const row0 = (kind, id) => UI.timeResults.rowAt(run, kind, id, 0);

  simulate('pump');
  const qs = offered('pumps:2');
  ok('Q1 J2 among the pumps offers its speed and efficiency, with flow and head', ['speed', 'etaPct', 'Q', 'dH'].every((k) => qs.includes(k)), qs.join(','));
  const pp = draw('pumps:2', ['pumps:2|speed', 'pumps:2|etaPct']);
  const r = row0('pumps', 2);
  ok('Q1 speed and efficiency share one panel in %', pp.length === 1 && pp[0].yLabel === '%', pp.map((p) => p.yLabel).join(' / '));
  ok('Q1 at the first sample: 100 % and the efficiency of the table', pp[0].series[0].pts[0][1] === 100 && Math.abs(pp[0].series[1].pts[0][1] - r.etaPct) < 1e-12 && Math.abs(r.etaPct - 73.895) < 1e-3, `${pp[0].series[1].pts[0][1]}`);
  const one = draw('pumps:2', ['pumps:2|speed']);
  ok('Q1 alone, the axis keeps the label of the table without a second (%)', one[0].yLabel === 'Rotação (%)', one[0].yLabel);

  simulate('air');
  const qp = offered('pipes:1');
  ok('Q2 P1 of the gas line offers Mach at both ends and the Reynolds number', ['Min', 'Mout', 'Re'].every((k) => qp.includes(k)), qp.join(','));
  const gp = draw('pipes:1', ['pipes:1|Min', 'pipes:1|Mout', 'pipes:1|Re']);
  const g = row0('pipes', 1);
  ok('Q2 the values of the table over time: 0.093826, 0.12335 and 1 224 805', gp.length === 1
    && Math.abs(gp[0].series[0].pts[0][1] - g.Min) < 1e-15 && Math.abs(g.Min - 0.093826) < 1e-6
    && Math.abs(gp[0].series[1].pts[0][1] - g.Mout) < 1e-15 && Math.abs(g.Mout - 0.12335) < 1e-5
    && Math.abs(gp[0].series[2].pts[0][1] - g.Re) < 1e-6 && Math.abs(g.Re - 1224805) < 1, `${g.Min} ${g.Mout} ${g.Re}`);

  // The value a table of a gas gave (review of 6c4f0fa, item 1): 400 Nm³/h at J5 of the air plant, recorded in kg/s,
  // read back at the normal density in Nm³/h and at the density of J5 at that step in m³/h, in the table and the chart.
  UI.columnSetup = UI.columnSetup || { columns: () => [] };
  UI.junctionTypes = UI.junctionTypes || { get: () => null };
  UI.timeFormat.num = () => '';
  app.savePrefs = () => {};
  const units = {};
  app.outUnit = (k, cat) => (units[k] && P10.units.has(cat, units[k]) ? units[k] : P10.units.list(cat)[0]);
  const plant = (v, P5) => {
    m = P10.examples.get('airPlant').build();
    m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: M.q(0, 'h'), stop: M.q(1, 'h'), step: M.q(10, 'min') });
    const j5 = m.junctions.find((j) => j.id === 5);
    j5.time = { use: true, what: 'Q', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.5, 1], v, tUnit: 'h', vUnit: 'Nm³/h' }], repeat: false, interp: 'step' };
    // the set pressure of the reducing valve J3 over time, so that the density at J5 changes
    if (P5) m.junctions.find((j) => j.id === 3).time = { use: true, what: 'set', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1], v: P5, tUnit: 'h', vUnit: 'bar(g)' }], repeat: false, interp: 'linear' };
    run = P10.time.run(M.effective(m, 'base'));
  };
  // the column of the table values at every row, in a unit
  const column = (u) => {
    units['tin.Q'] = u; app.prefs.timeObj = 'junctions:5';
    const box = new Node('div'); UI.timeResults.render('series', box);
    return [...box.html.match(/<tbody>([\s\S]*?)<\/tbody>/)[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td class="num[^"]*">([^<]*)<\/td>/g)].pop()[1]);
  };
  const num = (s) => Number(s.replace(/\s/g, '').replace('.', '').replace(',', '.').replace('−', '-'));
  plant([400, 400, 400]);
  const rho5 = run.series.junctions[5].rho, kg = run.series.inputs[5].v;
  const nm = column('Nm³/h'), loc = column('m³/h'), ks = column('kg/s');
  ok('Q3 the table over time of J5 in Nm³/h: 400 at every step', nm.length === run.times.length && nm.every((x) => Math.abs(num(x) - 400) < 1e-3), nm.join(' | '));
  ok('Q3 in kg/s: 0,14358 as recorded', Math.abs(num(ks[0]) - 0.14358) < 1e-5 && Math.abs(kg[0] - 0.143584562) < 1e-8, ks[0]);
  ok('Q3 in m³/h: at the density of J5, 63,84 at the first step', Math.abs(num(loc[0]) - 63.841) < 5e-3 && Math.abs(num(loc[0]) - kg[0] / rho5[0] * 3600) < 1e-3, `${loc[0]} rho ${rho5[0]}`);
  units['tchart.flow'] = 'Nm³/h';
  const cn = draw('junctions:5', ['junctions:5|@input']);
  ok('Q3 the chart in Nm³/h draws 400 at every step', cn[0].series[0].pts.every((p) => Math.abs(p[1] - 400) < 1e-6), cn[0].series[0].pts.map((p) => p[1].toFixed(2)).join(' '));
  units['tchart.flow'] = 'm³/h';
  const cl = draw('junctions:5', ['junctions:5|@input']);
  ok('Q3 the chart in m³/h follows the density of J5', cl[0].series[0].pts.every((p, i) => Math.abs(p[1] - kg[i] / rho5[i] * 3600) < 1e-9));
  // a vessel pressure over time: the density of J5 changes, and each row and point converts with its own
  plant([400, 400, 400], [6, 3]);
  const r5 = run.series.junctions[5].rho, k5 = run.series.inputs[5].v, last = run.times.length - 1;
  const loc2 = column('m³/h');
  units['tchart.flow'] = 'm³/h';
  const cv = draw('junctions:5', ['junctions:5|@input']);
  ok('Q4 with a varying pressure the density of J5 changes over the run', Math.abs(r5[last] / r5[0] - 1) > 0.05, `${r5[0]} → ${r5[last]}`);
  ok('Q4 m³/h at two steps: each at the density of J5 at its step, in the table and the chart',
    [0, last].every((i) => Math.abs(num(loc2[i]) - k5[i] / r5[i] * 3600) < 1e-3 * k5[i] / r5[i] * 3600 && Math.abs(cv[0].series[0].pts[i][1] - k5[i] / r5[i] * 3600) < 1e-9),
    `${loc2[0]} ${loc2[last]}`);
  ok('Q4 Nm³/h stays 400', column('Nm³/h').every((x) => Math.abs(num(x) - 400) < 1e-3));
  // no density of J5 at a step: the volume flow there is not available, the mass and normal flows are
  const saved = run.series.junctions[5].rho;
  run.series.junctions[5].rho = saved.map((x, i) => (i === 1 ? NaN : x));
  const gap = column('m³/h');
  ok('Q4 without the density of J5 at a step, its m³/h is —', gap[1] === '—' && gap[0] !== '—' && column('Nm³/h')[1] !== '—', gap.slice(0, 3).join(' | '));
  run.series.junctions[5].rho = saved;
  // the event log of a gas: a table started at 30 min jumps from the steady 400 to 200, told in Nm³/h
  plant([400, 400, 400]);
  m.junctions.find((j) => j.id === 5).time = { use: true, what: 'Q', basis: 'absolute', start: 'single', when: [{ q: 'time', op: '>=', value: M.q(30, 'min') }], tables: [{ t: [0, 1], v: [200, 200], tUnit: 'h', vUnit: 'Nm³/h' }], repeat: false, interp: 'linear' };
  run = P10.time.run(M.effective(m, 'base'));
  units['tev.flow'] = 'Nm³/h';
  const evBox = new Node('div'); UI.timeResults.render('events', evBox);
  // (the message cell, before the button that shows the network at the event)
  const jump = (evBox.html.match(/<td class="txt">([^<]*400[^<]*)<\/td><td class="txt"><button[^>]*data-tshow=/) || [])[1] || '';
  ok('Q5 the event log tells a jump of the flow of a gas in Nm³/h: 400 → 200', /400\s*Nm³\/h/.test(jump) && /200\s*Nm³\/h/.test(jump), jump || evBox.html.slice(0, 300));
}

// ------------------------------------------------------------ a draft belongs to its scenario
// The cell of the head at 40 m³/h of the curve of J2, drawn again as the panel is when the scenario changes.
console.log('\nA draft of a cell stays in the scenario it was typed in');
{
  const c11 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P11 = c11.PumpIt, NC11 = P11.ui.numCell;
  P11.i18n.setLanguage('pt-BR');
  const m = P11.examples.get('pump').build();
  P11.app = Object.assign(P11.app || {}, { model: m });
  const commits = [];
  // the panel of the scenario shown: the cell with the value of the model there
  const cell = () => {
    const errs = NC11.errors();
    const v = P11.model.effective(m, m.scenarios.current).junctions[1].curve.y[1];
    const inp = NC11.input({ id: 'pt-y-j:2-1', aria: 'Altura', value: v, errs, where: NC11.where(NC11.row(2), 'Altura', 'm'), onCommit: (n) => commits.push(n) });
    return { inp, errs };
  };
  const shows = (c) => `${c.inp.value}${c.inp.getAttribute('aria-invalid') ? ' (inválido)' : ''}`;
  m.scenarios.current = 'base';
  let c = cell();
  c.inp.value = 'abc'; c.inp.fire('change');
  ok('R1 abc typed in the base: refused, the model keeps 46.5', shows(c) === 'abc (inválido)' && commits.length === 0 && m.junctions[1].curve.y[1] === 46.5);
  ok('R1 a redraw in the base keeps it', shows(cell()) === 'abc (inválido)');
  m.scenarios.current = 's1';
  c = cell();
  ok('R2 the child shows its own 46,5, without the error', shows(c) === '46,5', shows(c));
  c.inp.value = 'xyz'; c.inp.fire('change');
  ok('R2 a text typed in the child is its own draft', shows(cell()) === 'xyz (inválido)');
  c = cell();
  c.inp.fire('keydown', { key: 'Escape' });
  ok('R2 Esc drops it in the child', shows(c) === '46,5' && shows(cell()) === '46,5');
  m.scenarios.current = 'base';
  ok('R3 back in the base, its abc is still there', shows(cell()) === 'abc (inválido)');
  ok('R3 and the file keeps the number', JSON.parse(JSON.stringify(m)).junctions[1].curve.y[1] === 46.5 && commits.length === 0);
  NC11.clearDrafts();
  ok('R4 another model drops every draft', shows(cell()) === '46,5');
}

// ------------------------------------------------------------ a field inside a block a scenario overrides
// Review of 6c4f0fa, items 5 and 7, on the example of pumping between tanks and its 90 % speed scenario: the table of
// the losses at the pipes writes the field typed (pipeK.1.kIn), so that the K leaving stays inherited; the friction a
// new material gives is written field by field, and a roughness back from the parent is the parent's; a file that
// holds a whole block is split on opening, with the same effective model.
console.log('\nA field inside a block of a scenario follows the parent');
{
  const c12 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P12 = c12.PumpIt, UI = P12.ui, M = P12.model;
  UI.dialogs = { toast() {}, modal() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.inspector = { addSection() {} };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c12, { filename: f });
  run('src/ui/app/state.js');
  const app = P12.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/files.js');
  run('src/ui/inspector/forms.js');
  run('src/ui/inspector/pipe-losses-table.js');
  UI.junctionTypes = { get: (type) => ({ connectionElevation: type === 'reservoir' }) };
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, recalc() {}, okResults: () => null });
  const reopen = (text) => app.loadModel(JSON.parse(text), { fit: false });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  P12.i18n.setLanguage('pt-BR');
  const fresh = () => { app.model = P12.examples.get('pump').build(); app.model.scenarios.current = 's1'; app.undoStack = []; app.redoStack = []; };
  const flow = (m = app.model, sid = 's1') => P12.solver.run(M.effective(m, sid)).pipes[1].Q * 3600;
  const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const own = (prefix, sid = 's1') => Object.keys(app.model.scenarios.list.find((s) => s.id === sid).overrides).filter((k) => k.startsWith(prefix)).sort().join(',');
  // a cell of the table of J1 typed as the user does
  const type = (sid, field, v) => {
    app.model.scenarios.current = sid;
    const s = UI.pipeLossesTable.build('j:1', M.getObj(app.eff(), 'j:1'));
    const find = (n) => { if (n.id === `pk-1-1-${field}`) return n; for (const c of n.children || []) { const r = find(c); if (r) return r; } return null; };
    const inp = find(s);
    inp.value = String(v).replace('.', ','); inp.fire('change');
  };
  const pk = (sid) => M.getObj(M.effective(app.model, sid), 'j:1').pipeK[1];

  fresh();
  type('s1', 'kIn', 9);
  ok('I5 K arriving 9 in the child: only that field of the child changes', own('j:1|') === 'j:1|pipeK.1.kIn', own('j:1|'));
  type('base', 'kOut', 100);
  ok('I5 K leaving 100 in the base reaches the child: 100 and 9, 71.88 m³/h', pk('s1').kOut === 100 && pk('s1').kIn === 9 && near(flow(), 71.88, 1e-4), `${JSON.stringify(pk('s1'))} ${flow().toFixed(3)}`);
  const saved = JSON.stringify(app.model);
  reopen(saved);
  ok('I5 saved and opened again: 100 and 9, 71.88 m³/h', pk('s1').kOut === 100 && pk('s1').kIn === 9 && near(flow(app.model, 's1'), 71.88, 1e-4), flow(app.model, 's1').toFixed(3));
  type('base', 'kOut', 2);
  ok('I5 a later change in the base still reaches the child', pk('s1').kOut === 2 && pk('s1').kIn === 9);
  // the elevation of the connection of P1 to the reservoir J1, typed in the child, is one field of its own
  type('s1', 'elev', 1);
  ok('I5 the elevation of the connection is a field of its own', own('j:1|') === 'j:1|pipeK.1.elev,j:1|pipeK.1.kIn' && pk('s1').kOut === 2, own('j:1|'));
  // review of aca2807, case 8: a negative K is refused in its cell, with a message that names the pipe and the direction
  {
    app.model.scenarios.current = 'base';
    const s = UI.pipeLossesTable.build('j:1', M.getObj(app.eff(), 'j:1'));
    const all = (n, out = []) => { out.push(n); for (const c of n.children || []) all(c, out); return out; };
    const inp = all(s).find((n) => n.id === 'pk-1-1-kOut');
    inp.value = '-10'; inp.fire('change');
    const msg = all(s).find((n) => n.id === 'pk-1-1-kOut-err');
    ok('aca2807-8 K leaving −10 is refused, by its pipe and direction (pt-BR text), and the model keeps 2', pk('base').kOut === 2 && inp.getAttribute('aria-invalid') === 'true' && !!msg && /P1/.test(msg.textContent) && /K saindo/.test(msg.textContent) && /zero ou mais/.test(msg.textContent), msg && msg.textContent);
  }

  // item 39 of the review of ba4ac5e, settled by T3 (T-09): a tank whose pipe has no K in says what that pipe gives back
  // below the surface; the pumping example (K in 1 at both tanks) does not, nor a vessel of gas
  {
    const all = (n, out = []) => { out.push(n); for (const c of n.children || []) all(c, out); return out; };
    const noted = () => all(UI.pipeLossesTable.build('j:1', M.getObj(app.eff(), 'j:1'))).some((n) => String(n.html || n.textContent || '').includes(P12.i18n.t('inspector.pipeLosses.kInTank')));
    fresh(); app.model.scenarios.current = 'base';
    const withK = noted();
    app.model.junctions.find((j) => j.id === 1).pipeK[1].kIn = 0;
    const without = noted();
    app.model.system.regime = 'compressible';
    const gas = noted();
    ok('39 a tank whose pipe has no K in tells what it gives back below the surface (not with K in 1, nor for a gas)', !withK && without && !gas, `${withK} ${without} ${gas}`);
  }

  // a file of before: the whole entry in the child, split on opening without any value changing
  fresh();
  M.setField(app.model, 's1', 'j:1', 'pipeK.1', { kOut: 0.5, kIn: 9 });
  ok('I6 a file of before holds the whole entry', own('j:1|') === 'j:1|pipeK.1');
  // (a file of before: version 1, which the opening splits; review of ba4ac5e, item 74)
  reopen(JSON.stringify(Object.assign(app.model, { version: 1 })));
  ok('I6 opened: only K arriving stays in the child, the flow as before', own('j:1|') === 'j:1|pipeK.1.kIn' && pk('s1').kIn === 9 && pk('s1').kOut === 0.5, own('j:1|'));
  app.model.scenarios.current = 's1';
  M.setField(app.model, 'base', 'j:1', 'pipeK.1.kOut', 100);
  ok('I6 then the base reaches the K leaving of the child: 71.88 m³/h', near(flow(), 71.88, 1e-4), flow().toFixed(3));
  // a whole block that cannot be split (the parent has a field the override lacks) keeps every value
  fresh();
  M.setField(app.model, 'base', 'j:1', 'pipeK.1', { kOut: 0.5, kIn: 1, elev: { value: 1, unit: 'm' } });
  M.setField(app.model, 's1', 'j:1', 'pipeK.1', { kOut: 0.5, kIn: 9 });
  const before = JSON.stringify(M.effective(app.model, 's1'));
  M.setField(app.model, 's1', 'j:1', 'pipeK.1.kOut', 3);
  const e1 = M.getObj(M.effective(app.model, 's1'), 'j:1').pipeK[1];
  ok('I6 a block that cannot be split keeps its values and takes the field typed', e1.kOut === 3 && e1.kIn === 9 && e1.elev === undefined, JSON.stringify(e1));
  M.clearOverride(app.model, 's1', 'j:1', 'pipeK.1.kOut');
  ok('I6 and its field restored takes the parent value', M.getObj(M.effective(app.model, 's1'), 'j:1').pipeK[1].kOut === 0.5 && JSON.stringify(M.effective(app.model, 's1')) === before);

  // item 7: stainless steel in the child, the roughness back from the parent by the button and by typing it
  const eps = (sid = 's1') => M.getObj(M.effective(app.model, sid), 'p:1').friction.eps.value;
  fresh();
  app.setVal('p:1', 'material.kind', 'stainless');
  ok('I7 stainless steel in the child: 0.015 mm, field by field', eps() === 0.015 && !own('p:1|').split(',').includes('p:1|friction'), own('p:1|'));
  app.clearOv('p:1', 'friction.eps');
  ok('I7 the button brings back 0.046 mm and the field is not marked; the material stays stainless', eps() === 0.046 && !app.isOv('p:1', 'friction.eps') && M.getObj(app.eff(), 'p:1').material.kind === 'stainless');
  M.setField(app.model, 'base', 'p:1', 'friction.eps', { value: 0.05, unit: 'mm' });
  ok('I7 a later roughness of the base reaches the child', eps() === 0.05);
  app.undo();
  ok('I7 undo of the restore: 0.015 mm again', eps() === 0.015 && app.isOv('p:1', 'friction.eps'));
  fresh();
  app.setVal('p:1', 'material.kind', 'stainless');
  app.setVal('p:1', 'friction.eps', { value: 0.046, unit: 'mm' });
  ok('I7 typing 0.046 mm also follows the parent again', eps() === 0.046 && !app.isOv('p:1', 'friction.eps'));
  // a file of before, with the friction written whole by the change of material
  fresh();
  M.setField(app.model, 's1', 'p:1', 'material.kind', 'stainless');
  M.setField(app.model, 's1', 'p:1', 'material.sch', '10S');
  M.setField(app.model, 's1', 'p:1', 'geometry.d', { value: M.catalogueBore({ kind: 'stainless', nps: '6', sch: '10S' }), unit: 'mm' });
  M.setField(app.model, 's1', 'p:1', 'friction', { model: 'roughness', eps: { value: 0.015, unit: 'mm' }, rel: 0.0001, f: 0.02, C: 120 });
  reopen(JSON.stringify(Object.assign(app.model, { version: 1 })));
  ok('I7 a file of before: the friction becomes its roughness alone, 0.015 mm', own('p:1|') === 'p:1|friction.eps,p:1|geometry.d,p:1|material.kind,p:1|material.sch' && eps() === 0.015, own('p:1|'));
  app.model.scenarios.current = 's1';
  app.clearOv('p:1', 'friction.eps');
  ok('I7 and its restore brings back 0.046 mm', eps() === 0.046 && !app.isOv('p:1', 'friction.eps'));
  // the time data of a junction written whole by the child: "Use" can be ticked again
  fresh();
  const j2 = app.model.junctions.find((j) => j.id === 2);
  j2.time = { use: true, what: 'speed', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1], v: [100, 100], tUnit: 'h', vUnit: '' }], repeat: false, interp: 'linear' };
  app.setVal('j:2', 'time.use', false);
  app.setVal('j:2', 'time', Object.assign(M.clone(M.getObj(app.eff(), 'j:2').time), { tables: [{ t: [0, 1], v: [90, 90], tUnit: 'h', vUnit: '' }] }));
  app.setVal('j:2', 'time.use', true);
  const tm = M.getObj(app.eff(), 'j:2').time;
  ok('I7 time data written whole by the child: "Use" ticked again holds, the table of the child stays', tm.use === true && tm.tables[0].v[0] === 90 && !app.isOv('j:2', 'time.use'), own('j:2|'));
}

// ------------------------------------------------------------ the type of a junction and the mode of a scenario
// Review of 6c4f0fa, items 6 and 8, on the example of pumping between tanks and its 90 % speed scenario: a new type
// keeps, in the base and in the child, the loss the new type accepts; the mode a child chose holds whatever its parent
// chooses later, and comes back from the parent as one choice.
console.log('\nA new type and a mode of calculation follow the scenarios');
{
  const c13 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P13 = c13.PumpIt, UI = P13.ui, M = P13.model;
  UI.dialogs = { toast() {}, modal() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.inspector = { addSection() {} };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c13, { filename: f });
  run('src/ui/app/state.js');
  const app = P13.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/files.js');
  run('src/ui/inspector/forms.js');
  run('src/ui/time/system.js');
  run('src/ui/surge/system.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, recalc() {}, okResults: () => null });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  app.validation = () => ({ items: [] });
  const reopen = (text) => app.loadModel(JSON.parse(text), { fit: false });
  P13.i18n.setLanguage('pt-BR');
  const fresh = () => { app.model = P13.examples.get('pump').build(); app.model.scenarios.current = 's1'; app.undoStack = []; app.redoStack = []; };
  const flow = (sid = 's1') => P13.solver.run(M.effective(app.model, sid)).pipes[1].Q * 3600;
  const near = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const j3 = (sid) => M.getObj(M.effective(app.model, sid), 'j:3');

  // item 6: K = 25 in the child, a check valve in the base
  fresh();
  app.setVal('j:3', 'K', 25);
  ok('I8 K = 25 in the child: 78.82 m³/h', near(flow(), 78.82), flow().toFixed(3));
  app.model.scenarios.current = 'base';
  app.changeType(3, 'check');
  ok('I8 a check valve everywhere, 0.14 in the base and 25 in the child', j3('base').type === 'check' && j3('s1').type === 'check' && j3('base').K === 0.14 && j3('s1').K === 25, `${j3('base').K} ${j3('s1').K}`);
  ok('I8 the child flows 78.82 m³/h', near(flow(), 78.82), flow().toFixed(3));
  const saved = JSON.stringify(app.model);
  ok('I8 the saved file keeps the K of the child', JSON.parse(saved).scenarios.list.find((s) => s.id === 's1').overrides['j:3|K'] === 25);
  reopen(saved);
  ok('I8 reopened: 25 in the child, 78.82 m³/h', j3('s1').K === 25 && near(flow(), 78.82), flow().toFixed(3));
  fresh();
  app.setVal('j:3', 'K', 25);
  app.model.scenarios.current = 'base';
  app.changeType(3, 'check');
  app.undo();
  ok('I8 undo: a valve again, K 25 in the child', j3('s1').type === 'valve' && j3('s1').K === 25 && j3('base').K === 0.14);
  app.redo();
  ok('I8 redo: a check valve, K 25 in the child', j3('s1').type === 'check' && j3('s1').K === 25 && near(flow(), 78.82));
  // a loss model the new type does not accept goes back to its default, in the base and in the child; a Cv stays
  fresh();
  app.setVals('j:3', [['lossModel', 'opening'], ['open', 50]]);
  app.model.scenarios.current = 'base';
  app.setVals('j:3', [['lossModel', 'Cv'], ['Cv', 300]]);
  app.changeType(3, 'check');
  const own3 = Object.keys(app.model.scenarios.list.find((s) => s.id === 's1').overrides).filter((k) => k.startsWith('j:3|')).sort().join(',');
  ok('I8 by opening in the child: the check valve takes the Cv of the base, the opening goes', j3('s1').lossModel === 'Cv' && j3('s1').Cv === 300 && j3('s1').open === undefined && own3 === '', own3);
  app.changeType(3, 'reliefValve');
  ok('I8 a relief valve keeps the Cv', j3('base').lossModel === 'Cv' && j3('base').Cv === 300 && j3('base').K === undefined);
  app.changeType(3, 'branch');
  ok('I8 a branch has no loss model', j3('base').lossModel === undefined && j3('base').Cv === undefined);
  // the K of a sharp-edged orifice (unused, 10) does not reach a valve, nor the K of a valve an orifice
  fresh();
  app.model.scenarios.current = 'base';
  app.changeType(3, 'orifice');
  ok('I8 an orifice keeps its own K, 10', j3('base').K === 10, String(j3('base').K));
  app.changeType(3, 'valve');
  ok('I8 the orifice back to a valve: the default K of a valve, 0.2', j3('base').lossModel === 'K' && j3('base').K === 0.2, String(j3('base').K));

  // item 8: the boxes of the system window, ticked as the user does
  const box = (sid, what) => {
    app.model.scenarios.current = sid;
    const s = what === 'time' ? UI.timeSystem.section() : UI.surgeSystem.section();
    const find = (n) => { if (n.id === UI.forms.idOf('sol', what + '.on')) return n; for (const c of n.children || []) { const r = find(c); if (r) return r; } return null; };
    return find(s);
  };
  const tick = (sid, what, on) => { const b = box(sid, what); b.checked = on; b.fire('change'); };
  const mode = (sid) => { const e = M.effective(app.model, sid); return `${e.solution.time.on ? 'time' : ''}${P13.surge.inputs.isOn(e) ? 'surge' : ''}` || 'steady'; };
  const both = (sid) => mode(sid) === 'timesurge';
  const second = () => { const s = M.addScenario(app.model, 'base', 'second'); return s.id; };
  fresh();
  const s2 = second();
  tick('s1', 'time', true);
  ok('I9 the child turns the time simulation on', mode('s1') === 'time' && mode('base') === 'steady');
  tick('base', 'surge', true);
  ok('I9 the base turns the water hammer on: the child keeps the time simulation', mode('s1') === 'time' && !both('s1') && mode('base') === 'surge', mode('s1'));
  ok('I9 a second child inherits the water hammer of the base', mode(s2) === 'surge');
  reopen(JSON.stringify(app.model));
  ok('I9 reopened: time in the child, water hammer in the base and in the second child', mode('s1') === 'time' && mode('base') === 'surge' && mode(s2) === 'surge');
  app.model.scenarios.current = 's1';
  ok('I9 both switches marked as the choice of the child', app.isOv('sol', 'time.on') && app.isOv('sol', 'surge.on'));
  app.clearOv('sol', 'time.on');
  ok('I9 restored: the child does the water hammer of the base, both switches unmarked', mode('s1') === 'surge' && !app.isOv('sol', 'time.on') && !app.isOv('sol', 'surge.on'));
  app.undo();
  ok('I9 undo of the restore: the time simulation again', mode('s1') === 'time');
  // the other order: the child chooses the water hammer, the base the time simulation
  fresh();
  const s3 = second();
  tick('s1', 'surge', true);
  tick('base', 'time', true);
  ok('I9 the other order: water hammer in the child, time in the base and in the second child', mode('s1') === 'surge' && mode('base') === 'time' && mode(s3) === 'time' && !both('s1'), mode('s1'));
  // the base turns the water hammer on over its time simulation: the base switches in one edit, the child keeps its own
  tick('base', 'surge', true);
  ok('I9 the base switches to the water hammer, its time simulation off', mode('base') === 'surge' && mode('s1') === 'surge' && mode(s3) === 'surge');
  ok('I9 a file of before with both on in one scenario still tells it', (() => { const m = M.clone(app.model); m.scenarios.list.find((s) => s.id === 's1').overrides['sol|time.on'] = true; return P13.surge.inputs.checkControl(M.effective(m, 's1')).includes('control.time'); })());
}

// ------------------------------------------------------------ the basis of a table of the water hammer
// Review of 6c4f0fa, item 9: the level of J1 of the example of pumping between tanks, 3 and 2.7 m, goes to 100 and 90 %
// and back with its numbers; a speed table of a pump at 90 % takes that 90 % as its 100 %; without a steady value the
// data stay, with the message.
console.log('\nThe basis of a table of the water hammer converts its values');
{
  const c14 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js', 'src/ui/time/point-table.js']);
  const P14 = c14.PumpIt, UI = P14.ui, M = P14.model;
  const sections = [];
  let toasts = [];
  UI.dialogs = { toast() {}, modal() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.inspector = { addSection: (kind, fn) => sections.push(fn) };
  UI.junctionTypes = { get: () => ({}) };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c14, { filename: f });
  run('src/ui/app/state.js');
  const app = P14.app;
  run('src/ui/app/editing.js');
  run('src/ui/inspector/forms.js');
  run('src/ui/time/data-section.js');
  run('src/ui/surge/junction-section.js');
  const surgeSection = sections[sections.length - 1];
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, recalc() {}, okResults: () => null, surgeOn: () => true, toast: (m) => toasts.push(m) });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  app.effObj = (k) => M.getObj(app.eff(), k);
  P14.i18n.setLanguage('pt-BR');
  const find = (n, id) => { if (n.id === id) return n; for (const c of n.children || []) { const r = find(c, id); if (r) return r; } return null; };
  const choose = (jid, v) => { const host = new Node('div'); surgeSection(host, jid); const s = find(host, `sd-${jid}-basis`); s.value = v; s.fire('change'); };
  const data = (jid) => M.getObj(app.model, 'j:' + jid).surge;
  app.model = P14.examples.get('pump').build(); app.model.scenarios.current = 'base'; app.undoStack = []; app.redoStack = [];
  app.model.solution.surge = Object.assign(P14.surge.inputs.newControl(), { on: true, duration: { value: 1, unit: 's' } });
  M.getObj(app.model, 'j:1').surge = { use: true, what: 'level', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1], v: [3, 2.7], tUnit: 's', vUnit: 'm' }], repeat: false, interp: 'linear' };
  const shown = (jid) => data(jid).tables.map((tb) => tb.v.join(' ') + ' ' + tb.vUnit).join(' | ');
  choose(1, 'relative');
  ok('S1 3 and 2.7 m become 100 and 90 %', data(1).basis === 'relative' && shown(1) === '100 90 %', shown(1));
  const undoes = app.undoStack.length;
  choose(1, 'absolute');
  ok('S1 and back to 3 and 2.7 m, one undo step each', data(1).basis === 'absolute' && shown(1) === '3 2.7 m' && app.undoStack.length === undoes + 1, shown(1));
  // a pump at 90 %: its speed table of 90 and 72 % is 100 and 80 % of it
  const j2 = M.getObj(app.model, 'j:2');
  j2.speed = 90;
  j2.surge = { use: true, what: 'speed', basis: 'absolute', start: 'combined', when: [], tables: [{ t: [0, 1], v: [90, 72], tUnit: 's', vUnit: '%' }, { t: [0, 1], v: [72, 45], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' };
  const qs = P14.surge.inputs.quantities(j2).map((q) => q.what);
  if (qs.includes('speed')) {
    choose(2, 'relative');
    ok('S1 a speed of reference 90 %: every table follows, 100 and 80 %, 80 and 50 %', shown(2) === '100 80 % | 80 50 %', shown(2));
    choose(2, 'absolute');
    ok('S1 and back to 90 and 72 %, 72 and 45 %', shown(2) === '90 72 % | 72 45 %', shown(2));
  } else ok('S1 a pump has a speed table in the water hammer', false, qs.join(','));
  // without a steady value (no level), the data stay and the message tells why
  M.getObj(app.model, 'j:1').liquidElev = { value: 0, unit: 'm' };
  toasts = [];
  const before = JSON.stringify(data(1));
  choose(1, 'relative');
  ok('S1 a steady level of zero: the tables and the basis stay, with the message', JSON.stringify(data(1)) === before && toasts.length === 1 && /não podem acompanhar/.test(toasts[0]), toasts.join());
}

// Review of aca2807, cases 7 and 13: switching the reference of the connections of a reservoir keeps a blank cell at the
// bottom (and never brings back an old elevation), and a blank maximum pressure of a pipe stays no limit whatever unit
// is chosen for it, also in a file of before
console.log('\nReview of aca2807, cases 7 and 13: a blank connection and a blank pressure limit');
{
  const cx = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const PX = cx.PumpIt, UI = PX.ui, M = PX.model;
  UI.dialogs = { toast() {}, modal() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  const sections = {};
  UI.inspector = { addSection: (kind, fn) => { sections[kind] = fn; } };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), cx, { filename: f });
  run('src/ui/app/state.js');
  const app = PX.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/files.js');
  run('src/ui/inspector/forms.js');
  run('src/ui/inspector/pipe-losses-table.js');
  UI.junctionTypes = { get: (type) => ({ connectionElevation: type === 'reservoir' }) };
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, recalc() {}, okResults: () => null });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  app.effObj = (key) => M.getObj(app.eff(), key);
  const reopen = () => app.loadModel(JSON.parse(JSON.stringify(app.model)), { fit: false });
  PX.i18n.setLanguage('pt-BR');
  const all = (n, out = []) => { out.push(n); for (const c of n.children || []) all(c, out); return out; };
  const table = () => UI.pipeLossesTable.build('j:1', M.getObj(app.eff(), 'j:1'));
  const typeIn = (field, text) => { const inp = all(table()).find((n) => n.id === 'pk-1-1-' + field); inp.value = text; inp.fire('change'); };
  const switchTo = (which) => all(table()).filter((n) => n.getAttribute && n.getAttribute('role') === 'radio')[which === 'depth' ? 1 : 0].fire('click');
  const pk = (sid = app.model.scenarios.current) => M.getObj(M.effective(app.model, sid), 'j:1').pipeK[1];
  const kPa = (sid = app.model.scenarios.current) => PX.solver.run(M.effective(app.model, sid)).pipes[1].Pin / 1000;
  const fresh = (sid = 'base') => { app.model = PX.examples.get('pump').build(); app.model.scenarios.current = sid; app.undoStack = []; app.redoStack = []; };

  fresh();
  typeIn('elev', '2');
  const at2 = kPa();
  switchTo('depth');
  ok('aca2807-7 an elevation of 2 m becomes a depth of 1 m', app.model.junctions[0].connBy === 'depth' && pk().depth && pk().depth.value === 1 && Math.abs(kPa() - at2) < 1e-9, JSON.stringify(pk()));
  typeIn('depth', '');
  const bottom = kPa();
  ok('aca2807-7 the depth erased: the bottom, about 128.63 kPa(a) at P1', Math.abs(bottom - 128.63) < 0.01, bottom.toFixed(3));
  switchTo('elevation');
  ok('aca2807-7 back to the elevation: still the bottom, the old 2 m gone', !(pk().elev && Number.isFinite(pk().elev.value)) && Math.abs(kPa() - bottom) < 1e-9, JSON.stringify(pk()) + ' ' + kPa().toFixed(3));
  app.undo();
  ok('aca2807-7 undo: the depth again, still blank', app.model.junctions[0].connBy === 'depth' && !(pk().depth && Number.isFinite(pk().depth.value)) && Math.abs(kPa() - bottom) < 1e-9, app.model.junctions[0].connBy + ' ' + JSON.stringify(pk()));
  switchTo('elevation'); switchTo('depth'); switchTo('elevation');
  reopen();
  ok('aca2807-7 twice more, saved and opened again: the bottom', !(pk().elev && Number.isFinite(pk().elev.value)) && !(pk().depth && Number.isFinite(pk().depth.value)) && Math.abs(kPa() - bottom) < 1e-9, JSON.stringify(pk()));
  // a filled value still converts, and a child that inherits the losses of the base writes only its connection fields
  fresh('s1');
  M.setField(app.model, 'base', 'j:1', 'pipeK.1.elev', M.q(2, 'm'));
  switchTo('depth');
  const own = () => Object.keys(app.model.scenarios.list.find((x) => x.id === 's1').overrides).filter((k) => k.startsWith('j:1|')).sort().join(',');
  ok('aca2807-7 a child: 2 m becomes a depth of 1 m, only connBy and the depth in the child', pk('s1').depth.value === 1 && own() === 'j:1|connBy,j:1|pipeK.1.depth' && pk('s1').kOut === 0.5, own());
  typeIn('depth', '');
  switchTo('elevation');
  ok('aca2807-7 ... erased and back: the bottom in the child, the base keeps its 2 m', !(pk('s1').elev && Number.isFinite(pk('s1').elev.value)) && pk('base').elev.value === 2 && pk('s1').kOut === 0.5, JSON.stringify(pk('s1')));

  // case 13: the field of the maximum pressure of P1
  // the hint of the unit fields lives in the page once
  cx.document = Object.assign({}, documentStub, { body: new Node('body'), getElementById: () => null });
  run('src/ui/surge/pipe-section.js');
  fresh();
  app.surgeOn = () => true;
  const field = () => { const host = new Node('div'); sections.pipe(host, 1); const ns = all(host); return { inp: ns.find((n) => n.id === UI.forms.idOf('p:1', 'surge.pMax')), us: ns.find((n) => n.id === UI.forms.idOf('p:1', 'surge.pMax') + '-u') }; };
  const pMax = () => app.model.pipes[0].surge && app.model.pipes[0].surge.pMax;
  let fx;
  try { fx = field(); } catch (e) { fx = null; console.log('  (the section could not be drawn: ' + e.message + ')'); }
  ok('aca2807-13 the field of the maximum pressure is drawn', !!(fx && fx.inp && fx.us));
  if (fx && fx.inp) {
    fx.us.value = 'bar(g)'; fx.us.fire('change');
    ok('aca2807-13 only the unit of a blank limit changed: nothing written, no limit', pMax() === null || pMax() === undefined, JSON.stringify(pMax()));
    fx.inp.value = '10'; fx.inp.fire('change');
    ok('aca2807-13 a number then takes the unit chosen', pMax() && pMax().value === 10 && pMax().unit === 'bar(g)', JSON.stringify(pMax()));
    fx.inp.value = ''; fx.inp.fire('change');
    ok('aca2807-13 erased again: no limit', pMax() === null, JSON.stringify(pMax()));
  }
  const pending = (v) => { const m = PX.examples.get('pump').build(); m.pipes[0].surge = Object.assign({}, m.pipes[0].surge || {}, { pMax: v }); return PX.surge.inputs.checkPipe(M.effective(m, 'base'), M.effective(m, 'base').pipes[0]); };
  ok('aca2807-13 a file of before with {value: null, unit: "bar(g)"}: no limit, P1 complete', !pending({ value: null, unit: 'bar(g)' }).includes('pMax') && !pending(null).includes('pMax'));
  ok('aca2807-13 a limit that is not a pressure is still refused', pending({ value: 10, unit: 'm' }).includes('pMax'));
}

// Review of aca2807, case 11: over time, an exit valve of one node gives the stagnation pressure at its inlet, the static
// pressure outside and no stagnation pressure at its outlet, as in the table of the step; an in-line valve its two sides
console.log('\nReview of aca2807, case 11: the end pressures of a valve over time');
{
  const cy = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const PY = cy.PumpIt, UI = PY.ui, M = PY.model;
  UI.lineChart = { lineChart: () => '' };
  UI.timeFormat = { unitFor: () => 'h', clock: () => '00:00:00' };
  const app = PY.app || (PY.app = {});
  let m = null, run = null;
  Object.assign(app, { prefs: { colUnits: {} }, outUnit: (k, cat) => PY.units.list(cat)[0], eff: () => M.effective(m, 'base'), timeRun: () => run, cursorIndex: () => 0, currentResults: () => run.snapshotAt(0) });
  ['src/ui/results/catalog.js', 'src/ui/results/columns.js', 'src/ui/time/results.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), cy, { filename: f }));
  UI.junctionTypes = UI.junctionTypes || { get: () => null };
  const sim = (id, set) => {
    m = PY.examples.get(id).build();
    if (set) set(m);
    m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: M.q(0, 'h'), stop: M.q(1, 'h'), step: M.q(10, 'min') });
    run = PY.time.run(M.effective(m, 'base'));
  };
  sim('exit', (x) => Object.assign(x.junctions.find((j) => j.id === 3), { lossModel: 'K', K: 15 }));
  const patm = PY.units.toSI(m.system.patm.value, m.system.patm.unit, 'pressure');
  const kgf = (P) => (P - patm) / 98066.5;
  const r = UI.timeResults.rowAt(run, 'valves', 3, 0), st = run.snapshotAt(0);
  const step = UI.resultCatalog.rows('valves', st, M.effective(m, 'base'), { dn: () => '', series: () => '', boundary: () => NaN }).find((x) => x.id === 3);
  ok('aca2807-11 the exit valve: P0 inlet 1.7589, P static outlet 1.5 and no P0 outlet, in kgf/cm²(g)', Math.abs(kgf(r.P0in) - 1.7589) < 1e-4 && Math.abs(kgf(r.Pout) - 1.5) < 1e-9 && !Number.isFinite(r.P0out),
    kgf(r.P0in).toFixed(4) + ' ' + kgf(r.Pout).toFixed(4) + ' ' + r.P0out);
  ok('aca2807-11 ... the same as the table of the step', step && step.P0in === r.P0in && step.Pout === r.Pout && !Number.isFinite(step.P0out));
  sim('pump');
  const v = UI.timeResults.rowAt(run, 'valves', 3, 0), jr = run.snapshotAt(0).junctions[3];
  ok('aca2807-11 an in-line valve: its two stagnation pressures, from its junction', v.P0in === jr.P0in && v.P0out === jr.P0out && v.P0in > v.P0out, v.P0in + ' ' + v.P0out);
}

// The fixes of the UX script of d5fa5e9. Item 1: a model the browser refuses to keep (state.js) is known apart from the
// preferences, and the header hears of each change of that state once
console.log('\nUX script d5fa5e9, item 1: a model the browser does not keep');
{
  const cs = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const stored = new Map();
  let refuse = null; // the key whose write fails, as with no room left
  cs.localStorage = {
    getItem: (k) => (stored.has(k) ? stored.get(k) : null),
    setItem: (k, v) => { if (k === refuse) throw new Error('QuotaExceededError'); stored.set(k, String(v)); },
  };
  cs.PumpIt.ui.dialogs = { toast: () => {} };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/ui/app/state.js'), 'utf8'), cs, { filename: 'src/ui/app/state.js' });
  const app = cs.PumpIt.app, calls = [];
  cs.PumpIt.ui.header = { renderSave: (changed) => calls.push([app.saveFailed, changed]) };
  app.model = { title: 'Estudo A' };
  app.save();
  ok('ux-1 a model kept: no warning', !app.saveFailed && !calls.length && JSON.parse(stored.get('pumpit.model')).title === 'Estudo A');
  refuse = 'pumpit.model';
  app.model = { title: 'Estudo B' };
  app.save(); app.save();
  ok('ux-1 a write refused: the state says so, and the header hears it once', app.saveFailed && calls.length === 1 && calls[0][0] === true && calls[0][1] === true && JSON.parse(stored.get('pumpit.model')).title === 'Estudo A', JSON.stringify(calls));
  app.prefs.grid = false;
  app.savePrefs();
  ok('ux-1 ... the preferences are kept apart from it', app.saveFailed && JSON.parse(stored.get('pumpit.prefs')).grid === false && calls.length === 1);
  refuse = null;
  app.model = { title: 'Estudo C' };
  app.save();
  ok('ux-1 the next write that works takes the warning away, once', !app.saveFailed && calls.length === 2 && calls[1][0] === false && JSON.parse(stored.get('pumpit.model')).title === 'Estudo C', JSON.stringify(calls));
}

// Item 2: the report says what the comparison covered, and confirms only a complete one (import-report.js)
console.log('\nUX script d5fa5e9, item 2: what the import report compared');
{
  const cr = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const PR = cr.PumpIt;
  let body = null;
  PR.ui.dialogs = { modal: (o) => { body = o.body; } };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/ui/app/import-report.js'), 'utf8'), cr, { filename: 'src/ui/app/import-report.js' });
  PR.i18n.setLanguage('pt-BR');
  const IMP = PR.importers.imp;
  const texts = (n) => [n.textContent, ...n.children.flatMap(texts)].filter(Boolean);
  const report = (stored, res = { ok: true, converged: true, pipes: { 1: { m: 10, P0in: 3e5, P0out: 2e5 } } }) => {
    PR.ui.importReport.show('x.imp', { counts: { pipes: 1, junctions: 2, scenario: 'Base' }, notes: [], stored: new Map([[1, stored]]) }, res, IMP);
    return texts(body).join(' | ');
  };
  const all = report({ m: 10, P0in: 3e5, P0out: 2e5 });
  ok('ux-2 everything stored and equal: the steady state matches, 1 of 1 pipe and 2 of 2 ends', all.includes('O regime permanente confere') && all.includes('Vazão mássica, 1 de 1 tubos') && all.includes('Pressão de estagnação, 2 de 2 extremidades de tubo'), all);
  const flow = report({ m: 10, P0in: NaN, P0out: NaN });
  ok('ux-2 only the flow: a partial comparison, and no pressure compared', flow.includes('Comparação parcial') && flow.includes('Vazão mássica, 1 de 1 tubos') && flow.includes('nenhuma extremidade de tubo tem pressão gravada') && !flow.includes('confere'), flow);
  const press = report({ m: NaN, P0in: 3.5e5, P0out: 2.5e5 });
  ok('ux-2 only the pressures, 50 kPa off: compared and found, with the pipe', press.includes('Comparação parcial') && press.includes('nenhum tubo tem vazão gravada') && press.includes('Pressão de estagnação, 2 de 2 extremidades de tubo: maior diferença 50') && press.includes('(P1)'), press);
  const none = report({ m: NaN, P0in: NaN, P0out: NaN });
  ok('ux-2 neither: no comparable data, and nothing else said of the comparison', none.includes('Sem dados comparáveis') && !none.includes('Vazão mássica') && !none.includes('confere'), none);
  const zero = report({ m: 0, P0in: 3e5, P0out: 2e5 });
  ok('ux-2 every stored flow zero: the difference in kg/s, not a percentage', zero.includes('10,0 kg/s, pois todas as vazões gravadas são zero') && !zero.includes('confere'), zero);
  const conv = report({ m: 10, P0in: 3e5, P0out: 2e5 }, { ok: true, converged: false, pipes: { 1: { m: 10, P0in: 3e5, P0out: 2e5 } } });
  ok('ux-2 a calculation that did not converge confirms nothing', conv.includes('O cálculo não convergiu') && !conv.includes('confere'), conv);
  PR.i18n.setLanguage('en');
}

// Item 6: values the labels show alike take one colour, and the legend says so (color-scales.js)
console.log('\nUX script d5fa5e9, item 6: one colour for values that read the same');
{
  const cc = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/network/color-scales.js']);
  const PC = cc.PumpIt, CS = PC.ui.colorScales, F = PC.ui.format;
  PC.i18n.setLanguage('pt-BR');
  const fmtOv = (v, cat) => F.fmt(F.conv(v, cat, cat === 'volFlow' ? 'm³/h' : 'm/s', {}), 3);
  const resOf = (qs) => ({ regime: 'incompressible', pipes: Object.fromEntries(qs.map((q, i) => [i + 1, { Q: q / 3600, V: 1.2 }])) });
  const colours = (ov) => [...ov.vals.values()].map((v) => CS.pipeColor('Q', v, CS.rampT(ov, v)));
  const same = CS.scale(resOf([111.364, 111.364, 111.364]), 'Q', fmtOv);
  ok('ux-6 equal flows: one colour, the middle of the ramp', same.uniform === 'same' && new Set(colours(same)).size === 1 && colours(same)[0] === CS.rampColor(0.5));
  const near = CS.scale(resOf([578.834, 578.834, 578.831, 578.831]), 'Q', fmtOv);
  ok('ux-6 578.834 and 578.831 m³/h, both shown as 579: one colour, not red against blue', near.uniform === 'shown' && new Set(colours(near)).size === 1, colours(near).join(' '));
  const lg = { hidden: true, innerHTML: '' };
  CS.renderLegend(lg, near, 'Q', () => 'm³/h', fmtOv);
  ok('ux-6 ... the legend gives the value once, at the precision shown, without a ramp', lg.innerHTML.includes('Mesmo valor em todos os tubos, na precisão mostrada: 579') && !lg.innerHTML.includes('class="ramp"'), lg.innerHTML);
  CS.renderLegend(lg, same, 'Q', () => 'm³/h', fmtOv);
  ok('ux-6 ... and equal values as such', lg.innerHTML.includes('Mesmo valor em todos os tubos: 111'));
  const spread = CS.scale(resOf([13.56, 175, 100.32]), 'Q', fmtOv);
  ok('ux-6 flows that read differently keep the ramp from end to end', !spread.uniform && CS.rampT(spread, 13.56 / 3600) === 0 && CS.rampT(spread, 175 / 3600) === 1);
  CS.renderLegend(lg, spread, 'Q', () => 'm³/h', fmtOv);
  ok('ux-6 ... with the ramp in the legend', lg.innerHTML.includes('class="ramp"') && lg.innerHTML.includes('13,6') && lg.innerHTML.includes('175'));
  const vel = CS.scale(resOf([100, 100]), 'V', fmtOv);
  ok('ux-6 the velocity of a liquid keeps its fixed scale', vel && !vel.uniform);
  documentStub.getElementById = () => null; // no selector of the overlay on this page
  CS.addOverlay('xr', { cat: 'volFlow', label: 'network.overlay.Q', offered: () => true, values: () => ({ vals: new Map([[1, 0.03], [2, 0.03]]), min: 0, max: 0.1 }), title: () => 'x' });
  delete documentStub.getElementById;
  const given = CS.scale(resOf([1]), 'xr', fmtOv);
  ok('ux-6 a range a module gives stays its own', given.given && !given.uniform && CS.rampT(given, 0.03) === 0.3);
  PC.i18n.setLanguage('en');
}

// Item 7: a key a control has used is no shortcut (keyboard.js), so Home on the tabs of the properties panel does not
// fit the drawing and an arrow does not turn the 3D view
console.log('\nUX script d5fa5e9, item 7: keys that a control used');
{
  const listeners = {};
  documentStub.addEventListener = (type, fn) => { listeners[type] = fn; };
  const ck = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const UI = ck.PumpIt.ui;
  let fits = 0, turns = 0, in3d = false;
  UI.dialogs = { isModalOpen: () => false, closeModal: () => {} };
  UI.help = { open: () => {}, isOpen: () => false, close: () => {} };
  UI.systemWindow = { isOpen: () => false, close: () => {} };
  UI.columnWindow = { isOpen: () => false, close: () => {} };
  UI.canvas = { fit: () => fits++, zoomBy: () => {}, cancel: () => {}, setTool: () => {} };
  UI.scene3d = { active: () => in3d, setMode: () => {} };
  UI.nav3d = { key: () => { turns++; return true; } };
  UI.fullScreen = { toggle: () => {} };
  ck.PumpIt.app = { view: 'net', hideMenus: () => {} };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/ui/app/keyboard.js'), 'utf8'), ck, { filename: 'src/ui/app/keyboard.js' });
  UI.keyboard.bind();
  delete documentStub.addEventListener;
  const press = (key, used) => listeners.keydown({ key, target: { closest: () => null }, defaultPrevented: used, preventDefault() {} });
  press('Home', true);
  ok('ux-7 Home used by a tab bar does not fit the drawing', fits === 0);
  press('Home', false);
  ok('ux-7 ... Home on the drawing still does', fits === 1);
  in3d = true;
  press('ArrowRight', true);
  ok('ux-7 an arrow used by a tab bar does not turn the 3D view', turns === 0);
  press('ArrowRight', false);
  ok('ux-7 ... an arrow on the 3D view still does', turns === 1);
}

// Item 3: in a narrow window the tools of a closed group show too: the rule that shows them weighs as much as the one
// that hides them and comes after it
console.log('\nUX script d5fa5e9, item 3: the tools of a closed group in a narrow window');
{
  const css = (f) => fs.readFileSync(path.join(ROOT, 'src/ui/styles', f), 'utf8');
  const weight = (sel) => (sel.match(/[.:][a-z]/gi) || []).length - (sel.match(/:not\(/g) || []).length;
  const hide = /([^\n{}]*\.palette-items\.shut[^{}]*)\{\s*display:\s*none;\s*\}/.exec(css('network.css'));
  const narrow = css('responsive.css').split('@media (max-width: 860px)')[1] || '';
  const show = /([^\n{}]*\.palette-items\.shut[^{}]*)\{\s*display:\s*flex;\s*\}/.exec(narrow);
  const order = (f) => fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').indexOf('styles/' + f);
  ok('ux-3 the narrow rule weighs as much as the rule that hides the tools, and its sheet comes later', hide && show && weight(show[1]) >= weight(hide[1]) && order('responsive.css') > order('network.css'),
    `${hide && hide[1].trim()} (${hide && weight(hide[1])}) · ${show && show[1].trim()} (${show && weight(show[1])})`);
}

// Review of 6043c80, bugs 2 and 4: a fitting coefficient below zero, or not a number, is refused where it is typed and
// marked where it is loaded; an unknown friction model in a file opens with the pipe pending and its field named
console.log('\nReview of 6043c80: the cells of the fittings and a friction model of a file');
{
  const cr6 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P = cr6.PumpIt, UI = P.ui, M = P.model;
  P.i18n.setLanguage('pt-BR');
  UI.dialogs = { toast() {}, modal() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.inspector = { addSection() {} };
  const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), cr6, { filename: file });
  run('src/ui/app/state.js');
  const app = P.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/files.js');
  run('src/ui/inspector/forms.js');
  run('src/ui/inspector/pending.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, recalc() {}, okResults: () => null });
  // the editor of the fittings, with what it writes kept and its readouts readable
  const commits = [];
  app.setVal = (key, p, v) => commits.push(v);
  const forms = UI.forms;
  UI.forms = Object.assign({}, forms, { section: () => new Node('div'), readout: (label, v) => { const n = new Node('div'); n.textContent = label + ' ' + v; return n; } });
  run('src/ui/inspector/fittings-editor.js');
  const find = (n, id) => { if (n.id === id) return n; for (const c of n.children || []) { const r = find(c, id); if (r) return r; } return null; };
  const all = (n, out = []) => { out.push(n); for (const c of n.children || []) all(c, out); return out; };
  const pipeWith = (fittings) => { const m = P.examples.get('pump').build(); m.pipes[0].fittings = fittings; return M.getObj(M.effective(m, 'base'), 'p:1'); };
  for (const model of ['K', 'KfT']) {
    commits.length = 0;
    const box = UI.fittingsEditor.build('p:1', pipeWith([{ model, qty: 1, value: 1, id: 'custom' }]), { Dh: 0.15405 });
    const cell = find(box, 'fit-v-p:1-0');
    cell.value = '-10'; cell.fire('change');
    const err = find(box, 'fit-v-p:1-0-err');
    ok(`6043c80-2 −10 typed in the ${model} cell is refused: nothing written, the cell marked, the rule told`,
      commits.length === 0 && cell.getAttribute('aria-invalid') === 'true' && err && err.textContent.includes('“-10” não é aceito (um coeficiente de perda é zero ou mais)'), err && err.textContent);
    cell.value = '10'; cell.fire('change');
    ok(`6043c80-2 ... and 10 in the ${model} cell is written`, commits.length === 1 && commits[0][0].value === 10 && !cell.hasAttribute('aria-invalid'));
  }
  {
    // a model saved with −10 (and one with a text): the cell shows the value, marked, and the sum is not given
    const box = UI.fittingsEditor.build('p:1', pipeWith([{ model: 'K', qty: 1, value: -10 }, { model: 'KfT', qty: 1, value: 'abc' }]), { Dh: 0.15405 });
    const c0 = find(box, 'fit-v-p:1-0'), c1 = find(box, 'fit-v-p:1-1'), e0 = find(box, 'fit-v-p:1-0-err'), e1 = find(box, 'fit-v-p:1-1-err');
    const sum = all(box).find((n) => String(n.textContent).startsWith('ΣK'));
    ok('6043c80-2 a loaded −10 shows as it is, marked, with its message', c0.value === '-10' && c0.getAttribute('aria-invalid') === 'true' && e0 && e0.textContent.startsWith('Linha 1 · K: o valor do modelo, -10, não é aceito (um coeficiente de perda é zero ou mais)'), e0 && e0.textContent);
    ok('6043c80-2 a loaded text shows as it is, marked as not a number', c1.value === 'abc' && c1.getAttribute('aria-invalid') === 'true' && e1 && e1.textContent.includes('não é um número'), e1 && e1.textContent);
    ok('6043c80-2 ... and ΣK is not given', sum && sum.textContent.endsWith('—'), sum && sum.textContent);
    c0.fire('keydown', { key: 'Escape' });
    ok('6043c80-2 Esc keeps the loaded value marked', c0.getAttribute('aria-invalid') === 'true');
    // a fitting saved without a quantity counts one, as the core reads it: its cell is not marked
    const b2 = UI.fittingsEditor.build('p:1', pipeWith([{ model: 'K', value: 2, id: 'custom' }]), { Dh: 0.15405 });
    ok('6043c80-2 a fitting saved without a quantity is not marked (it counts one)', !find(b2, 'fit-q-p:1-0').hasAttribute('aria-invalid') && !find(b2, 'fit-v-p:1-0').hasAttribute('aria-invalid'));
  }
  {
    // the calibrated tee of the .fth importer (F-23) keeps its negative K, and takes a negative one typed
    commits.length = 0;
    const box = UI.fittingsEditor.build('p:1', pipeWith([{ model: 'K', qty: 1, value: 2, id: 'imported' }, { model: 'K', qty: 1, value: -1.5, id: 'imported-tee' }]), { Dh: 0.15405 });
    const c1 = find(box, 'fit-v-p:1-1');
    const marked = c1.hasAttribute('aria-invalid');
    c1.value = '-1'; c1.fire('change');
    ok('6043c80-2 a calibrated tee keeps −1.5 unmarked and takes −1', !marked && commits.length === 1 && commits[0][1].value === -1);
  }
  UI.forms = forms;
  // a JSON file with an unknown friction model, and one whose fitting is −10, opened in the editor
  const text = (set) => { const m = P.examples.get('pump').build(); set(m); return JSON.stringify(m); };
  app.loadModel(JSON.parse(text((m) => { m.pipes[1].friction.model = 'typo'; })), { fit: false });
  const v = app.validation(), items = UI.pending.of('p:2');
  ok('6043c80-4 a file with the friction model "typo" opens with P2 pending and the model kept', app.model.pipes[1].friction.model === 'typo' && !v.ok && v.undef.size === 1 && v.undef.has('p:2'),
    [...v.undef].map(([k, x]) => k + ': ' + x.join('; ')).join(' | '));
  ok('6043c80-4 ... its message names the model and points to the friction field', items.length === 1 && items[0].text.includes('"typo"') && items[0].path === 'friction.model', JSON.stringify(items));
  app.loadModel(JSON.parse(text((m) => { delete m.pipes[0].friction; })), { fit: false });
  const nf = UI.pending.of('p:1');
  ok('6043c80-4 a file without the friction of P1 opens (it was refused as not a model) with P1 pending at its friction field', !app.validation().ok && nf.length === 1 && nf[0].path === 'friction.model', JSON.stringify(nf));
  app.loadModel(JSON.parse(text((m) => { m.pipes[0].fittings = [{ model: 'K', qty: 1, value: 0.5 }, { model: 'K', qty: 1, value: -10 }]; })), { fit: false });
  const nk = UI.pending.of('p:1');
  ok('6043c80-2 a file with −10 in fitting 2 opens with P1 pending at the cell of that fitting', !app.validation().ok && nk.length === 1 && nk[0].path === '#fit-v-p:1-1', JSON.stringify(nk));
  // review of 319654f, bug 4: a file with a pipe id twice is refused, naming it, and the study open stays with its history
  app.loadModel(JSON.parse(text(() => {})), { fit: false });
  const kept = JSON.stringify(app.model), undoBefore = JSON.stringify(app.undoStack || null);
  let err = '';
  try { app.replaceModel(JSON.parse(text((m) => { m.pipes.push(Object.assign(JSON.parse(JSON.stringify(m.pipes[0])), { id: m.pipes[1].id })); })), { fit: false }); } catch (e) { err = e.message; }
  ok('319654f-4 a file with pipe P2 twice is refused, naming it', err.includes(P.i18n.t('core.model.duplicate.pipe', { id: 2 })), err);
  ok('319654f-4 ... the study open and its undo history stay as they were', JSON.stringify(app.model) === kept && JSON.stringify(app.undoStack || null) === undoBefore);
  err = '';
  try { app.replaceModel(JSON.parse(text((m) => { m.junctions.push(Object.assign(JSON.parse(JSON.stringify(m.junctions[0])), { id: m.junctions[2].id })); })), { fit: false }); } catch (e) { err = e.message; }
  ok('319654f-4 a file with a junction id twice is refused, naming it', err.includes(P.i18n.t('core.model.duplicate.junction', { id: 3 })) && JSON.stringify(app.model) === kept, err);
}

console.log('\nReview of d05430d: a point added to a curve, the count of fittings and the chart of a stopped pump');
{
  const cb = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P = cb.PumpIt, UI = P.ui, M = P.model;
  P.i18n.setLanguage('pt-BR');
  const app = P.app || (P.app = {});
  const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), cb, { filename: file });
  UI.forms = { el: UI.dom.el, section: () => new Node('div'), hint: (h) => { const n = new Node('p'); n.html = h; return n; }, remember() {}, unitOptions: () => '' };
  run('src/ui/inspector/curve-editor.js');
  const find = (n, id) => { if (n.id === id) return n; for (const c of n.children || []) { const r = find(c, id); if (r) return r; } return null; };
  const all = (n, out = []) => { out.push(n); for (const c of n.children || []) all(c, out); return out; };
  let curve = null;
  app.getVal = () => curve;
  app.setVal = (k, pth, v) => { curve = v; };
  const editor = () => UI.curveEditor.build('j:2', 'curve', 'Altura', { xCat: 'volFlow', yCat: 'head', yName: 'Altura' });
  const addPoint = (box) => all(box).find((n) => n.tagName === 'BUTTON' && n.html === P.i18n.t('inspector.curve.addPoint')).fire('click');
  // item 15: a flow of 0.0002 m³/s, then a point added: a quarter above, not 0
  curve = { x: [0, 0.0002], y: [30, 25], xUnit: 'm³/s', yUnit: 'm', fit: '2' };
  addPoint(editor());
  ok('15 a point added after 0.0002 m³/s is at 0.00025 m³/s (it was 0, the flow of the first point)', curve.x[2] === 0.00025 && curve.y[2] === 25, JSON.stringify(curve.x));
  addPoint(editor());
  ok('15 ... and the next at 0.0003125 (four significant digits)', curve.x[3] === 0.0003125, JSON.stringify(curve.x));
  curve = { x: [0, 120, 60], y: [30, 20, 26], xUnit: 'm³/h', yUnit: 'm', fit: '2' };
  addPoint(editor());
  ok('15 the point added goes above the highest flow, not the last row, with the head of that point', curve.x[3] === 150 && curve.y[3] === 20, JSON.stringify(curve.x));
  curve = { x: [], y: [], xUnit: 'm³/h', yUnit: 'm', fit: '2' };
  addPoint(editor());
  ok('15 the first point is at zero flow', curve.x.length === 1 && curve.x[0] === 0);
  // a flow that another point has: the row is marked, and a typed one is not taken
  curve = { x: [0, 50, 50], y: [30, 26, 25], xUnit: 'm³/h', yUnit: 'm', fit: '2' };
  let box = editor();
  const c1 = find(box, 'cv-j:2-curve-x-1'), c2 = find(box, 'cv-j:2-curve-x-2'), c0 = find(box, 'cv-j:2-curve-x-0');
  const e2 = find(box, 'cv-j:2-curve-x-2-err');
  ok('15 two points at 50 m³/h: both rows are marked, with the reason', c1.getAttribute('aria-invalid') === 'true' && c2.getAttribute('aria-invalid') === 'true' && !c0.hasAttribute('aria-invalid')
    && e2 && e2.textContent.includes('outro ponto tem esta vazão') && e2.textContent.startsWith('Linha 3 · Vazão'), e2 && e2.textContent);
  curve = { x: [0, 50, 100], y: [30, 26, 20], xUnit: 'm³/h', yUnit: 'm', fit: '2' };
  const before = JSON.stringify(curve);
  box = editor();
  const c = find(box, 'cv-j:2-curve-x-2');
  c.value = '50'; c.fire('change');
  ok('15 a flow typed that another point has is not taken: the cell is marked', JSON.stringify(curve) === before && c.getAttribute('aria-invalid') === 'true');
  c.value = '80'; c.fire('change');
  ok('15 ... and another flow is', curve.x[2] === 80);
  // TODO b: a fitting saved without a quantity counts one, as the core reads it
  for (const f of ['src/ui/model-data/model-data.js', 'src/ui/network/info-card.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    ok(`TODO b ${f}: a fitting without a quantity counts one`, /f\.qty \?\? 1/.test(src) && !/f\.qty \|\| 0/.test(src));
  }
  // TODO d: the chart of a stopped pump
  let drawn = null;
  UI.lineChart = { lineChart: (o) => { drawn = o; return ''; } };
  let m = null, res = null;
  Object.assign(app, {
    version: 1, prefs: {}, outUnit: (k, cat) => (cat === 'volFlow' ? 'm³/h' : 'm'), validation: () => ({ ok: true }),
    timeRun: () => null, currentResults: () => res, scenario: () => ({ id: 'base', name: 'Base' }),
    eff: () => M.effective(m, 'base'),
  });
  run('src/ui/charts/pump-chart.js');
  const setUp = (fields) => { m = P.examples.get('pump').build(); Object.assign(m.junctions[1], fields); app.version++; res = P.solver.run(M.effective(m, 'base')); };
  const draw = () => { drawn = null; const notes = new Node('p'); UI.pumpChart.render(new Node('div'), new Node('div'), notes); return { d: drawn, notes: notes.html || '' }; };
  setUp({ state: 'offClosed', speed: 90 });
  let r = draw();
  ok('TODO d a stopped pump: its curve is the nominal one, as a reference, dashed and grey',
    r.d.series[0].name === 'Curva nominal a 90% (só referência)' && r.d.series[0].dash && r.d.series[0].color === 'var(--ink-3)', r.d.series[0].name);
  ok('TODO d ... its point is that of the stopped pump, at no flow', r.d.points.length === 1 && r.d.points[0].label.startsWith('Bomba parada: 0 m³/h') && !r.d.points[0].label.startsWith('Operação'), r.d.points[0] && r.d.points[0].label);
  ok('TODO d ... and the note says it blocks the flow', r.notes.includes('está parada e bloqueia o escoamento'), r.notes);
  setUp({ state: 'offOpen' });
  r = draw();
  ok('TODO d a stopped pump that lets the flow through says so', r.notes.includes('deixa o escoamento passar') && r.d.points[0].label.startsWith('Bomba parada'), r.notes);
  setUp({ state: 'offClosed', mode: 'controlFlow', setQ: M.q(80, 'm³/h') });
  r = draw();
  ok('TODO d a stopped pump its control drives: the nominal curve at 100 %', r.d.series[0].name === 'Curva nominal a 100% (só referência)', r.d.series[0].name);
  setUp({ state: 'on', speed: 90 });
  r = draw();
  ok('TODO d a running pump keeps its legend and point', r.d.series[0].name === 'Bomba a 90%' && r.d.points[0].label.startsWith('Operação') && !r.notes.includes('parada'), r.d.series[0].name);
}

// ------------------------------------------------------------ catalogue pipes across scenarios (review of e81e282)
// Items 1, 5, 6 and 8 and the first loss of a row (item 7), on two atmospheric reservoirs (surfaces at 30 and 10 m)
// joined by P1 of 800 m of water at 20 °C, with a child scenario: the material back from the parent, a size changed in
// the base under a series of the child, a section of the child's own under a catalogue the base chooses, and files
// saved in those states (decisions P-09 to P-11 of docs/pipe-library.md).
console.log('\nReview of e81e282: catalogue pipes across scenarios and the first loss of a row');
{
  const cx = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const PX = cx.PumpIt, UI = PX.ui, M = PX.model, D = PX.data, q = M.q;
  const toasts = [];
  UI.dialogs = { toast: (s) => toasts.push(s), modal() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.inspector = { addSection() {} };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), cx, { filename: f });
  run('src/ui/app/state.js');
  const app = PX.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/files.js');
  run('src/ui/inspector/forms.js');
  run('src/ui/inspector/pipe-losses-table.js');
  UI.junctionTypes = { get: (type) => ({ connectionElevation: type === 'reservoir' }) };
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, recalc() {}, okResults: () => null });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  app.effObj = (k) => M.getObj(app.eff(), k);
  app.getVal = (k, p) => M.effValue(app.model, app.model.scenarios.current, k, p);
  app.isOv = (k, p) => M.isOverridden(app.model, app.model.scenarios.current, k, p);
  PX.i18n.setLanguage('pt-BR');
  const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const reopen = () => app.loadModel(JSON.parse(JSON.stringify(app.model)), { fit: false });
  // the two reservoirs and P1 of a catalogue (its bore as the field holds it) or of a user-defined material
  const tanks = (mat, geometry) => {
    const m = M.newModel();
    const r1 = Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(30, 'm'), surfP: q(0, 'kgf/cm²(g)') });
    const r2 = Object.assign(M.newJunction('reservoir', 2, 100, 0), { liquidElev: q(10, 'm'), surfP: q(0, 'kgf/cm²(g)') });
    const p = Object.assign(M.newPipe(1, 1, 2), { length: q(800, 'm'), material: mat });
    p.geometry = Object.assign(p.geometry, geometry || { kind: 'circular', d: q(M.catalogueBore(mat), 'mm') });
    m.junctions = [r1, r2]; m.pipes = [p]; m.nextId = { j: 3, p: 2 };
    return m;
  };
  let child = null, grand = null;
  const start = (mat, geometry) => {
    app.model = tanks(mat, geometry); app.undoStack = []; app.redoStack = [];
    child = M.addScenario(app.model, 'base', 'child').id;
    grand = M.addScenario(app.model, child, 'grandchild').id;
    app.model.scenarios.current = child;
  };
  const at = (sid) => { app.model.scenarios.current = sid; };
  const pipe = (sid = app.model.scenarios.current, m = app.model) => M.getObj(M.effective(m, sid), 'p:1');
  const d = (sid, m) => pipe(sid, m).geometry.d.value;
  const flow = (sid = app.model.scenarios.current, m = app.model) => PX.solver.run(M.effective(m, sid)).pipes[1].Q * 1000;
  const own = (sid = child, prefix = 'p:1|') => Object.keys(app.model.scenarios.list.find((s) => s.id === sid).overrides).filter((k) => k.startsWith(prefix)).sort().join(',');
  const direct = (mat) => flow('base', tanks(mat));

  // item 1: the material back from the parent is the parent's pipe, whatever size the abandoned catalogue had
  start({ kind: 'steel', nps: '1/2', sch: '80' });
  const q12 = flow('base');
  ok('E1 the base: steel 1/2" Sch 80, 13.87 mm, 0.062515 L/s', d('base') === 13.87 && near(q12, 0.0625150, 1e-5), String(q12));
  app.setVal('p:1', 'material.kind', 'ductile');
  ok('E1 ductile iron in the child: DN 80 K9', pipe().material.nps === '80' && pipe().material.sch === 'K9' && d(child) === 80);
  app.clearOv('p:1', 'material.kind');
  ok('E1 the material restored: steel 1/2" Sch 80, 13.87 mm and the flow of the base (was NPS 3 Sch 40, 6.505441 L/s)',
    pipe().material.nps === '1/2' && pipe().material.sch === '80' && d(child) === 13.87 && flow() === q12, `${pipe().material.nps} ${pipe().material.sch} ${d(child)} ${flow()}`);
  ok('E1 nothing of the pipe is left changed in the child, nor in the grandchild', own() === '' && own(grand) === '' && d(grand) === 13.87, own());
  app.undo();
  ok('E1 undo brings back ductile iron DN 80 in the child and the grandchild', pipe().material.kind === 'ductile' && d(child) === 80 && d(grand) === 80);
  start({ kind: 'steel', nps: '8', sch: '80' });
  const q8 = flow('base');
  app.setVal('p:1', 'material.kind', 'hdpe');
  ok('E1 HDPE in the child: OD 225 SDR 11', pipe().material.nps === '225' && pipe().material.sch === '11');
  app.clearOv('p:1', 'material.kind');
  ok('E1 restored from HDPE: steel 8" Sch 80, 193.68 mm, 72.15674 L/s (was Sch 40, 81.35626 L/s)',
    pipe().material.sch === '80' && d(child) === 193.68 && near(flow(), 72.15674, 1e-6) && flow() === q8 && own() === '', `${pipe().material.sch} ${flow()} ${own()}`);
  // a size of the child's own, in a catalogue of the same sizes, stays; its series of stainless steel does not
  start({ kind: 'steel', nps: '8', sch: '80' });
  app.setVal('p:1', 'material.nps', '2');
  app.setVal('p:1', 'material.kind', 'stainless');
  ok('E1 stainless steel in a child with 2": 2" 10S', pipe().material.nps === '2' && pipe().material.sch === '10S');
  app.clearOv('p:1', 'material.kind');
  ok('E1 steel back: the 2" of the child stays, with the Sch 80 of the base and its bore',
    pipe().material.nps === '2' && pipe().material.sch === '80' && d(child) === M.catalogueBore({ kind: 'steel', nps: '2', sch: '80' }) && own() === 'p:1|geometry.d,p:1|material.nps', own());
  // a roughness typed in the child stays, the default one of the abandoned material goes
  start({ kind: 'steel', nps: '8', sch: '80' });
  app.setVal('p:1', 'material.kind', 'hdpe');
  app.setVal('p:1', 'friction.eps', q(0.2, 'mm'));
  app.clearOv('p:1', 'material.kind');
  ok('E1 control: a roughness of the child stays when the material comes back', pipe().friction.eps.value === 0.2 && d(child) === 193.68 && own() === 'p:1|friction.eps', own());

  // item 8: a series of the child under a size changed in the base
  start({ kind: 'steel', nps: '8', sch: '80' });
  app.setVal('p:1', 'material.sch', 'XS');
  ok('E8 XS in the child: 193.68 mm, the same bore as Sch 80, no diameter of its own', d(child) === 193.68 && own() === 'p:1|material.sch', own());
  at('base');
  app.setVal('p:1', 'material.nps', '24');
  const q24 = direct({ kind: 'steel', nps: '24', sch: 'XS' });
  ok('E8 NPS 24 in the base: the child calculates 24" XS, 584.20 mm and 1300.80210 L/s, as the direct choice (was 547.67 mm, 1099.08831 L/s)',
    pipe(child).material.nps === '24' && d(child) === 584.2 && flow(child) === q24 && near(q24, 1300.80210, 1e-8), `${d(child)} ${flow(child)}`);
  ok('E8 … and the grandchild, which inherits from the child', d(grand) === 584.2);
  ok('E8 the base keeps Sch 80: 547.67 mm and 1099.08831 L/s', d('base') === 547.67 && near(flow('base'), 1099.08831, 1e-8));
  app.setVal('p:1', 'material.nps', '8');
  ok('E8 the base back to NPS 8: the child is 8" XS again, with nothing but its series', d(child) === 193.68 && own() === 'p:1|material.sch', own());
  app.undo();
  ok('E8 undo: 24" in both again', d(child) === 584.2 && d('base') === 547.67);
  reopen();
  ok('E8 saved and opened again: the same pair and no note', d(child) === 584.2 && flow(child) === q24 && !toasts.length, toasts.join(' | '));
  // a file saved in the wrong state: the child holds XS and inherits the bore of 24" Sch 80
  {
    const m = tanks({ kind: 'steel', nps: '24', sch: '80' });
    const c = M.addScenario(m, 'base', 'child');
    c.overrides['p:1|material.sch'] = 'XS';
    toasts.length = 0;
    app.loadModel(JSON.parse(JSON.stringify(m)), { fit: false });
    ok('E8 a file of before: the child gets the bore of 24" XS on opening', d('s1') === 584.2 && flow('s1') === q24 && d('base') === 547.67, String(d('s1')));
    ok('E8 … and the note names the pipe and the scenario', toasts.length === 1 && toasts[0].includes('Seção ajustada') && toasts[0].includes('P1 (child)'), toasts.join(' | '));
  }
  // controls of the file fix: a base built by code with a geometry of its own, and a child with both of its own
  {
    const m = tanks({ kind: 'steel', nps: '4', sch: '40' }, { kind: 'circular', d: q(90, 'mm') });
    const c = M.addScenario(m, 'base', 'child');
    c.overrides['p:1|material.sch'] = '80';
    c.overrides['p:1|geometry.d'] = q(70, 'mm');
    toasts.length = 0;
    app.loadModel(JSON.parse(JSON.stringify(m)), { fit: false });
    ok('E8 control: the base and a child with both of their own open as they were, with no note', d('base') === 90 && d('s1') === 70 && !toasts.length, `${d('base')} ${d('s1')} ${toasts.join(' | ')}`);
  }

  // item 5: a diameter of the child's own under a base that goes to a catalogue and back
  start({ kind: 'user', nps: '4', sch: '40' }, { kind: 'circular', d: q(100, 'mm') });
  app.setVal('p:1', 'geometry.d', q(200, 'mm'));
  const q200 = flow();
  ok('E5 200 mm in the child: 78.51674 L/s', near(q200, 78.51674, 1e-6), String(q200));
  at('base');
  app.setVal('p:1', 'material.kind', 'steel');
  ok('E5 steel in the base: the child calculates steel 4" Sch 40, 102.26 mm, and keeps its 200 mm dormant',
    d(child) === 102.26 && own() === '' && JSON.stringify(app.model.scenarios.list[1].parked) === '{"p:1":{"geometry.d":{"value":200,"unit":"mm"}}}', JSON.stringify(app.model.scenarios.list[1].parked));
  reopen();
  at('base');
  app.setVal('p:1', 'material.kind', 'user');
  app.setVal('p:1', 'geometry.d', q(100, 'mm'));
  ok('E5 saved, opened, and the base back to 100 mm user-defined: the child has its 200 mm and 78.51674 L/s (was 100 mm, 12.60428 L/s)',
    d(child) === 200 && flow(child) === q200 && own() === 'p:1|geometry.d' && !app.model.scenarios.list[1].parked, `${d(child)} ${own()}`);
  ok('E5 the base calculates its 100 mm', d('base') === 100 && near(flow('base'), 12.60428, 1e-6));
  app.undo(); app.undo();
  ok('E5 two undos: steel in both, the 200 mm dormant again', d(child) === 102.26 && !!app.model.scenarios.list[1].parked);
  // a pipe deleted takes its dormant section with it
  app.selSet = new Set(['p:1']);
  app.deleteSelection();
  ok('E5 the pipe deleted: no dormant section is left', !app.model.scenarios.list[1].parked);

  // item 6: a rectangular section of the child's own
  start({ kind: 'user', nps: '4', sch: '40' }, { kind: 'circular', d: q(100, 'mm') });
  app.setVal('p:1', 'geometry.kind', 'rectangular');
  app.setVal('p:1', 'geometry.width', q(200, 'mm'));
  app.setVal('p:1', 'geometry.height', q(150, 'mm'));
  const qRect = flow();
  ok('E6 a rectangle 200 × 150 mm in the child: 68.01648 L/s', near(qRect, 68.01648, 1e-6), String(qRect));
  at('base');
  app.setVal('p:1', 'material.kind', 'steel');
  ok('E6 steel in the base: the child is circular steel 4" Sch 40, 13.37277 L/s, as the control (was the rectangle, 68.01648 L/s)',
    pipe(child).geometry.kind === 'circular' && d(child) === 102.26 && flow(child) === flow('base') && near(flow(child), 13.37277, 1e-6), `${pipe(child).geometry.kind} ${flow(child)}`);
  app.setVal('p:1', 'material.kind', 'user');
  ok('E6 the base user-defined again: the rectangle of the child comes back', pipe(child).geometry.kind === 'rectangular' && flow(child) === qRect);
  // the child restores the material of a base of a catalogue: its rectangle goes dormant, and comes back with its own
  // user-defined material
  at('base'); app.setVal('p:1', 'material.kind', 'steel');
  at(child); app.setVal('p:1', 'material.kind', 'user');
  ok('E6 user-defined in the child: its rectangle again', pipe().geometry.kind === 'rectangular' && flow() === qRect);
  app.clearOv('p:1', 'material.kind');
  ok('E6 the material restored in the child: steel 4" Sch 40, circular, the rectangle dormant', pipe().geometry.kind === 'circular' && d(child) === 102.26 && own() === '' && !!app.model.scenarios.list[1].parked, own());
  app.setVal('p:1', 'material.kind', 'user');
  ok('E6 user-defined again: the rectangle back', pipe().geometry.kind === 'rectangular' && flow() === qRect);
  // a file saved in the wrong state: a rectangle of the child under the steel of the base
  {
    const m = tanks({ kind: 'steel', nps: '4', sch: '40' });
    const c = M.addScenario(m, 'base', 'child');
    Object.assign(c.overrides, { 'p:1|geometry.kind': 'rectangular', 'p:1|geometry.width': q(200, 'mm'), 'p:1|geometry.height': q(150, 'mm') });
    toasts.length = 0;
    app.loadModel(JSON.parse(JSON.stringify(m)), { fit: false });
    ok('E6 a file of before: the child is circular steel on opening, with a note, and its rectangle dormant',
      pipe('s1').geometry.kind === 'circular' && d('s1') === 102.26 && toasts.length === 1 && !!app.model.scenarios.list[1].parked, toasts.join(' | '));
    at('base'); app.setVal('p:1', 'material.kind', 'user');
    ok('E6 … which comes back once the base is user-defined', pipe('s1').geometry.kind === 'rectangular' && flow('s1') === qRect);
  }

  // the section of a catalogue pipe has no restore of its own, and a restore by code gives the catalogue's again
  start({ kind: 'steel', nps: '8', sch: '80' });
  app.setVal('p:1', 'material.nps', '2');
  const all = (n, out = []) => { out.push(n); for (const c of n.children || []) all(c, out); return out; };
  const dots = (f) => all(f).filter((n) => n.tagName === 'BUTTON' && (n.getAttribute('class') || n.className || '').includes('ov-dot')).length;
  ok('E9 the diameter of the child is its own, from 2" Sch 80', app.isOv('p:1', 'geometry.d') && d(child) === M.catalogueBore({ kind: 'steel', nps: '2', sch: '80' }));
  ok('E9 a derived diameter has no restore dot; the same field of a user-defined material has one',
    dots(UI.forms.wrap('p:1', 'geometry.d', 'D', documentStub.createElement('input'), { derived: true })) === 0 && dots(UI.forms.wrap('p:1', 'geometry.d', 'D', documentStub.createElement('input'))) === 1);
  app.clearOv('p:1', 'geometry.d');
  ok('E9 a restore of that diameter by code keeps the bore of 2" Sch 80', d(child) === M.catalogueBore({ kind: 'steel', nps: '2', sch: '80' }));

  // item 7: the first loss typed in an empty row of a child, then the base raises the connection
  start({ kind: 'steel', nps: '8', sch: '80' });
  const typeIn = (sid, field, text) => {
    at(sid);
    const inp = all(UI.pipeLossesTable.build('j:2', M.getObj(app.eff(), 'j:2'))).find((n) => n.id === 'pk-2-1-' + field);
    inp.value = text; inp.fire('change');
  };
  typeIn(child, 'kIn', '1');
  ok('E7 K arriving 1 in an empty row of the child: that field alone, 71.58796 L/s', own(child, 'j:2|') === 'j:2|pipeK.1.kIn' && near(flow(child), 71.58796, 1e-6), own(child, 'j:2|'));
  typeIn('base', 'elev', '20');
  ok('E7 the base raises the connection to 20 m: the child follows, 49.78487 L/s (was 71.58796 L/s)',
    near(flow('base'), 49.78487, 1e-6) && near(flow(child), 49.78487, 1e-6) && M.getObj(M.effective(app.model, child), 'j:2').pipeK[1].kIn === 1, String(flow(child)));
  reopen();
  ok('E7 saved and opened again: the same', near(flow(child), 49.78487, 1e-6) && own(child, 'j:2|') === 'j:2|pipeK.1.kIn');
}

// ------------------------------------------------------------ another model in place of the one open (review of e81e282)
// Items 2, 3 and 9, on two files A and B with the same ids (two atmospheric reservoirs at 30 and 10 m, P1 of steel 8"
// Sch 80 of 800 m in A and 1600 m in B, a child scenario s1 in each): a field being edited in A when B comes, a dialog
// of A confirmed after B came, a refused file as a control, and two readings of files that end in either order.
console.log('\nReview of e81e282: another model in place of the one open');
{
  const cx = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const PX = cx.PumpIt, UI = PX.ui, M = PX.model, q = M.q;
  // what these modules use of the page: the box of the dialogs, the focus, and the files read
  const doc = documentStub;
  const byId = {};
  for (const id of ['toast', 'modal', 'modal-title', 'modal-body', 'modal-actions']) byId['#' + id] = new Node('div');
  byId['#modal .modal'] = new Node('div');
  const page = new Node('div');
  page.appendChild(byId['#modal']);
  byId['#modal'].parentElement = page;
  byId['#modal'].hidden = true;
  Object.assign(doc, { body: new Node('body'), querySelector: (s) => byId[s] || null, getElementById: () => ({}) });
  doc.activeElement = doc.body;
  Object.defineProperty(Node.prototype, 'innerHTML', { configurable: true, set(h) { this.html = h; this.children = []; } });
  Node.prototype.matches = function (s) { return s.split(',').map((x) => x.trim().toUpperCase()).includes(this.tagName); };
  Node.prototype.focus = function () { doc.activeElement = this; };
  // leaving a field: its change fires when its text was typed
  Node.prototype.blur = function () { if (doc.activeElement === this) doc.activeElement = doc.body; if (this.typed) { this.typed = false; this.fire('change'); } };
  const typing = (inp, text) => { inp.value = text; inp.typed = true; doc.activeElement = inp; };
  Object.assign(cx, { setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0, TextDecoder });
  const readers = [];
  cx.FileReader = class {
    constructor() { readers.push(this); }
    readAsText(f) { this.file = f; }
    readAsArrayBuffer(f) { this.file = f; this.bytes = true; }
    finish() { this.result = this.bytes ? new TextEncoder().encode(this.file.text).buffer : this.file.text; this.onload(); }
  };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), cx, { filename: f });
  UI.focusKeep = { tabbables: () => [] };
  run('src/ui/common/dialogs.js');
  const toasts = [];
  const toast0 = UI.dialogs.toast;
  UI.dialogs.toast = (s) => { toasts.push(s); toast0(s); };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.inspector = { addSection() {} };
  UI.scene3d.ensureVisible = () => {};
  run('src/ui/app/state.js');
  const app = PX.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/files.js');
  run('src/ui/inspector/forms.js');
  run('src/ui/inspector/pipe-losses-table.js');
  UI.junctionTypes = { get: (type) => ({ connectionElevation: type === 'reservoir' }) };
  let saved = null;
  Object.assign(app, { changed: () => { app.version++; app.save(); }, pruneSelection() {}, renderAll() {}, save() { saved = JSON.stringify(app.model); }, recalc() {}, okResults: () => null });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  app.effObj = (k) => M.getObj(app.eff(), k);
  app.getVal = (k, p) => M.effValue(app.model, app.model.scenarios.current, k, p);
  app.isOv = (k, p) => M.isOverridden(app.model, app.model.scenarios.current, k, p);
  PX.i18n.setLanguage('pt-BR');
  const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const all = (n, out = []) => { out.push(n); for (const c of n.children || []) all(c, out); return out; };
  const study = (title, len, child) => {
    const m = M.newModel();
    m.title = title;
    const r1 = Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(30, 'm'), surfP: q(0, 'kgf/cm²(g)') });
    const r2 = Object.assign(M.newJunction('reservoir', 2, 100, 0), { liquidElev: q(10, 'm'), surfP: q(0, 'kgf/cm²(g)') });
    const mat = { kind: 'steel', nps: '8', sch: '80' };
    const p = Object.assign(M.newPipe(1, 1, 2), { length: q(len, 'm'), material: mat });
    p.geometry = Object.assign(p.geometry, { kind: 'circular', d: q(M.catalogueBore(mat), 'mm') });
    m.junctions = [r1, r2]; m.pipes = [p]; m.nextId = { j: 3, p: 2 };
    M.addScenario(m, 'base', child);
    return JSON.stringify(m);
  };
  const A = study('A', 800, 'child of A'), B = study('B', 1600, 'child of B');
  const flow = (m = app.model) => PX.solver.run(M.effective(m, m.scenarios.current)).pipes[1].Q * 1000;
  const len = (m = app.model) => M.getObj(M.effective(m, m.scenarios.current), 'p:1').length.value;
  const kIn = (m = app.model) => { const pk = M.getObj(M.effective(m, m.scenarios.current), 'j:2').pipeK; return pk && pk[1] ? pk[1].kIn || 0 : 0; };
  const open = (text, name = 'B.json') => { UI.files.openFile({ name, text }); return readers[readers.length - 1]; };
  const startA = () => { app.loadModel(JSON.parse(A), { fit: false }); app.undoStack = []; app.redoStack = []; readers.length = 0; toasts.length = 0; };
  const isB = (m = app.model) => m.title === 'B' && len(m) === 1600 && kIn(m) === 0 && near(flow(m), 50.17109, 1e-6);
  const savedB = () => isB(JSON.parse(saved));
  // the length of P1 as the inspector draws it (its unit selector on m, as the page shows it)
  const lengthField = () => {
    const f = all(UI.forms.qty('p:1', 'length', 'Comprimento', 'length'));
    f.find((x) => x.id === UI.forms.idOf('p:1', 'length') + '-u').value = 'm';
    return f.find((x) => x.id === UI.forms.idOf('p:1', 'length'));
  };

  // item 2: the length of P1 being typed in A when B is dropped
  startA();
  ok('F2 A: 800 m, 72.15674 L/s; B: 1600 m, 50.17109 L/s', near(flow(), 72.15674, 1e-6) && near(flow(JSON.parse(B)), 50.17109, 1e-6));
  let inp = lengthField();
  typing(inp, '1200');
  open(B).finish();
  ok('F2 B opens with its own 1600 m and 50.17109 L/s, and is saved so (was 1200 m, 58.36376 L/s)', isB() && savedB(), `${len()} ${flow()}`);
  inp.value = '1300'; inp.fire('change');
  ok('F2 a late change of the field of A writes nothing into B', isB() && app.undoStack.length === 2, String(len()));
  app.undo();
  ok('F2 undo of the open: A with the 1200 m typed in it, 58.36376 L/s', app.model.title === 'A' && len() === 1200 && near(flow(), 58.36376, 1e-6), `${len()} ${flow()}`);
  app.undo();
  ok('F2 undo again: A as it was, 800 m', app.model.title === 'A' && len() === 800);
  // the same with K arriving of P1 at J2 being typed in A
  startA();
  inp = all(UI.pipeLossesTable.build('j:2', M.getObj(app.eff(), 'j:2'))).find((n) => n.id === 'pk-2-1-kIn');
  typing(inp, '100');
  open(B).finish();
  ok('F2 the cell: B keeps its 1600 m, no loss and 50.17109 L/s, and is saved so (was K arriving 100, 37.69938 L/s)', isB() && savedB(), `${kIn()} ${flow()}`);
  inp.value = '200'; inp.fire('change');
  ok('F2 a late change of the cell of A writes nothing into B', isB());
  app.undo();
  ok('F2 undo of the open: A with K arriving 100 at 800 m', app.model.title === 'A' && kIn() === 100 && len() === 800);
  // a field drawn for B writes into B
  app.redo();
  inp = lengthField();
  inp.value = '1700'; inp.fire('change');
  ok('F2 control: a field drawn for B still writes into B', app.model.title === 'B' && len() === 1700);

  // a file whose scenarios come from themselves through their parents, or from a scenario not in it (a file edited by
  // hand): refused with a message, the study open kept (was a page that hung, looking for the parents forever)
  const withScenarios = (...extra) => { const m = JSON.parse(B); m.scenarios.list.push(...extra); return JSON.stringify(m); };
  startA();
  open(withScenarios({ id: 'x1', name: 'a', parent: 'x2', overrides: {} }, { id: 'x2', name: 'b', parent: 'x1', overrides: {} })).finish();
  ok('SC scenarios in a loop: refused, naming both, A open as it was',
    app.model.title === 'A' && len() === 800 && /O cenário "x1" vem, por meio dos seus pais, dele mesmo/.test(toasts[0]) && /"x2"/.test(toasts[0]) && !app.undoStack.length, toasts[0]);
  startA();
  open(withScenarios({ id: 'x3', name: 'c', parent: 'x3', overrides: {} })).finish();
  ok('SC a scenario that is its own parent: refused', app.model.title === 'A' && /O cenário "x3" vem, por meio dos seus pais, dele mesmo/.test(toasts[0]), toasts[0]);
  startA();
  open(withScenarios({ id: 'x4', name: 'd', parent: 'gone', overrides: {} })).finish();
  ok('SC a scenario whose parent is not in the file: refused, naming both', app.model.title === 'A' && /O cenário "x4" vem do cenário "gone", que não está no arquivo/.test(toasts[0]), toasts[0]);
  startA();
  open(withScenarios({ id: 'x5', name: 'e', parent: 'base' })).finish();
  ok('SC a scenario saved without its overrides opens, with none', isB() && M.deepEqual(app.model.scenarios.list.find((s) => s.id === 'x5').overrides, {}), toasts[0]);

  // item 3: a dialog of A confirmed after B was dropped over it
  const primary = () => byId['#modal-actions'].children.find((b) => b.className.includes('primary'));
  const dialogCase = (name, show) => {
    startA();
    show();
    const btn = primary();
    open(B).finish();
    const closed = byId['#modal'].hidden;
    btn.fire('click');
    return closed;
  };
  let closed = dialogCase('new', () => UI.dialogs.confirmBox('Novo', '', 'OK', () => app.replaceModel(M.newModel())));
  ok('F3 File → New model, B dropped: the box of A is closed, and its OK clicked late does not empty B', closed && isB() && app.model.pipes.length === 1 && savedB());
  const s1 = () => app.model.scenarios.list.find((s) => s.id === 's1');
  closed = dialogCase('delete', () => {
    const s = app.model.scenarios.list.find((x) => x.id === 's1');
    UI.dialogs.confirmBox('Excluir', '', 'Excluir', () => { app.pushUndo(); M.deleteScenario(app.model, s.id); app.changed(); });
  });
  ok('F3 delete the child of A, B dropped: the child of B stays', closed && isB() && s1() && s1().name === 'child of B');
  closed = dialogCase('convert', () => UI.dialogs.modal({ title: 'Converter', body: '', actions: [{ label: 'Cancelar' }, { label: 'Aplicar', primary: true, onClick: () => app.setVal('p:1', 'length', { value: 800000, unit: 'mm' }) }] }));
  ok('F3 a conversion of the length of A to mm, B dropped: B keeps 1600 m (was 800000 mm, 72.15674 L/s)', closed && isB() && app.model.pipes[0].length.unit === 'm' && savedB());
  // control: a file refused leaves the box of A open, and A works
  startA();
  UI.dialogs.confirmBox('Excluir', '', 'Excluir', () => { app.pushUndo(); M.deleteScenario(app.model, 's1'); app.changed(); });
  open('{ "pipes": [] }', 'broken.json').finish();
  ok('F3 control: a refused file says why and leaves A open with its box', app.model.title === 'A' && !byId['#modal'].hidden && toasts.some((s) => /broken|abrir|modelo/i.test(s)), toasts.join(' | '));
  primary().fire('click');
  ok('F3 control: the box of A still does its work on A', app.model.title === 'A' && !s1() && byId['#modal'].hidden);

  // item 9: A and B requested, their readings ending in either order; the latest request wins
  startA();
  const rA = open(study('A2', 800, 'child'), 'A2.json'), rB = open(B);
  rB.finish(); rA.finish();
  ok('F9 B read first, A2 last: B stays open, calculated and saved', isB() && savedB() && app.undoStack.length === 1);
  startA();
  const rA2 = open(study('A2', 800, 'child'), 'A2.json'), rB2 = open(B);
  rA2.finish(); rB2.finish();
  ok('F9 A2 read first, B last: B open and saved, A2 never applied', isB() && savedB() && app.undoStack.length === 1 && JSON.parse(app.undoStack[0].json).title === 'A');
  // an importer of another format follows the same rule
  PX.importers = { fake: { read: (text) => ({ model: JSON.parse(text), notes: [], counts: {} }) } };
  UI.importReport = { show() {}, pickScenario() {} };
  startA();
  const rI = open(study('imported', 800, 'child'), 'old.fake'), rB3 = open(B);
  rB3.finish(); rI.finish();
  ok('F9 an import requested before B and read after it is dropped', isB() && savedB());
  // a model opened by the menu after a request: the reading of the request is dropped too
  startA();
  const rL = open(B);
  app.replaceModel(M.newModel());
  rL.finish();
  ok('F9 File → New model while B is read: the new model stays', app.model.pipes.length === 0);

  // review of the changes before the push: what an opening sets in a file reaches the message of File → Open
  startA();
  {
    const m = JSON.parse(B);
    m.scenarios.list[1].overrides['p:1|material.sch'] = '40';
    open(JSON.stringify(m), 'old.json').finish();
    const d1 = M.getObj(M.effective(app.model, 's1'), 'p:1').geometry.d.value;
    ok('G1 a file of before opened by File → Open: one message with its name and the pipe set (was "Aberto: old.json" over the note)',
      toasts.length === 1 && toasts[0].startsWith('Aberto: old.json · Seção ajustada') && toasts[0].includes('P1 (child of B)')
      && d1 === M.catalogueBore({ kind: 'steel', nps: '8', sch: '40' }), toasts.join(' | '));
  }
  // a file whose paths go through the prototype of an object writes nothing there; a dormant section of the base, or a
  // field of one that is not of the section, goes when it opens
  startA();
  {
    const m = JSON.parse(B);
    m.scenarios.list[1].overrides['p:1|__proto__.polluted'] = 'override';
    m.scenarios.list[1].parked = { 'p:1': { 'geometry.d': q(150, 'mm'), 'geometry.__proto__.polluted2': 'dormant', length: q(5, 'm') } };
    m.scenarios.list[0].parked = { 'p:1': { 'geometry.d': q(120, 'mm') } };
    app.loadModel(m, { fit: false });
    const kept = app.model.scenarios.list[1].parked;
    ok('G2 on opening: the base keeps no dormant section, and the child keeps only the fields of its section',
      !app.model.scenarios.list[0].parked && Object.keys(kept['p:1']).sort().join(',') === 'geometry.__proto__.polluted2,geometry.d', JSON.stringify(kept));
    app.model.scenarios.current = 'base';
    app.setVal('p:1', 'material.kind', 'user');
    M.effective(app.model, 's1');
    const clean = vm.runInContext('Object.prototype.polluted === undefined && Object.prototype.polluted2 === undefined', cx);
    const dBase = M.getObj(M.effective(app.model, 'base'), 'p:1').geometry.d.value, dKid = M.getObj(M.effective(app.model, 's1'), 'p:1').geometry.d.value;
    ok('G2 the base user-defined: the child has its 150 mm back, the base its 193.68 mm, and no object gains a field (was Object.prototype.polluted)',
      clean && dKid === 150 && dBase === 193.68, `${clean} ${dKid} ${dBase}`);
  }
  // a file of 200 pipes and three scenarios: one effective model per scenario that holds a pipe of its own, and one per
  // pipe set (was one per pipe and scenario, about 200 ms per scenario)
  {
    const m = M.newModel();
    const mat = { kind: 'steel', nps: '8', sch: '80' };
    m.junctions = [M.newJunction('reservoir', 1, 0, 0), M.newJunction('reservoir', 2, 100, 0)];
    for (let i = 1; i <= 200; i++) {
      const p = Object.assign(M.newPipe(i, 1, 2), { material: Object.assign({}, mat) });
      p.geometry = Object.assign(p.geometry, { kind: 'circular', d: q(M.catalogueBore(mat), 'mm') });
      m.pipes.push(p);
    }
    m.nextId = { j: 3, p: 201 };
    const s1 = M.addScenario(m, 'base', 'one'), s2 = M.addScenario(m, s1.id, 'two'), s3 = M.addScenario(m, s2.id, 'three');
    s2.overrides['p:7|material.sch'] = '40';
    s3.overrides['p:9|geometry.d'] = q(150, 'mm');
    let calls = 0;
    const eff0 = M.effective;
    M.effective = (...a) => { calls++; return eff0(...a); };
    const set = M.fitCataloguePipesOnLoad(m);
    M.effective = eff0;
    ok('G3 200 pipes, three scenarios: P7 and P9 set with 4 effective models (was 602)', set.join(', ') === 'P7 (two), P9 (three)' && calls <= 4 && !!s3.parked, `${set.join(', ')}; ${calls}`);
  }
  delete Node.prototype.matches; delete Node.prototype.focus; delete Node.prototype.blur;
}

// ------------------------------------------------------------ review of c3b3ec4
console.log('\nA pipe drawn from a pipe with a reduction of its inner diameter (review of c3b3ec4, item A)');
{
  const c2 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P2 = c2.PumpIt, UI = P2.ui, M = P2.model, q = M.q;
  UI.dialogs = { toast() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {}, ensureVisible() {}, elevationM: () => 0 };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c2, { filename: f });
  run('src/ui/app/state.js');
  const app = P2.app;
  run('src/ui/app/editing.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, savePrefs() {}, recalc() {} });
  const m = M.newModel();
  const r1 = Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(30, 'm') });
  const r2 = Object.assign(M.newJunction('reservoir', 2, 100, 0), { liquidElev: q(10, 'm') });
  const p1 = M.newPipe(1, 1, 2);
  p1.length = q(800, 'm'); p1.material = { kind: 'user' }; p1.geometry.kind = 'circular'; p1.geometry.d = q(100, 'mm'); p1.friction.eps = q(0.046, 'mm');
  m.junctions.push(r1, r2); m.pipes.push(p1); m.nextId = { p: 2, j: 3 };
  app.model = m; app.undoStack = []; app.redoStack = [];
  const drawn = () => { const k = app.addPipe(1, 2); return app.model.pipes.find((p) => p.id === k); };
  const flow = (id) => P2.solver.run(M.effective(app.model, app.model.scenarios.current)).pipes[id].Q * 1000;
  app.setVal('p:1', 'idReduction', 30);
  app.sel = { kind: 'pipe', id: 1 }; app.selSet = new Set(['p:1']);
  const id = app.addPipe(1, 2);
  const p2 = app.model.pipes.find((p) => p.id === id);
  const f1 = flow(1), f2 = flow(id);
  ok('A1 the pipe drawn from P1 at 30 % gets 30 %, 70 mm inside, the same flow (4.89097 L/s; was 12.60428)',
    p2.idReduction === 30 && Math.abs(f1 - f2) <= 1e-3 && Math.abs(f2 - 4.89097) <= 1e-3, `${f1.toFixed(5)} / ${f2.toFixed(5)}`);
  app.sel = null; app.selSet = new Set();
  app.model.pipes.length = 0;
  const p3 = drawn();
  ok('A1 without a reference pipe, 0 %', p3.idReduction === 0 && p3.nParallel === 1);
  // the value seen in the current scenario: a child that sets 30 % on a pipe of 0 %
  app.model.pipes.length = 0;
  const p4 = drawn();
  const s1 = M.addScenario(app.model, 'base', 'reduced');
  s1.overrides[`p:${p4.id}|idReduction`] = 30;
  app.model.scenarios.current = s1.id;
  app.sel = { kind: 'pipe', id: p4.id }; app.selSet = new Set([`p:${p4.id}`]);
  const p5 = drawn();
  ok('A1 the reference is read in the current scenario (30 % of the child scenario)', p5.idReduction === 30, String(p5.idReduction));
}

console.log('\nA chart breaks its line where a sample has no value, and its axes reach negative values (review of c3b3ec4, item B, TODO a)');
{
  const c2 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js', 'src/ui/charts/line-chart.js']);
  const P2 = c2.PumpIt, UI = P2.ui, M = P2.model, q = M.q, LC = UI.lineChart;
  // a valve whose Cv table closes it from 1 s to 3 s: P2 has no pressure at 1 and 2 s
  const valveRun = (closes) => {
    const m = M.newModel();
    const j1 = Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(10, 'm') });
    const j2 = Object.assign(M.newJunction('valve', 2, 100, 0), { lossModel: 'Cv', Cv: 100 });
    const j3 = Object.assign(M.newJunction('flow', 3, 200, 0), { Q: q(0, 'm³/h') });
    m.junctions.push(j1, j2, j3);
    m.pipes.push(M.newPipe(1, 1, 2), M.newPipe(2, 2, 3));
    m.nextId = { p: 3, j: 4 };
    m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: q(0, 's'), stop: q(4, 's'), step: q(1, 's') });
    j2.time = { use: true, what: 'Cv', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1, 3], v: [100, closes ? 0 : 100, 100], tUnit: 's', vUnit: '' }], repeat: false, interp: 'step' };
    const run = P2.time.run(M.effective(m, 'base'));
    const xs = Array.from(run.times);
    return LC.lineChart({ title: 't', xLabel: 'x', yLabel: 'y', series: [{ name: 'P2', pts: xs.map((x, i) => [x, run.series.pipes[2].Pout[i] / 1000]), color: 'red', width: 2 }] });
  };
  const paths = (svg) => [...svg.matchAll(/<path d="([^"]+)"/g)].map((x) => x[1]);
  const dots = (svg) => [...svg.matchAll(/<circle class="lone" cx="([^"]+)"/g)].map((x) => Number(x[1]));
  const shut = valveRun(true), open = valveRun(false);
  // the x axis from 0 to 4 s: 0 s at 70, 3 s at 659.5 and 4 s at 856
  ok('B1 closed from 1 s to 3 s: one dot at 0 s and one segment from 3 s to 4 s, nothing between (was one line from 0 s)',
    paths(shut).length === 1 && paths(shut)[0] === 'M659.5 187.5L856.0 187.5' && dots(shut).length === 1 && Math.abs(dots(shut)[0] - 70) < 0.1, paths(shut).join(' | ') + ' · ' + dots(shut));
  ok('B1 the valve always open: one line through the five samples, no dot', paths(open).length === 1 && (paths(open)[0].match(/[ML]/g) || []).length === 5 && /^M70\.0/.test(paths(open)[0]) && dots(open).length === 0, paths(open).join(' | '));
  const two = LC.lineChart({ series: [{ name: 's', pts: [[0, 1], [1, 2], [2, NaN], [3, 1], [4, 2]], color: 'red' }] });
  ok('B1 two runs are two pieces of one path', paths(two).length === 1 && (paths(two)[0].match(/M/g) || []).length === 2 && dots(two).length === 0);
  const marked = LC.lineChart({ series: [{ name: 's', pts: [[0, 1], [1, NaN], [2, 2]], color: 'red', marker: true }] });
  ok('B1 a series with markers keeps its markers and draws no line between them', paths(marked).length === 0 && (marked.match(/<circle cx="(?!15")[^"]+" cy="[^"]+" r="3\.2"/g) || []).length === 2);
  ok('B1 the step of an axis of no range is 1 (was NaN for a negative range)', LC.niceStep(-24.4) === 1 && LC.niceStep(0) === 1 && LC.niceStep(NaN) === 1 && LC.niceStep(30) === 5);
  // the surge charts thin long series: a stretch without values keeps a gap
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c2, { filename: f });
  UI.charts = UI.charts || { register() {} };
  run('src/ui/surge/charts.js');
  const xs = Array.from({ length: 10000 }, (_, i) => i), ys = xs.map((x) => (x >= 4000 && x < 6000 ? NaN : Math.sin(x / 100)));
  const th = UI.surgeCharts.thin(xs, ys);
  const holes = th.filter((p) => !Number.isFinite(p[1]));
  ok('B2 a long surge series keeps the gap of its samples without a value', holes.length > 0 && holes[0][0] === 4000 && th.length <= 4000 + 2 &&
    th.every((p, i) => i === 0 || p[0] > th[i - 1][0]), `${th.length} points, ${holes.length} gaps`);

  // the pump chart of a pump in fixed flow lifting from a reservoir above the discharge one: the heads are negative
  UI.dialogs = { toast() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {}, ensureVisible() {} };
  run('src/ui/app/state.js');
  const app = P2.app;
  let m = null, res = null;
  Object.assign(app, {
    version: 1, prefs: {}, outUnit: (k, cat) => (cat === 'volFlow' ? 'm³/h' : 'm'), validation: () => M.validate(M.effective(m, 'base')),
    timeRun: () => null, currentResults: () => res, scenario: () => ({ id: 'base', name: 'Base' }), eff: () => M.effective(m, 'base'),
  });
  run('src/ui/charts/pump-chart.js');
  const chartAt = (level) => {
    m = P2.examples.get('pump').build();
    const pump = m.junctions.find((j) => j.id === 2);
    pump.mode = 'fixedFlow'; pump.fixedFlow = q(10, 'm³/h');
    m.junctions.find((j) => j.id === 1).liquidElev = q(level, 'm');
    app.version++;
    res = P2.solver.run(M.effective(m, 'base'));
    const box = new Node('div');
    UI.pumpChart.render(box, new Node('div'), new Node('p'));
    return { html: box.html || '', dH: res.pumps[2].dH };
  };
  const low = chartAt(3), high = chartAt(50);
  const point = (h) => { const x = /<circle cx="([^"]+)" cy="([^"]+)" r="6"/.exec(h); return x ? [Number(x[1]), Number(x[2])] : null; };
  const ticks = (h) => [...h.matchAll(/text-anchor="end">([^<]+)</g)].map((x) => x[1]);
  const finite = (h) => !/NaN/.test(h);
  ok('TODO a level 3 m: +22.15973 m, drawn from 0 up as before', Math.abs(low.dH - 22.15973) < 1e-4 && finite(low.html) && !!point(low.html) && ticks(low.html)[0] === '0', ticks(low.html).join(' '));
  const hp = point(high.html), yAxis = ticks(high.html);
  // y of −24.84027 m on an axis from −30 to 0 (y from 332 down to 18)
  const yOf = (v) => 18 + (1 - (v + 30) / 30) * (400 - 18 - 52);
  ok('TODO a level 50 m: the point drawn at −24.84027 m on an axis from −30 to 0 (was NaN everywhere)',
    Math.abs(high.dH + 24.84027) < 1e-4 && finite(high.html) && !!hp && Math.abs(hp[1] - yOf(-24.84027)) < 0.1 && yAxis[0] === '−30' && yAxis[yAxis.length - 1] === '0', yAxis.join(' ') + ' · ' + hp);
}

console.log('\nA paste brings the named events of the copied junctions (review of c3b3ec4, item 2)');
{
  const c2 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P2 = c2.PumpIt, UI = P2.ui, M = P2.model, q = M.q;
  const toasts = [];
  UI.dialogs = { toast: (s) => toasts.push(s) };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {}, ensureVisible() {}, elevationM: () => 0 };
  c2.navigator = { clipboard: { writeText: (s) => { c2.lastClip = s; return { catch() {} }; } } };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c2, { filename: f });
  run('src/ui/app/state.js');
  const app = P2.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/clipboard.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, savePrefs() {}, recalc() {}, hitOf: (k) => ({ key: k }) });
  P2.i18n.setLanguage('en');
  // a reservoir and a demand of 1 L/s whose table (3 L/s) starts with the event "Start", at 2 s in A and 20 s in B
  const project = (eventAt, table, events) => {
    const m = M.newModel();
    const j1 = Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(20, 'm') });
    const j2 = Object.assign(M.newJunction('flow', 2, 100, 0), { Q: q(1, 'L/s') });
    m.junctions.push(j1, j2); m.pipes.push(M.newPipe(1, 1, 2)); m.nextId = { p: 2, j: 3 };
    m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: q(0, 's'), stop: q(5, 's'), step: q(1, 's') });
    m.events = events || [{ name: 'Start', cond: { q: 'time', op: '>=', value: q(eventAt, 's') } }];
    if (table) j2.time = { use: true, what: 'Q', basis: 'absolute', start: 'combined', combined: table, when: [], tables: [{ t: [0, 5], v: [3, 3], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' };
    return m;
  };
  const series = (m, pid) => { const r = P2.time.run(M.effective(m, 'base')); return r.ok ? Array.from(r.series.pipes[pid].Q, (x) => +(x * 1000).toFixed(4)).join(',') : 'failed'; };
  const copyFrom = (m, keys) => { app.model = m; app.undoStack = []; app.selSet = new Set(keys); app.copySelection(); };
  const pasteInto = (m) => { app.model = m; app.undoStack = []; toasts.length = 0; app.paste(); return app.model.pipes[app.model.pipes.length - 1]; };
  const valid = (m) => M.validate(M.effective(m, 'base')).ok;

  const A = project(2, 'Start');
  const sA = series(A, 1);
  copyFrom(A, ['j:1', 'j:2', 'p:1']);
  ok('P2-1 the system clipboard carries the events too', JSON.parse(c2.lastClip).events.length === 1);
  const B = project(20, null);
  const pB = pasteInto(B);
  const jB = B.junctions[B.junctions.length - 1];
  ok('P2-1 pasted into B (its "Start" at 20 s): the copy gives the series of A, 1,1,1,3,3,3 L/s (was 1 L/s throughout)',
    sA === '1,1,1,3,3,3' && series(B, pB.id) === sA && valid(B), series(B, pB.id));
  ok('P2-1 B keeps its "Start" at 20 s, and the copy starts with "Start (2)"',
    B.events.length === 2 && B.events[0].cond.value.value === 20 && jB.time.combined === 'Start (2)' && B.events[1].name === 'Start (2)');
  ok('P2-1 the paste says so', toasts[0].includes('"Start" → "Start (2)"'), toasts[0]);
  const pB2 = pasteInto(B);
  ok('P2-1 a second paste into B uses "Start (2)" again', B.events.length === 2 && B.junctions[B.junctions.length - 1].time.combined === 'Start (2)' && series(B, pB2.id) === sA);
  const C = project(2, null);
  const pC = pasteInto(C);
  ok('P2-1 a target with the same "Start": no new event, no note', C.events.length === 1 && series(C, pC.id) === sA && !toasts[0].includes('"'), toasts[0]);
  const D = project(2, null, []);
  const pD = pasteInto(D);
  ok('P2-1 a target without the event gets it, and the copy is complete (was an incomplete junction)',
    D.events.length === 1 && D.events[0].name === 'Start' && valid(D) && series(D, pD.id) === sA && toasts[0].includes('Named events added with the copy: "Start"'), toasts[0]);

  // a combined event that leads to another, on the pipe copied with it
  const evs = [
    { name: 'Late', cond: { q: 'time', op: '>=', value: q(2, 's') } },
    { name: 'Flowing', cond: { q: 'flowVol', obj: 'p:1', op: '>', value: q(0.5, 'L/s') } },
    { name: 'Both', op: 'and', of: ['Late', 'Flowing'] },
    { name: 'Unused', cond: { q: 'time', op: '>=', value: q(9, 's') } },
  ];
  const E = project(0, 'Both', evs);
  copyFrom(E, ['j:1', 'j:2', 'p:1']);
  ok('P2-2 the copy holds the combined event and the events it leads to, not the others', app.clipboard.events.map((e) => e.name).join(',') === 'Late,Flowing,Both');
  const F = project(0, null, [{ name: 'Late', cond: { q: 'time', op: '>=', value: q(4, 's') } }]);
  const pF = pasteInto(F);
  const both = F.events.find((e) => e.name === 'Both');
  ok('P2-2 in a model whose "Late" is at 4 s: "Late (2)" added, "Both" leads to it, "Flowing" watches the pasted pipe',
    !!both && both.of.join(',') === 'Late (2),Flowing' && F.events.find((e) => e.name === 'Flowing').cond.obj === 'p:' + pF.id && valid(F) && series(F, pF.id) === sA,
    F.events.map((e) => e.name + (e.of ? '=' + e.of.join('+') : '')).join(' · '));
  // in the same model the watched pipe is copied too: the copy watches its own pipe, under "(2)" names
  const pE = pasteInto(E);
  const both2 = E.events.find((e) => e.name === 'Both (2)'), fl2 = E.events.find((e) => e.name === 'Flowing (2)');
  ok('P2-2 pasted in the same model: "Late" is used as it is, "Flowing (2)" watches the pasted pipe, "Both (2)" joins them',
    !E.events.some((e) => e.name === 'Late (2)') && !!fl2 && fl2.cond.obj === 'p:' + pE.id && !!both2 && both2.of.join(',') === 'Late,Flowing (2)' &&
    E.junctions[E.junctions.length - 1].time.combined === 'Both (2)' && E.junctions[1].time.combined === 'Both' && valid(E));
  app.undo();
  ok('P2-2 undo takes the events of the paste away too', app.model.events.length === 4 && app.model.events.map((e) => e.name).join(',') === 'Late,Flowing,Both,Unused');
}

// ------------------------------------------------------------ review of f309c58
// The edits of the inspector that the panel of before could undo (a number typed and confirmed by the click on another
// control), the data of a junction written field by field across scenarios, the conversion of a value that keeps the
// physics of the scenarios below, a named event removed, the decimals of the tables of results and the path of a profile.
console.log('\nReview of f309c58: the inspector, the scenarios and the results');
{
  const cx = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P = cx.PumpIt, UI = P.ui, M = P.model, U = P.units;
  const confirms = [];
  UI.dialogs = { toast() {}, modal() {}, confirmBox: (title, text, okLabel, onOk) => confirms.push(onOk) };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  const sections = [];
  UI.inspector = { addSection: (kind, fn) => sections.push(fn) };
  UI.forms = { section: () => new Node('div'), hint: () => new Node('div'), unitOptions: () => '', badNumber: () => false };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), cx, { filename: f });
  run('src/ui/app/state.js');
  const app = P.app;
  run('src/ui/app/editing.js');
  run('src/ui/inspector/value-convert.js');
  run('src/ui/time/data-section.js');
  run('src/ui/time/events-section.js');
  run('src/ui/time/tank-section.js');
  run('src/ui/results/catalog.js');
  run('src/ui/common/pipe-labels.js');
  run('src/ui/results/columns.js');
  run('src/ui/results/export.js');
  UI.lineChart = { lineChart() {}, valuesTable() {} };
  cx.document = Object.assign({}, documentStub, { addEventListener() {} });
  run('src/ui/charts/profile-chart.js');
  run('src/ui/time/run.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, timeOn: () => true, okResults: () => null });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  P.i18n.setLanguage('pt-BR');
  const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const find = (n, pred) => { if (pred(n)) return n; for (const c of n.children || []) { const r = find(c, pred); if (r) return r; } return null; };
  const byId = (n, id) => find(n, (x) => x.id === id);
  const timeOn = (m) => { m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: M.q(0, 'min'), stop: M.q(20, 'min'), step: M.q(10, 'min') }); return m; };
  const grav = () => { const m = timeOn(P.examples.get('gravity').build()); m.scenarios.list.push({ id: 's1', name: 'filho', parent: 'base', overrides: {}, notes: '' }); return m; };
  const fresh = (sid = 'base') => { app.model = grav(); app.model.scenarios.current = sid; app.undoStack = []; app.redoStack = []; };
  const J1 = (sid = app.model.scenarios.current) => M.getObj(M.effective(app.model, sid), 'j:1');
  const Q1 = (sid) => { const eff = M.effective(app.model, sid); const v = M.validate(eff); if (!v.ok) return NaN; const r = P.time.run(eff); return [...r.series.pipes[1].Q].map((x) => +(x * 3600).toFixed(4)); };
  const timeSection = sections[0]; // data-section registers first

  // item 7: a level typed and confirmed by the click on Add time data is the value of the new table
  fresh();
  const host = new Node('div');
  timeSection(host, 1);
  const add = find(host, (x) => x.tagName === 'BUTTON');
  app.setVal('j:1', 'liquidElev', M.q(65, 'm')); // the change of the field, which the click makes first
  add.fire('click');
  ok('f309c58 item 7: the table starts at the level confirmed by the click, 65 m', JSON.stringify(J1().time.tables[0].v) === '[65,65]', JSON.stringify(J1().time.tables[0].v));
  ok('… and keeps 92.1736 m³/h at 0, 10 and 20 min', Q1('base').join() === '92.1736,92.1736,92.1736', Q1('base').join());

  // item 3: a point edited in the child is an override of the tables only; the use of the parent still reaches it
  fresh('s1');
  app.model.scenarios.current = 'base';
  app.setVal('j:1', 'time', UI.timeData.newData(J1(), P.junctionTypes.get('reservoir').time.quantities(J1(), {})[0]));
  app.model.scenarios.current = 's1';
  UI.timeData.writeData('j:1', 'time', (n) => { n.tables[0].v = [50, 40]; });
  const own = () => Object.keys(app.model.scenarios.list.find((s) => s.id === 's1').overrides).sort().join(',');
  ok('f309c58 item 3: a point edited in the child overrides only its tables', own() === 'j:1|time.tables', own());
  app.model.scenarios.current = 'base';
  app.setVal('j:1', 'time.use', false);
  ok('… so the data put aside in the parent are aside in the child too', J1('s1').time.use === false && Q1('s1').join() === '74.6625,74.6625,74.6625', Q1('s1').join());

  // item 17: the data removed in the parent take the fragments of the child with them; a fragment saved is no data
  fresh('base');
  app.setVal('j:1', 'time', UI.timeData.newData(J1(), P.junctionTypes.get('reservoir').time.quantities(J1(), {})[0]));
  app.model.scenarios.current = 's1';
  app.setVal('j:1', 'time.interp', 'step');
  app.model.scenarios.current = 'base';
  app.setVal('j:1', 'time', null);
  ok('f309c58 item 17: removed in the parent, the child keeps no fragment', J1('s1').time === null && own() === '', own());
  app.undo();
  ok('… one undo brings back the data and the interpolation of the child', J1('s1').time.interp === 'step' && J1('base').time.interp === 'linear');
  const broken = grav();
  broken.scenarios.list[1].overrides['j:1|time.interp'] = 'step';
  ok('… a file with a fragment over no data: none, and the checklist passes', M.getObj(M.effective(broken, 's1'), 'j:1').time === null && M.validate(M.effective(broken, 's1')).ok);
  // the whole data of a child written in a file before: split on load, the fields the parent has follow it
  const old = grav();
  old.junctions[0].time = UI.timeData.newData(M.getObj(old, 'j:1'), P.junctionTypes.get('reservoir').time.quantities(M.getObj(old, 'j:1'), {})[0]);
  old.scenarios.list[1].overrides['j:1|time'] = Object.assign(M.clone(old.junctions[0].time), { interp: 'step' });
  M.splitBlocksOnLoad(old);
  ok('… the whole data of a child of an older file are split on load', JSON.stringify(Object.keys(old.scenarios.list[1].overrides)) === '["j:1|time.interp"]', JSON.stringify(Object.keys(old.scenarios.list[1].overrides)));

  // item 16: the unit of a condition takes the number typed; so does another control of the block
  fresh();
  app.setVal('j:1', 'time', Object.assign(UI.timeData.newData(J1(), P.junctionTypes.get('reservoir').time.quantities(J1(), {})[0]), { start: 'single', when: [{ q: 'time', op: '>=', value: M.q(1, 'h') }] }));
  const live = () => J1().time.when[0];
  const block = UI.timeData.conditionBlock('tc', '', live(), (c) => UI.timeData.writeData('j:1', 'time', (n) => { n.when[0] = c; }), live);
  const inp = byId(block, 'tc-v'), us = byId(block, 'tc-u'), op = byId(block, 'tc-op');
  inp.value = '30'; inp.fire('change');
  us.value = 'min'; us.fire('change');
  ok('f309c58 item 16: 30 typed and min chosen: 30 min', JSON.stringify(live().value) === '{"value":30,"unit":"min"}', JSON.stringify(live().value));
  inp.value = '45'; inp.fire('change');
  op.value = '>'; op.fire('change');
  ok('… 45 typed and another operator chosen: both stay', live().op === '>' && live().value.value === 45, JSON.stringify(live()));

  // item 9: another quantity keeps the start and its condition; tables typed by the user only after a confirmation
  const qs = P.junctionTypes.get('reservoir').time.quantities(J1(), {});
  const other = qs.find((x) => x.what !== J1().time.what);
  UI.timeData.writeData('j:1', 'time', (n) => { n.tables[0].v = [50, 60]; });
  confirms.length = 0;
  const steady1 = () => 1, unitM = () => 'm';
  UI.timeData.changeQuantity('j:1', 'time', qs, other.what, steady1, (n, lo, nq) => { n.what = nq.what; n.tables = UI.timeData.freshTables(lo, nq, n, steady1, unitM); });
  ok('f309c58 item 9: tables typed by the user: nothing changes before the confirmation', confirms.length === 1 && J1().time.what !== other.what && J1().time.tables[0].v.join() === '50,60');
  app.version = 0;
  confirms[0]();
  const after = J1().time;
  ok('… confirmed: the quantity changes, the start and its condition stay', after.what === other.what && after.start === 'single' && after.when[0].value.value === 45 && after.when[0].op === '>' && after.tables[0].t.join() === '0,1' && after.tables[0].v.join() === '1,1', JSON.stringify(after));

  // item 19: the table of a level of 164.01 ft keeps its digits, and is 100 % of the steady state when relative
  fresh();
  app.setVal('j:1', 'liquidElev', M.q(164.01, 'ft'));
  const lvl = P.junctionTypes.get('reservoir').time.quantities(J1(), {})[0];
  const nd = UI.timeData.newData(J1(), lvl);
  ok('f309c58 item 19: the new table holds 49.990248 m', nd.tables[0].v[0] === 49.990248, String(nd.tables[0].v[0]));
  const relT = UI.timeData.rebase(J1(), lvl, nd.tables, 'relative');
  ok('… relative: exactly 100 %', relT[0].v.join() === '100,100', relT[0].v.join());
  const absT = UI.timeData.rebase(J1(), lvl, relT, 'absolute');
  ok('… and back: 49.990248 m', absT[0].v.join() === '49.990248,49.990248', absT[0].v.join());
  app.setVal('j:1', 'time', Object.assign(nd, { basis: 'relative', tables: relT }));
  ok('… which the checklist takes', M.validate(app.eff()).ok);

  // item 14: a pressure of the base converted to kPa(a) keeps the pressure of a child with another ambient pressure
  fresh('s1');
  app.setVal('sys', 'patm', M.q(60, 'kPa(a)'));
  app.model.scenarios.current = 'base';
  app.setVal('j:1', 'surfP', M.q(0, 'kgf/cm²(g)'));
  const pBefore = U.toSI(J1('s1').surfP.value, J1('s1').surfP.unit, 'pressure', { patm: 60e3 });
  UI.valueConvert.convertKeeping('j:1', 'surfP', 'pressure', { value: 101.325, unit: 'kPa(a)' });
  const sp = J1('s1').surfP;
  ok('f309c58 item 14: the base takes 101.325 kPa(a), the child keeps 0 kgf/cm²(g) at its 60 kPa', J1('base').surfP.unit === 'kPa(a)' && sp.unit === 'kgf/cm²(g)' && sp.value === 0 && near(U.toSI(sp.value, sp.unit, 'pressure', { patm: 60e3 }), pBefore), JSON.stringify(sp));
  app.undo();
  ok('… one undo step', J1('base').surfP.unit === 'kgf/cm²(g)' && !app.model.scenarios.list[1].overrides['j:1|surfP']);
  UI.valueConvert.convertKeeping('j:1', 'liquidElev', 'length', { value: 50000, unit: 'mm' });
  ok('… a conversion that needs no ambient pressure reaches the child', J1('s1').liquidElev.unit === 'mm');

  // item 4: the density of a conversion of a gas is that of the steady state, not that of the time of the cursor
  app.model = P.examples.get('air').build();
  app.steadyResults = () => ({ ok: true, junctions: { 2: { rho: 8.796974 } } });
  app.currentResults = () => ({ ok: true, junctions: { 2: { rho: 6.010742 } } });
  ok('f309c58 item 4: the density of the steady state', UI.valueConvert.context('j:2', 'Q').ctx.rho === 8.796974);

  // item 10: an event removed takes its references with it, and a new one does not take its name back
  fresh();
  app.model.events = [{ name: 'Evento 1', cond: { q: 'time', op: '>=', value: M.q(5, 'min') } }];
  app.setVal('j:1', 'time', Object.assign(UI.timeData.newData(J1(), lvl), { start: 'combined', combined: 'Evento 1' }));
  app.model.scenarios.current = 's1';
  app.setVal('j:1', 'time.combined', 'Evento 1');
  app.model.scenarios.current = 'base';
  const evs = UI.timeEvents.section();
  const rm = find(evs, (x) => x.tagName === 'BUTTON' && x.html === P.i18n.t('time.system.events.remove'));
  rm.fire('click');
  ok('f309c58 item 10: removed, no junction waits for it any more', app.model.events.length === 0 && J1('base').time.combined === '' && J1('s1').time.combined === '');
  ok('… and the checklist asks for an event', !M.validate(app.eff()).ok);
  app.undo();
  ok('… undo: the event and its links', app.model.events.length === 1 && J1('s1').time.combined === 'Evento 1');
  app.model.events = [];
  const evs2 = UI.timeEvents.section();
  find(evs2, (x) => x.tagName === 'BUTTON' && x.html === P.i18n.t('time.system.events.add')).fire('click');
  ok('… a new event takes a name no junction waits for', app.model.events.length === 1 && app.model.events[0].name !== 'Evento 1', app.model.events[0].name);

  // items 11 and 13: the first table of a tank, and of the heat of a vessel, from the geometry as it is
  const tk = { height: M.q(5, 'm'), area: M.q(100, 'm²') };
  ok('f309c58 item 13: the table of a tank of 100 m² by 5 m: 500 m³', JSON.stringify(UI.tankSection.tableFrom(tk).V) === '[0,500]');
  ok('… the table a new tank starts with is not one of the user', !UI.tankSection.ownTable(P.time.tanks.newTank(J1()).table) && UI.tankSection.ownTable({ h: [0, 5], V: [0, 40], hUnit: 'm', vUnit: 'm³' }));

  // item 2: the decimals of a fixed column follow its smallest value
  const C = UI.resultColumns;
  const col = { k: 'Q', x: '0.00', c: 'volFlow', u: 'm³/s' };
  const rowsQ = [{ Q: 15.22 / 3600 }, { Q: 0 }];
  const qcol = Object.assign({}, col);
  const realNumber = C.number;
  C.number = (c, r) => r.Q;
  ok('f309c58 item 2: 15.22 m³/h in m³/s shows 0.0042, not 0.00', C.decimalsOf(qcol, rowsQ, {}) === 4 && C.cellValue(qcol, rowsQ[0], {}, 'pipes', 4) === '0,0042');
  ok('… a column of values of 1 or more keeps its two decimals', C.decimalsOf(qcol, [{ Q: 15.22 }, { Q: 0.5 }], {}) === 2);
  C.number = realNumber;

  // item 18: the path of a profile through pipes in service
  const eff = { pipes: [{ id: 1, up: 1, down: 2 }, { id: 2, up: 2, down: 3 }, { id: 3, up: 1, down: 3, closed: true }] };
  const via = (pp) => (pp ? pp.map((x) => 'P' + x.pipe.id).join(' → ') : 'none');
  ok('f309c58 item 18: J1 to J3 through P1 and P2, not the closed P3', via(UI.profileChart.findPath(eff, 1, 3, (p) => !p.closed)) === 'P1 → P2' && via(UI.profileChart.findPath(eff, 1, 3)) === 'P3');

  // TODO b: the times of a run of 0.2 s tell fractions of a second apart
  const TF = UI.timeFormat;
  const d = TF.clockDigits({ times: [0, 0.05, 0.1, 0.15, 0.2], events: [] });
  ok('f309c58 TODO: steps of 0.05 s give 00:00:00,20 and 00:00:00,00', d === 2 && TF.clock(0.2, d) === '00:00:00,20' && TF.clock(0, d) === '00:00:00,00', TF.clock(0.2, d));
  ok('… whole seconds keep hh:mm:ss', TF.clockDigits({ times: [0, 600, 1200], events: [] }) === 0 && TF.clock(600) === '00:10:00');
}

console.log('\nCharts of nearly constant and of very long series (review of d581ce0, items 1 and 2 and its TODO)');
{
  const cx = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js', 'src/ui/charts/line-chart.js']);
  const UI = cx.PumpIt.ui, LC = UI.lineChart;
  // every number of the drawing finite, and the path of the series there
  const nums = (svg) => [...svg.matchAll(/ (?:x1|x2|y1|y2|cx|cy|x|y)="([^"]*)"/g)].map((m) => Number(m[1]));
  const paths = (svg) => [...svg.matchAll(/<path d="([^"]+)"/g)].map((x) => x[1]);
  // the drawing, stopped after 2 s (the tick loop never ended)
  const drawn = (pts) => {
    cx.o = { title: 't', xLabel: 'x', yLabel: 'y', series: [{ name: 's', pts, color: 'red' }] };
    const t0 = Date.now();
    let svg = '';
    try { svg = vm.runInContext('PumpIt.ui.lineChart.lineChart(o)', cx, { timeout: 2000 }); } catch (e) { svg = 'ERR ' + e.message; }
    return { svg, ms: Date.now() - t0 };
  };
  const ys = (svg) => [...(paths(svg)[0] || '').matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
  const flat = drawn([[0, 1976.0431999999998], [0.1, 1976.0432000000003], [0.2, 1976.0432000000003]]);
  const fp = paths(flat.svg);
  ok('d581ce0 item 1: the stagnation pressure of 1976.0432 kPa ± rounding is drawn (the tick loop never ended)',
    fp.length === 1 && nums(flat.svg).every(Number.isFinite) && (fp[0].match(/[ML]/g) || []).length === 3, `${flat.ms} ms ${flat.svg.slice(0, 40)}`);
  ok('… as a horizontal line', new Set(ys(flat.svg).map((y) => y.toFixed(0))).size === 1);
  const exact = drawn([[0, 1976.0432], [0.1, 1976.0432], [0.2, 1976.0432]]);
  ok('… an exactly constant series: one horizontal line, as before', paths(exact.svg).length === 1 && new Set(ys(exact.svg)).size === 1 && nums(exact.svg).every(Number.isFinite));
  const vary = drawn([[0, 1976.04], [0.1, 1976.045], [0.2, 1976.05]]);
  const vy = ys(vary.svg);
  ok('… a variation of 0.01 kPa is resolved: three heights, the last the highest', vy.length === 3 && vy[0] > vy[1] && vy[1] > vy[2] && vy[0] - vy[2] > 100, vy.join(' '));
  const prof = drawn([[0, 30], [50, 30.000000000000004], [100, 30]]);
  ok('… a flat profile at 30 m with one rounded point is drawn', paths(prof.svg).length === 1 && nums(prof.svg).every(Number.isFinite), `${prof.ms} ms`);
  const big = drawn([[0, 1e20], [1, 1e20 + 32768], [2, 1e20]]);
  ok('… and so is a nearly constant series of 1e20', paths(big.svg).length === 1 && nums(big.svg).every(Number.isFinite), big.svg.slice(0, 40));
  const ticks = (svg) => (svg.match(/class="gridline"/g) || []).length;
  ok('… with a bounded number of ticks', [flat, exact, vary, prof, big].every((d) => ticks(d.svg) > 2 && ticks(d.svg) < 60), [flat, exact, vary, prof, big].map((d) => ticks(d.svg)).join(' '));

  // item 2: the static pressures at the inlet and at the outlet of a day at 1 s
  const N = 86401, t = Array.from({ length: N }, (_, i) => i);
  const pin = t.map((x) => 392.00261 + (x === 40000 ? 1 : 0)), pout = t.map((x) => 196.22184 - (x === 50000 ? 1 : 0));
  const two = (series) => LC.lineChart({ title: 't', xLabel: 'x', yLabel: 'y', series });
  const sIn = { name: 'in', pts: t.map((x, i) => [x, pin[i]]), color: 'red' }, sOut = { name: 'out', pts: t.map((x, i) => [x, pout[i]]), color: 'blue' };
  let svg2 = '', err = '';
  try { svg2 = two([sIn, sOut]); } catch (e) { err = e.message; }
  const p2 = paths(svg2);
  const lastX = (d) => Number(d.match(/L([\d.]+) [\d.]+$/)[1]);
  const yOf = (d) => [...d.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
  ok('d581ce0 item 2: two series of 86,401 points are drawn (Maximum call stack size exceeded)', !err && p2.length === 2, err);
  // the axis runs to 90,000 s: 86,400 s at 70 + 0.96 × 786 = 824.6
  ok('… both reach the last instant, 86,400 s', p2.length === 2 && p2.every((d) => Math.abs(lastX(d) - 824.6) < 0.1 && (d.match(/[ML]/g) || []).length === N), p2.map(lastX).join(' '));
  const y0 = p2.length === 2 ? yOf(p2[0]) : [], y1 = p2.length === 2 ? yOf(p2[1]) : [];
  ok('… the extremes are drawn: the peak of 393 kPa above the inlet line, the dip of 195.2 kPa below the outlet one, all inside',
    y0[40000] < y0[0] && y1[50000] > y1[0] && y0.concat(y1).every((y) => y >= 18 && y <= 348), `${y0[40000]} ${y0[0]} ${y1[50000]} ${y1[0]}`);
  const one = two([sIn]), again = two([sIn, sOut]);
  ok('… removing one and adding it again draws one and then the same two curves', paths(one).length === 1 && again === svg2);

  // TODO: a constant surge trace of 600 s at 0.1 s reaches 600 s
  UI.charts = UI.charts || { register() {} };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/ui/surge/charts.js'), 'utf8'), cx, { filename: 'src/ui/surge/charts.js' });
  const xs = Array.from({ length: 6001 }, (_, i) => i / 10), cs = xs.map(() => 2000);
  const th = UI.surgeCharts.thin(xs, cs);
  ok('d581ce0 TODO: the thinned trace of 6,001 constant samples spans 0 to 600 s (ended at 599.7 s)', th[0][0] === 0 && th[th.length - 1][0] === 600 && th.length <= 4002, `${th.length} points, last ${th[th.length - 1][0]}`);
  const tg = UI.surgeCharts.thin(xs, xs.map((x) => (x >= 200 && x < 300 ? NaN : 2000)));
  ok('… and keeps the gap of the samples without a value', tg.some((p) => !Number.isFinite(p[1]) && p[0] === 200) && tg[tg.length - 1][0] === 600 && tg.every((p, i) => i === 0 || p[0] > tg[i - 1][0]));
}

console.log('\nA paste into another model does not bind a condition to an object of the same ID there (review of b96997b, item 1)');
{
  const cb = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const PB = cb.PumpIt, M = PB.model, q = M.q;
  PB.i18n.setLanguage('en');
  const toasts = [];
  PB.ui.dialogs = { toast: (s) => toasts.push(s) };
  PB.ui.canvas = { dropDraft() {} }; PB.ui.scene3d = { carryView() {} };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), cb, { filename: f });
  run('src/ui/app/state.js');
  const app = PB.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/clipboard.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, hitOf: (k) => ({ key: k }) });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  // circuits of a reservoir at 15 m and an outflow through 100 m of 100 mm, f 0.02, one per flow given
  const circuits = (qs) => {
    const m = M.newModel();
    m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: q(0, 's'), stop: q(3, 's'), step: q(1, 's') });
    let jid = 1, pid = 1;
    for (const Q of qs) {
      const a = jid++, b = jid++;
      m.junctions.push(Object.assign(M.newJunction('reservoir', a, 0, 0), { elevation: q(0, 'm'), liquidElev: q(15, 'm') }));
      m.junctions.push(Object.assign(M.newJunction('flow', b, 100, 0), { elevation: q(0, 'm'), Q: q(Q, 'L/s'), dir: 'out' }));
      const p = M.newPipe(pid++, a, b); p.length = q(100, 'm'); p.geometry.d = q(0.1, 'm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p);
    }
    m.nextId = { j: jid, p: pid };
    return m;
  };
  const flows = () => { const r = PB.time.run(app.eff()); return r.ok && !r.stopped ? Object.fromEntries(Object.entries(r.series.pipes).map(([id, x]) => [id, [...x.Q].map((v) => +(v * 1e3).toFixed(3)).join(',')])) : null; };
  const valid = () => M.validate(app.eff()).ok;
  const source = () => {
    const m = circuits([10, 1]);
    m.junctions[1].time = { use: true, what: 'Q', basis: 'absolute', start: 'single', when: [{ q: 'flowVol', obj: 'p:2', op: '>', value: q(2, 'L/s') }], tables: [{ t: [0, 1], v: [50, 50], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' };
    return m;
  };
  // the destination: two circuits with the first deleted, so its pipe is P2 at 5 L/s
  const dest = () => { const m = circuits([7, 5]); m.junctions = m.junctions.slice(2); m.pipes = m.pipes.slice(1); return m; };
  app.model = source(); app.undoStack = [];
  ok('b96997b-1 the source: P1 stays at 10 L/s, its sensor P2 at 1 L/s', JSON.stringify(flows()) === '{"1":"10,10,10,10","2":"1,1,1,1"}', JSON.stringify(flows()));
  app.selSet = new Set(['p:1']);
  app.copySelection();
  app.model = dest(); app.modelGen = ++app.genSeq; app.undoStack = []; toasts.length = 0;
  app.paste();
  const pasted = app.model.junctions.find((j) => j.time);
  ok('b96997b-1 pasted into another model: the condition has no object (it watched P2 of the destination, 10, 50, 50, 50 L/s)', pasted.time.when[0].obj === '' && !valid(), JSON.stringify(pasted.time.when[0]));
  ok('… the note of the paste names the junction and the object it watched', /choose them before calculating: J6 \(P2\)/.test(toasts[0]), toasts[0]);
  pasted.time.when[0].obj = 'p:2';
  ok('… bound to P2 of the destination on purpose, the table starts: 10, 50, 50, 50 L/s', valid() && flows()['3'] === '10,50,50,50', JSON.stringify(flows()));
  // the same copy pasted back into the model it came from keeps its sensor
  app.model = source(); app.undoStack = []; app.clipboard.gen = app.modelGen;
  app.paste();
  const back = app.model.junctions[app.model.junctions.length - 1];
  ok('b96997b-1 pasted into the model it came from: it keeps watching P2, and the copy stays at 10 L/s', back.time.when[0].obj === 'p:2' && valid() && flows()['3'] === '10,10,10,10', JSON.stringify(flows()));
  // both circuits copied together: the condition follows the copy of its sensor, in another model too
  app.model = source(); app.undoStack = [];
  app.selSet = new Set(['p:1', 'p:2']);
  app.copySelection();
  app.model = dest(); app.modelGen = ++app.genSeq; app.undoStack = [];
  app.paste();
  const both = app.model.junctions.find((j) => j.time);
  ok('b96997b-1 both circuits copied into another model: the condition watches the copy of the sensor, P4', both.time.when[0].obj === 'p:4' && valid() && flows()['3'] === '10,10,10,10', both.time.when[0].obj);
  // a difference to an object left out, and a named event on it: both wait for their objects
  app.model = source(); app.undoStack = [];
  app.model.junctions[1].time.when[0] = { q: 'flowVol', obj: 'p:1', obj2: 'p:2', op: '>', value: q(2, 'L/s') };
  app.model.junctions[3].time = { use: true, what: 'Q', basis: 'absolute', start: 'combined', combined: 'Sensor', when: [], tables: [{ t: [0, 1], v: [3, 3], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' };
  app.model.events = [{ name: 'Sensor', cond: { q: 'flowVol', obj: 'p:1', op: '>', value: q(2, 'L/s') } }];
  ok('b96997b-1 the source with the difference and the named event calculates', valid());
  app.selSet = new Set(['p:2']);
  app.copySelection();
  app.selSet = new Set(['p:1']);
  const named = app.clipboard;
  app.copySelection();
  app.model = dest(); app.modelGen = ++app.genSeq; app.undoStack = []; toasts.length = 0;
  app.paste();
  const diff = app.model.junctions.find((j) => j.time).time.when[0];
  ok('… the difference to P2 waits for its second object, and the model does not calculate', diff.obj === 'p:3' && diff.obj2 === '' && !valid() && PB.time.events.check(diff, app.eff()).includes('object2'), JSON.stringify(diff));
  app.clipboard = named; app.clipboard.pastes = 0;
  app.paste();
  const ev = app.model.events.find((e) => e.name === 'Sensor');
  ok('… a named event on an object left out waits for its object too', ev && ev.cond.obj === '' && /"Sensor" \(P1\)/.test(toasts[toasts.length - 1]), JSON.stringify(ev) + ' ' + toasts[toasts.length - 1]);
  // Review of 5929e16, item 1: undoing (or redoing) the opening of another model gives back its identity too
  PB.ui.numCell = { clearDrafts() {} };
  Object.assign(PB.ui.canvas, { fitSchematic() {} });
  cb.requestAnimationFrame = () => {};
  run('src/ui/app/files.js');
  Object.assign(app, { recalc() {}, commitPending() {}, closeTransient() {} });
  app.model = source(); app.modelGen = ++app.genSeq; app.undoStack = []; app.redoStack = [];
  const genA = app.modelGen;
  app.replaceModel(source(), { fit: false });
  ok('5929e16-1 another file opened: a new identity', app.modelGen !== genA);
  app.selSet = new Set(['p:1']);
  app.copySelection();
  app.undo();
  ok('… undoing the opening gives back the identity of the model before', app.modelGen === genA);
  toasts.length = 0;
  app.paste();
  const und = app.model.junctions.filter((j) => j.time).pop();
  ok('5929e16-1 a copy of the file opened, pasted after undoing its opening: the condition waits for its object (it watched P2 of the model before, 10, 50, 50, 50 L/s)', und.time.when[0].obj === '' && !valid(), JSON.stringify(und.time.when[0]));
  app.replaceModel(source(), { fit: false });
  app.selSet = new Set(['p:1']);
  app.copySelection();
  app.undo();
  app.redo();
  ok('… redoing the opening gives back the identity of the file', app.modelGen !== genA && app.modelGen === app.clipboard.gen);
  app.paste();
  const red = app.model.junctions.filter((j) => j.time).pop();
  ok('5929e16-1 pasted into the file again after redoing its opening: it keeps watching P2', red.time.when[0].obj === 'p:2' && valid(), JSON.stringify(red.time.when[0]));
  app.model.title = 'edited'; app.pushUndo(); app.model.title = 'edited twice';
  const g = app.modelGen;
  app.undo();
  app.paste();
  const ord = app.model.junctions.filter((j) => j.time).pop();
  ok('5929e16-1 an ordinary edit undone keeps the identity, and a paste keeps its sensor', app.modelGen === g && ord.time.when[0].obj === 'p:2', JSON.stringify(ord.time.when[0]));
}


// Review of d7189cc, items 2 and 3: the pressures of the water hammer beside the junctions (surge/overlay.js): the static
// pressure of the inlet of a valve, not its stagnation pressure, and the grade line of a reservoir at its level of the
// time of the cursor
console.log('\nReview of d7189cc, items 2 and 3: the water hammer beside the junctions');
{
  const cx = loadContext(['src/ui/namespace.js']);
  const PC = cx.PumpIt, M = PC.model, SG = PC.surge, q = M.q;
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const ovs = {};
  let run = null, cursor = 0;
  PC.ui.colorScales = { addOverlay: (id, o) => { ovs[id] = o; } };
  PC.app = Object.assign(PC.app || {}, { surgeOn: () => true, surgeRun: () => run, surgeCursor: () => cursor });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/ui/surge/overlay.js'), 'utf8'), cx, { filename: 'overlay.js' });
  const base = () => {
    const m = M.newModel();
    m.system.fluid = { kind: 'user', name: 'l', rho: q(998.2, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.34, 'kPa(a)') };
    m.system.patm = q(101.325, 'kPa(a)');
    m.solution.surge = Object.assign(SG.inputs.newControl(), { on: true, dtMode: 'given', dt: q(0.1, 's'), duration: q(1, 's'), cavitation: 'none' });
    return m;
  };
  const J = (m, type, id, p) => { const j = Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(0, 'm') }, p); m.junctions.push(j); return j; };
  const pipe = (m, id, u, d) => { const p = M.newPipe(id, u, d); p.length = q(100, 'm'); p.geometry.d = q(0.05, 'm'); p.material = { kind: 'user' }; p.friction = { model: 'frictionless' }; p.surge = { wave: 'given', a: q(1000, 'm/s') }; m.pipes.push(p); };
  const simulate = (m) => { const r = SG.run(M.effective(m, 'base')); if (!r.ok) throw new Error(r.errors.join('; ')); return r; };
  const step = (what, v, t1) => ({ use: true, what, basis: what === 'Q' ? 'relative' : 'absolute', start: 'time', when: [], tables: [{ t: [0, t1], v, tUnit: 's', vUnit: what === 'Q' ? '%' : 'm' }], repeat: false, interp: 'step' });

  const mv = base();
  J(mv, 'reservoir', 1, { liquidElev: q(10, 'm'), surfP: q(1000, 'kPa(a)') });
  J(mv, 'valve', 2, { lossModel: 'K', K: 1 });
  J(mv, 'flow', 3, { Q: q(20, 'L/s'), dir: 'out', surge: step('Q', [100, 95], 0.5) });
  pipe(mv, 1, 1, 2); pipe(mv, 2, 2, 3);
  run = simulate(mv);
  const rv = run, p1 = rv.pipes[1], s = p1.stations.indexOf(p1.n), k2 = 1 / (2 * rv.env.rho * p1.A * p1.A);
  const endStatic = (k) => { const m = (p1.series.mU[s][k] + p1.series.mD[s][k]) / 2; return p1.series.P[s][k] - m * m * k2; };
  const at = (id, k, head) => { cursor = k; return ovs[head ? 'surgeHGL' : 'surgeP'].junction(id); };
  const last = rv.times.length - 1;
  ok('d7189cc-2 the valve at 0 s: 1046.107 kPa(a), the static pressure of its inlet (1097.890, its stagnation pressure, before)', Math.abs(at(2, 0) / 1e3 - 1046.107) <= 0.01 && Math.abs(at(2, 0) - rv.steady.junctions[2].Pin) <= 1, (at(2, 0) / 1e3).toFixed(3));
  const bad = [...rv.times].map((t, k) => k).filter((k) => Math.abs(at(2, k) - endStatic(k)) > 1e-6 * Math.abs(endStatic(k)));
  ok('… at every time, also after the flow falls by 5 %, the static pressure of the end of its inlet pipe', !bad.length && Math.abs(rv.junctions[2].series.m[last] - rv.junctions[2].series.m[0]) > 1, bad.length ? `${bad.length} times differ` : `${(at(2, last) / 1e3).toFixed(3)} kPa(a) at ${rv.times[last]} s`);
  const ext = (largest) => ovs[largest ? 'surgePmax' : 'surgePmin'].junction(2);
  const ser = [...rv.times].map((t, k) => endStatic(k));
  ok('… and its extremes are those of the static pressure', Math.abs(ext(true) - Math.max(...ser)) <= 1e-6 * ext(true) && Math.abs(ext(false) - Math.min(...ser)) <= 1e-6 * ext(true) && ext(true) < rv.extremes.junctions[2].P1.max, `${(ext(true) / 1e3).toFixed(3)} / ${(ext(false) / 1e3).toFixed(3)} kPa(a)`);
  ok('… a reservoir keeps the pressure of its node', at(1, 0) === rv.junctions[1].series.P[0]);

  const mr = base();
  J(mr, 'reservoir', 1, { liquidElev: q(10, 'm'), surfP: q(1000, 'kPa(a)'), connBy: 'elevation', pipeK: { 1: { elev: q(0, 'm') } }, surge: step('level', [10, 5], 0.1) });
  J(mr, 'flow', 3, { Q: q(20, 'L/s'), dir: 'out' });
  pipe(mr, 1, 1, 3);
  run = simulate(mr);
  const ix = (t) => [...run.times].findIndex((x) => Math.abs(x - t) < 1e-9);
  const h = [0, 0.1, 0.5, 0].map((t) => at(1, ix(t), true));
  ok('d7189cc-3 the grade line of a reservoir whose level steps from 10 to 5 m: 112.1555, 107.1555 and 107.1555 m, then 112.1555 m back at 0 s (112.1555 m throughout before)', near(h[0], 112.1555, 1e-4) && near(h[1], 107.1555, 1e-4) && near(h[2], 107.1555, 1e-4) && h[3] === h[0], h.map((x) => x.toFixed(4)).join(' '));
  ok('… the junction of a pipe keeps its own elevation', near(at(3, ix(0.5), true), (run.junctions[3].series.Ps || run.junctions[3].series.P)[ix(0.5)] / (run.env.rho * run.env.g), 1e-9));
}


// review of f1e1e59, items 35 to 38: the time data of a reservoir J1 → P1 (10 m, 100 mm, f 0.02) → J3 at 200 kPa(a)
console.log('\nReview of f1e1e59: time data across scenarios and their trigger');
{
  const c7 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P7 = c7.PumpIt, UI = P7.ui, M = P7.model;
  const sections = [];
  UI.dialogs = { toast() {}, modal() {}, confirmBox: (t, x, o, fn) => fn() };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.inspector = { addSection: (kind, fn) => sections.push(fn) };
  const div = () => new Node('div');
  UI.forms = { section: div, hint: div, chk: div, sel: div, unitOptions: () => '', wrap: (k, p, l, ctl) => { const d = div(); d.appendChild(ctl); return d; } };
  UI.pointTable = { build: div };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c7, { filename: f });
  run('src/ui/app/state.js');
  const app = P7.app;
  run('src/ui/app/editing.js');
  run('src/ui/time/data-section.js');
  run('src/ui/inspector/value-convert.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, okResults: () => null, timeOn: () => true });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  const q = M.q;
  const build = (surfP, liquidElev) => {
    const m = M.newModel();
    m.system.fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.34, 'kPa(a)') };
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(8, 's'), step: q(1, 's') });
    m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { elevation: q(0, 'm'), liquidElev: q(liquidElev, 'm'), surfP: q(surfP, 'kPa(a)') }));
    m.junctions.push(Object.assign(M.newJunction('pressure', 3, 0, 0), { elevation: q(0, 'm'), P: q(200, 'kPa(a)'), ptype: 'stagnation' }));
    const p = M.newPipe(1, 1, 3); p.length = q(10, 'm'); p.geometry.d = q(0.1, 'm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p);
    return m;
  };
  const series = (sid) => { const eff = M.effective(app.model, sid); const v = M.validate(eff); if (!v.ok) return 'invalid'; return [...P7.time.run(eff).series.pipes[1].Q].map((x) => x.toFixed(9)).join(); };
  const tableOf = (what, basis, v, t = [0, 1, 3]) => ({ use: true, what, basis, start: 'time', when: [], tables: [{ t, v, tUnit: 's', vUnit: basis === 'relative' ? '%' : (what === 'level' ? 'm' : 'kPa(a)') }], repeat: false, interp: 'step' });
  const scenarios = () => {
    const b = M.addScenario(app.model, 'base', 'B').id, g = M.addScenario(app.model, b, 'G').id;
    return { b, g };
  };

  // item 35: the base goes from the level to the surface pressure; B, with a table of its own, keeps its level
  app.model = build(300, 2); app.undoStack = []; app.redoStack = [];
  app.model.junctions[0].time = tableOf('level', 'relative', [100, 100, 100]);
  let { b, g } = scenarios();
  M.setField(app.model, b, 'j:1', 'time.tables', tableOf('level', 'relative', [100, 50, 50]).tables);
  const b0 = series(b), g0 = series(g);
  app.model.scenarios.current = 'base';
  UI.timeData.changeQuantity('j:1', 'time', P7.junctionTypes.get('reservoir').time.quantities(app.eff().junctions[0]), 'surfP', (j, qt, unit) => P7.units.fromSI(qt.steady(j, (x, c) => P7.units.toSI(x.value, x.unit, c)), unit, qt.cat),
    (n, lo, nq) => { n.what = nq.what; n.tables = UI.timeData.freshTables(lo, nq, n, (j, qt, unit) => P7.units.fromSI(qt.steady(j, (x, c) => P7.units.toSI(x.value, x.unit, c)), unit, qt.cat), () => 'kPa(a)'); });
  const reopened = JSON.parse(JSON.stringify(app.model));
  const whatOf = (sid, m = app.model) => M.getObj(M.effective(m, sid), 'j:1').time.what;
  ok('f1e1e59-35 the base on the surface pressure: B and the scenario below it keep their own level table and their run', b0 !== 'invalid' && whatOf('base') === 'surfP' && whatOf(b) === 'level' && whatOf(g) === 'level'
    && series(b) === b0 && series(g) === g0 && whatOf(b, reopened) === 'level', `${whatOf(b)} ${series(b) === b0}`);
  app.undo();
  ok('… one undo puts everything back', whatOf('base') === 'level' && !M.isOverridden(app.model, b, 'j:1', 'time.what'));

  // item 36: the base goes from relative to absolute; B keeps its 40 % of the steady value
  app.model = build(300, 2); app.undoStack = [];
  app.model.junctions[0].time = tableOf('surfP', 'relative', [100, 60, 60]);
  ({ b, g } = scenarios());
  M.setField(app.model, b, 'j:1', 'time.tables', tableOf('surfP', 'relative', [100, 40, 40]).tables);
  const b1 = series(b), base1 = series('base');
  app.model.scenarios.current = 'base';
  const qt = P7.junctionTypes.get('reservoir').time.quantities(app.eff().junctions[0]).find((x) => x.what === 'surfP');
  UI.timeData.writeData('j:1', 'time', (n, lo) => { n.tables = UI.timeData.rebase(lo, qt, n.tables, 'absolute'); n.basis = 'absolute'; });
  const basisOf = (sid) => M.getObj(M.effective(app.model, sid), 'j:1').time.basis;
  ok('f1e1e59-36 the base to absolute values: its run as before, and B keeps its relative table and its run', b1 !== 'invalid' && b1 !== base1 && basisOf('base') === 'absolute' && series('base') === base1 && basisOf(b) === 'relative' && series(b) === b1 && series(g) === b1,
    `${basisOf(b)} ${series(b) === b1}`);

  // item 37: a table by the clock from 5 s; a trial of an event and back to the clock, no edit: from 5 s again
  app.model = build(300, 2); app.undoStack = [];
  app.model.junctions[0].time = tableOf('surfP', 'relative', [100, 60, 60], [5, 6, 8]);
  app.model.scenarios.current = 'base';
  const s0 = series('base');
  const find = (n, id) => (n.id === id ? n : n.children.reduce((o, c) => o || find(c, id), null));
  const pick = (id, v) => { const host = div(); sections.forEach((fn) => fn(host, 1)); const sel = find(host, id); sel.value = v; (sel.listeners.change || []).forEach((fn) => fn()); };
  pick('td-1-start', 'single');
  const shifted = app.eff().junctions[0].time.tables[0].t.join();
  pick('td-1-start', 'time');
  const t = app.eff().junctions[0].time.tables[0].t.join();
  ok('f1e1e59-37 an event tried and the clock again: the times 5, 6 and 8 s and the run of before', s0 !== 'invalid' && shifted === '0,1,3' && t === '5,6,8' && series('base') === s0, `${shifted} → ${t}`);

  // item 38: an adiabatic gas supplied at 300 K then 600 K; the temperature column off and on again: 300, 600, 600 K (the steady temperature in each before)
  app.model = build(500, 0); app.undoStack = [];
  Object.assign(app.model.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign(M.newGasFluid(), { gas: 'air', Z: 1, T: q(300, 'K') }) });
  app.model.junctions[0].time = Object.assign(tableOf('surfP', 'absolute', [500, 500, 500]), { tables: [{ t: [0, 1, 3], v: [500, 500, 500], tUnit: 's', vUnit: 'kPa(a)', v2: [300, 600, 600], v2Unit: 'K' }] });
  app.model.scenarios.current = 'base';
  const s2 = series("base");
  const tick = () => { const host = div(); sections.forEach((fn) => fn(host, 1)); const c = find(host, 'td-1-second'); c.checked = !c.checked; (c.listeners.change || []).forEach((fn) => fn()); };
  tick();
  const off = app.eff().junctions[0].time.tables[0];
  const offRun = series("base");
  const saved = JSON.parse(JSON.stringify(app.model));
  app.model = saved;
  tick();
  const on = app.eff().junctions[0].time.tables[0];
  ok('f1e1e59-38 the temperature column off (the steady temperature applies) and on again, saved between: 300, 600 and 600 K and the run of before',
    s2 !== 'invalid' && !P7.time.tables.hasSecond(off) && offRun !== s2 && on.v2.join() === "300,600,600" && on.v2Unit === 'K' && series('base') === s2 && on.v2Off === undefined, `${off.v2} ${on.v2}`);

  // item 39: the density of a conversion only from a converged result of a node that is not isolated
  const res = (converged, isolated = false) => { app.steadyResults = () => ({ ok: true, converged, junctions: { 1: { rho: 5.18, isolated } } }); return UI.valueConvert.context('j:1', 'surfP').ctx.rho; };
  ok('f1e1e59-39 a result that did not converge gives no density to convert with (5.18 kg/m³ of its last iteration before), nor an isolated node',
    res(false) === undefined && res(true, true) === undefined && res(true) === 5.18, `${res(false)} ${res(true)}`);
}

// review of ba4ac5e: a named event, a hidden temperature column, the limit of a difference and the trigger of the water
// hammer, each tried and back without an edit
console.log('\nReview of ba4ac5e: trials that come back');
{
  const c8 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P8 = c8.PumpIt, UI = P8.ui, M = P8.model, q = M.q;
  const sections = [], built = [];
  UI.dialogs = { toast() {}, modal() {}, confirmBox: (t, x, o, fn) => fn() };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {} };
  UI.inspector = { addSection: (kind, fn) => sections.push(fn) };
  const div = () => new Node('div');
  UI.forms = { section: div, hint: div, chk: div, sel: div, qty: div, num: div, readout: div, unitOptions: () => '', wrap: (k, p, l, ctl) => { const d = div(); d.appendChild(ctl); return d; } };
  UI.pointTable = { build: (o) => { built.push(o); return div(); } };
  UI.junctionTypes = { get: () => ({}) };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c8, { filename: f });
  run('src/ui/app/state.js');
  const app = P8.app;
  run('src/ui/app/editing.js');
  run('src/ui/time/data-section.js');
  run('src/ui/time/events-section.js');
  run('src/ui/surge/junction-section.js');
  run('src/ui/time/tank-section.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, okResults: () => null, timeOn: () => true, surgeOn: () => true, timeRun: () => null, surgeRun: () => null });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  const find = (n, id) => (n.id === id ? n : n.children.reduce((o, c) => o || find(c, id), null));
  const pick = (host, id, v) => { const sel = find(host, id); sel.value = v; (sel.listeners.change || []).forEach((fn) => fn()); };
  const render = (id) => { const host = div(); built.length = 0; sections.forEach((fn) => { try { fn(host, id); } catch (e) { host.err = e; } }); return host; };
  // J1 (300 kPa(a)) → 10 m → valve J2 (linear, Cv 100, 50 %) → 10 m → J3 (200 kPa(a)), as in the time tests
  const build = (gas) => {
    const m = M.newModel();
    m.system.fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.34, 'kPa(a)') };
    if (gas) Object.assign(m.system, { regime: 'compressible', gasMode: gas, fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(3, 's'), step: q(1, 's'), method: 'forward' });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'stagnation' }));
    m.junctions.push(Object.assign(M.newJunction('valve', 2, 0, 0), { elevation: q(0, 'm'), lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 50 }));
    m.junctions.push(Object.assign(M.newJunction('pressure', 3, 0, 0), { elevation: q(0, 'm'), P: q(200, 'kPa(a)'), ptype: 'stagnation' }));
    for (const [id, a, b] of [[1, 1, 2], [2, 2, 3]]) { const p = M.newPipe(id, a, b); p.length = q(10, 'm'); p.geometry.d = q(0.1, 'm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p); }
    return m;
  };
  const flows = () => { const eff = app.eff(); if (!M.validate(eff).ok) return 'invalid'; return [...P8.time.run(eff).series.pipes[1].m].map((x) => x.toFixed(9)).join(); };

  // item 1: the named event Corte (time ≥ 1 s) that J2 starts with; its kind to "and" and back: 1 s again, and the run
  app.model = build(); app.undoStack = [];
  app.model.events = [{ name: 'Corte', cond: { q: 'time', op: '>=', value: q(1, 's') } }];
  app.model.junctions[1].time = { use: true, what: 'open', basis: 'relative', start: 'combined', combined: 'Corte', when: [], tables: [{ t: [0, 1, 3], v: [100, 60, 60], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' };
  const f0 = flows();
  pick(UI.timeEvents.section(), 'te-0-kind', 'and');
  const joined = flows();
  pick(UI.timeEvents.section(), 'te-0-kind', 'cond');
  const back = JSON.parse(JSON.stringify(app.model)).events[0];
  ok('ba4ac5e-1 a named event tried as a join and back is its condition of 1 s again, and the run of before',
    f0 !== 'invalid' && joined !== f0 && back.cond.value.value === 1 && back.cond.value.unit === 's' && flows() === f0, JSON.stringify(back));

  // item 6: an isothermal gas source with a hidden temperature column (300, 600, 600 K): an edit of its pressure keeps
  // the column, and back in the adiabatic mode the run is that of the same edit made there
  const gasSource = (mode) => {
    app.model = build(mode); app.undoStack = [];
    app.model.junctions[0].time = { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1, 3], v: [300, 300, 300], tUnit: 's', vUnit: 'kPa(a)', v2: [300, 600, 600], v2Unit: 'K' }], repeat: false, interp: 'step' };
    render(1);
    const o = built.find((b) => b.id === 'td-1-t0');
    o.onChange({ xs: [0, 1, 3], ys: [300, 320, 300], ys2: o.ys2, xUnit: 's', yUnit: 'kPa(a)', y2Unit: 'K' });
    app.model.system.gasMode = 'adiabatic';
    return app.model.junctions[0].time.tables[0];
  };
  const viaIso = gasSource('isothermal'), fIso = flows(), direct = gasSource('adiabatic'), fDirect = flows();
  ok('ba4ac5e-6 an edit of the pressure in the isothermal mode keeps the hidden temperatures: the run of the same edit made in the adiabatic mode',
    (viaIso.v2 || []).join() === '300,600,600' && viaIso.v2Unit === 'K' && fIso === fDirect && fIso !== 'invalid', JSON.stringify(viaIso));

  // item 7: a limit of 250 kPa(a) on the stagnation pressure of the inlet of P1; a difference to J3 and back: 250 kPa(a)
  app.model = build(); app.undoStack = [];
  const seen = [];
  const blk = (c) => UI.timeData.conditionBlock('tq', '', c, (n) => seen.push(n));
  const c0 = { q: 'pStag', obj: 'p:1', end: 'in', op: '>=', value: q(250, 'kPa(a)') };
  pick(blk(c0), 'tq-obj2', 'j:3');
  const c1 = seen[seen.length - 1];
  pick(blk(c1), 'tq-obj2', '');
  const c2 = JSON.parse(JSON.stringify(seen[seen.length - 1]));
  ok('ba4ac5e-7 a difference tried and back: the limit is 250 kPa(a) again', c2.value.value === 250 && c2.value.unit === 'kPa(a)' && !c2.obj2, JSON.stringify(c1.value) + ' → ' + JSON.stringify(c2.value));

  // item 10: a water hammer table of the opening of J2 by the clock from 5 to 8 s; an event tried and back: 5 and 8 s
  app.model = build(); app.undoStack = [];
  app.model.solution.time.on = false;
  app.model.solution.surge = Object.assign(P8.surge.inputs.newControl(), { on: true });
  app.model.junctions[1].surge = { use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t: [5, 8], v: [50, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' };
  const h1 = render(2);
  pick(h1, 'sd-2-start', 'single');
  const moved = app.model.junctions[1].surge.tables[0].t.join();
  pick(render(2), 'sd-2-start', 'time');
  const tt = JSON.parse(JSON.stringify(app.model)).junctions[1].surge.tables[0].t.join();
  ok('ba4ac5e-10 a water hammer table tried on an event and back on the clock starts at 5 s again', moved === '0,3' && tt === '5,8', `${moved} → ${tt} ${h1.err || ''}`);

  // item 2: an adiabatic vessel J1 of 2 m³ at 500 kPa(a) with heat and volume by table, its single row at 1 m³ typed by
  // the user; adiabatic and back: 1 m³ still (the table of the field, 2 m³, came back); a new table takes the field
  app.model = build('adiabatic'); app.undoStack = [];
  Object.assign(app.model.junctions[0], { type: 'reservoir', liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)'), vessel: P8.time.vessels.newVessel() });
  delete app.model.junctions[0].P;
  app.model.junctions[0].vessel.volume = q(2, 'm³');
  app.model.junctions[0].vessel.thermal = 'heatVolume';
  app.model.junctions[0].vessel.time.tables[0] = Object.assign({}, app.model.junctions[0].vessel.time.tables[0], { v2: [2] });
  render(1);
  const ht = built.find((b) => /-ht$/.test(b.id));
  ht.onChange({ xs: [0], ys: [0], ys2: [1], xUnit: 's', yUnit: 'kW', y2Unit: 'm³' });
  pick(render(1), 'vs-1-thermal', 'adiabatic');
  pick(render(1), 'vs-1-thermal', 'heatVolume');
  const kept = JSON.parse(JSON.stringify(app.model)).junctions[0].vessel.time.tables[0];
  app.model.junctions[0].vessel = Object.assign(P8.time.vessels.newVessel(), { volume: q(2, 'm³') });
  pick(render(1), 'vs-1-thermal', 'heatVolume');
  const fresh = app.model.junctions[0].vessel.time.tables[0];
  ok('ba4ac5e-2 a heat table typed by the user stays through a change of the thermal model; a new one takes the volume of the field',
    kept.v2.join() === '1' && fresh.v2.join() === '2', JSON.stringify(kept) + ' | ' + JSON.stringify(fresh));
}

console.log('\nA paste carries the event a junction keeps while it starts by the clock (review of ba4ac5e, item 16)');
{
  const c2 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P2 = c2.PumpIt, UI = P2.ui, M = P2.model, q = M.q;
  UI.dialogs = { toast() {} };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {}, ensureVisible() {}, elevationM: () => 0 };
  c2.navigator = { clipboard: { writeText: (s) => { c2.lastClip = s; return { catch() {} }; } } };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c2, { filename: f });
  run('src/ui/app/state.js');
  const app = P2.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/clipboard.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, savePrefs() {}, recalc() {}, hitOf: (k) => ({ key: k }) });
  const m = M.newModel();
  m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(20, 'm') }), Object.assign(M.newJunction('flow', 2, 100, 0), { Q: q(1, 'L/s') }));
  m.pipes.push(M.newPipe(1, 1, 2)); m.nextId = { p: 2, j: 3 };
  m.events = [{ name: 'Cut', cond: { q: 'pStag', obj: 'j:1', end: 'in', op: '>=', value: q(250, 'kPa(a)') } }];
  m.junctions[1].time = { use: true, what: 'Q', basis: 'absolute', start: 'time', combined: 'Cut', when: [], tables: [{ t: [0, 5], v: [3, 3], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' };
  app.model = m; app.undoStack = []; app.selSet = new Set(['j:1', 'j:2', 'p:1']); app.copySelection();
  app.paste();
  const j4 = m.junctions.find((j) => j.id === 3), j5 = m.junctions.find((j) => j.id === 4);
  const ev = m.events.find((e) => e.name === (j5 && j5.time.combined));
  ok('ba4ac5e-16 the copy of a junction that starts by the clock with an event kept watches the copied line', !!ev && ev.name !== 'Cut' && ev.cond.obj === 'j:' + j4.id && m.events[0].cond.obj === 'j:1',
    JSON.stringify(m.events) + ' ' + (j5 && j5.time.combined));
}

// Review of ba4ac5e (continuation), block A: the scenarios keep what is theirs
console.log('\nReview of ba4ac5e: a scenario keeps what is its own');
{
  const cA = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  cA.requestAnimationFrame = () => 0;
  const PA = cA.PumpIt, UI = PA.ui, M = PA.model, q = M.q;
  const wraps = [], built = [];
  let pumpDef = null;
  UI.dialogs = { toast() {}, modal() {}, confirmBox: (t, x, o, fn) => fn() };
  UI.canvas = { dropDraft() {}, fitSchematic() {} };
  UI.scene3d = { carryView() {}, ensureVisible() {} };
  const sections = [];
  UI.inspector = { addSection: (kind, fn) => sections.push(fn) };
  const div = () => new Node('div');
  UI.forms = { section: div, hint: div, chk: div, sel: div, qty: div, num: div, readout: div, idOf: (k, p) => k + '-' + p, unitOptions: () => '',
    wrap: (objKey, p, label, ctl, opts = {}) => { wraps.push({ objKey, path: p, label, ctl, opts }); const d = div(); d.appendChild(ctl); return d; } };
  UI.pointTable = { build: (o) => { built.push(o); return div(); } };
  UI.junctionTypes = { SVG: { stroke: '', fill: '' }, register: (type, def) => { if (type === 'pump') pumpDef = def; }, get: () => ({}) };
  PA.view3d = PA.view3d || {}; PA.view3d.solid = PA.view3d.solid || {};
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), cA, { filename: f });
  run('src/ui/app/state.js');
  const app = PA.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/files.js');
  run('src/ui/time/data-section.js');
  run('src/ui/time/tank-section.js');
  run('src/ui/junctions/pump.js');
  run('src/ui/surge/junction-section.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, recalc() {}, closeTransient() {}, okResults: () => null, timeOn: () => true, surgeOn: () => false, timeRun: () => null, surgeRun: () => null });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  const find = (n, id) => (n.id === id ? n : n.children.reduce((o, c) => o || find(c, id), null));
  const pick = (host, id, v) => { const sel = find(host, id); sel.value = v; (sel.listeners.change || []).forEach((fn) => fn()); };
  const render = (id) => { const host = div(); built.length = 0; wraps.length = 0; sections.forEach((fn) => fn(host, id)); return host; };
  const inB = (fn) => { app.model.scenarios.current = 's1'; try { return fn(); } finally { app.model.scenarios.current = 'base'; } };
  const fresh = (m) => { app.model = m; app.undoStack = []; app.redoStack = []; M.addScenario(m, 'base', 'B'); m.scenarios.current = 'base'; return m; };
  const liquid = (m) => { m.system.fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') }; m.system.patm = q(101.325, 'kPa(a)'); return m; };
  const air = (m, mode) => Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign(M.newGasFluid(), { gas: 'air', T: q(300, 'K'), Z: 1 }) });
  const J = (m, type, id, props) => { m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(0, 'm') }, props)); };
  const P = (m, id, a, b, L, D) => { const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D * 1000, 'mm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p); };
  const flowOf = (m, sid, pid = 1) => { const r = PA.solver.run(M.effective(m, sid)); return r.ok ? r.pipes[pid].m : NaN; };
  const reopen = () => app.loadModel(JSON.parse(JSON.stringify(app.model)), { fit: false });

  // item 61 A: a valve shut in the child only; the base tries a check valve and comes back: the child stays shut
  {
    const m = fresh(liquid(M.newModel()));
    J(m, 'reservoir', 1, { liquidElev: q(30, 'm'), surfP: q(0, 'kPa(g)') }); J(m, 'valve', 2, { lossModel: 'K', K: 1 }); J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    P(m, 1, 1, 2, 10, 0.1); P(m, 2, 2, 3, 10, 0.1); m.nextId = { p: 3, j: 4 };
    inB(() => app.setVal('j:2', 'closed', true));
    const base0 = flowOf(m, 'base');
    app.changeType(2, 'check');
    const mid = flowOf(m, 's1');
    app.changeType(2, 'valve');
    reopen();
    ok('ba4ac5e-61 a valve shut in a child stays shut through a check valve tried in the base and back, and a reopening',
      base0 > 1 && Math.abs(mid) < 1e-9 && Math.abs(flowOf(app.model, 's1')) < 1e-9 && Math.abs(flowOf(app.model, 'base') - base0) < 1e-9 && M.effective(app.model, 's1').junctions[1].K === 1, `${base0} ${mid}`);
  }
  // item 61 B: a gas source at 450 K in the child; the base makes it a reservoir: the child keeps 450 K
  {
    const m = fresh(M.newModel());
    air(m, 'adiabatic');
    J(m, 'pressure', 1, { P: q(500, 'kPa(a)'), ptype: 'stagnation' }); J(m, 'pressure', 2, { P: q(480, 'kPa(a)'), ptype: 'stagnation' });
    P(m, 1, 1, 2, 100, 0.1); m.nextId = { p: 2, j: 3 };
    inB(() => app.setVal('j:1', 'gasT', q(450, 'K')));
    const hot = flowOf(m, 's1');
    app.changeType(1, 'reservoir');
    app.setVals('j:1', [['surfP', q(500, 'kPa(a)')], ['liquidElev', q(0, 'm')]]);
    reopen();
    const child = flowOf(app.model, 's1'), base = flowOf(app.model, 'base');
    ok('ba4ac5e-61 the supply temperature of a gas source of a child stays through a change of type of the base (0.682896 kg/s, not 0.836373)',
      Math.abs(child - hot) < 1e-6 && Math.abs(child - 0.682896) < 2e-6 && Math.abs(base / child - Math.sqrt(450 / 300)) < 1e-3, `${hot} ${child} ${base}`);
  }
  // item 72: a tank tried in a child and restored to the infinite reservoir of the base is infinite after an opening and
  // an undo
  const tankLine = () => {
    const m = fresh(liquid(M.newModel()));
    J(m, 'reservoir', 1, { liquidElev: q(1, 'm'), surfP: q(0, 'kPa(g)') }); J(m, 'flow', 2, { Q: q(10, 'L/s'), dir: 'out' });
    P(m, 1, 1, 2, 10, 0.1); m.nextId = { p: 2, j: 3 };
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(1500, 's'), step: q(10, 's'), method: 'forward' });
    return m;
  };
  {
    tankLine();
    inB(() => pick(render(1), 'tk-1-model', 'open'));
    const tried = PA.time.tanks.isFinite(M.effective(app.model, 's1').junctions[0]);
    inB(() => app.clearOv('j:1', 'tank.model'));
    app.setVal('j:1', 'name', 'Source');
    app.undo();
    const afterUndo = PA.time.tanks.isFinite(M.effective(app.model, 's1').junctions[0]);
    reopen();
    const r = PA.time.run(M.effective(app.model, 's1'));
    ok('ba4ac5e-72 a tank restored to the infinite reservoir of the base stays infinite after an undo and an opening (15 m³ delivered)',
      tried && !afterUndo && !PA.time.tanks.isFinite(M.effective(app.model, 's1').junctions[0]) && r.ok && Math.abs(r.totals.flows[2].V - 15) < 1e-6, `${tried} ${afterUndo} ${r.ok && r.totals.flows[2].V}`);
  }
  // item 73: own ordinates of a child; its start tried on an event and restored: the ordinates stay
  const pressLine = () => {
    const m = fresh(liquid(M.newModel()));
    J(m, 'pressure', 1, { P: q(300, 'kPa(a)'), ptype: 'stagnation' }); J(m, 'flow', 2, { Q: q(10, 'L/s'), dir: 'out' });
    P(m, 1, 1, 2, 10, 0.1); m.nextId = { p: 2, j: 3 };
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(3, 's'), step: q(1, 's'), method: 'forward' });
    return m;
  };
  {
    const m = pressLine();
    m.junctions[0].time = { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1, 3], v: [300, 300, 300], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    inB(() => app.setVal('j:1', 'time.tables', [{ t: [0, 1, 3], v: [200, 220, 220], tUnit: 's', vUnit: 'kPa(a)' }]));
    const marks = inB(() => ['time.what', 'time.basis', 'time.start'].filter((p) => app.isOv('j:1', p)).join());
    inB(() => { render(1); pick(render(1), 'td-1-start', 'single'); });
    inB(() => { render(1); wraps.find((w) => w.path === 'time.start').opts.restore(); });
    reopen();
    const d = M.effective(app.model, 's1').junctions[0].time;
    ok('ba4ac5e-73 the start of a child restored keeps its ordinates (220 kPa(a)), and ordinates alone mark no other field',
      marks === '' && d.start === 'time' && d.tables[0].v.join() === '200,220,220' && !inB(() => app.isOv('j:1', 'time.start')), `${marks} ${JSON.stringify(d)}`);
  }
  // item 74: data a child made while the base had none stay its own after an opening: the base's later edits leave them
  {
    const m = pressLine();
    inB(() => app.setVal('j:1', 'time', { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 3, 6], v: [200, 350, 350], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' }));
    app.setVal('j:1', 'time', { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 3, 6], v: [200, 220, 220], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' });
    reopen();
    app.setVal('j:1', 'time.interp', 'linear');
    const interp = M.effective(app.model, 's1').junctions[0].time.interp;
    app.setVal('j:1', 'time', null);
    const d = M.effective(app.model, 's1').junctions[0].time;
    ok('ba4ac5e-74 data of a child of its own stay whole after an opening: the base changing its interpolation and removing its data leave them',
      interp === 'step' && d && d.tables[0].v.join() === '200,350,350' && d.interp === 'step' && app.model.version === 2, `${interp} ${JSON.stringify(d)}`);
    const old = JSON.parse(JSON.stringify(app.model));
    old.version = 1;
    old.scenarios.list[1].overrides = { 'j:1|time': Object.assign(M.clone(M.effective(app.model, 's1').junctions[0].time), { interp: 'linear' }) };
    app.setVal('j:1', 'time', { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 3, 6], v: [200, 220, 220], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' });
    old.junctions[0].time = M.clone(app.model.junctions[0].time);
    app.loadModel(old, { fit: false });
    ok('ba4ac5e-74 a file of version 1 is still split on opening', Object.keys(app.model.scenarios.list[1].overrides).sort().join() === 'j:1|time.interp,j:1|time.tables', Object.keys(app.model.scenarios.list[1].overrides).join());
  }
  // item 76: a custom gas made from air in a child keeps the data of air while the base tries hydrogen and comes back
  {
    const m = fresh(M.newModel());
    air(m, 'adiabatic');
    J(m, 'pressure', 1, { P: q(300, 'kPa(a)'), ptype: 'stagnation' }); J(m, 'valve', 2, { lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 50 }); J(m, 'pressure', 3, { P: q(200, 'kPa(a)'), ptype: 'stagnation' });
    P(m, 1, 1, 2, 10, 0.1); P(m, 2, 2, 3, 10, 0.1); m.nextId = { p: 3, j: 4 };
    const f0 = flowOf(m, 'base');
    const lib = (id) => PA.fluids.gasById(id);
    inB(() => app.setVals('sys', [['fluidGas.gas', 'custom'], ['fluidGas.name', lib('air').label], ['fluidGas.MW', lib('air').MW], ['fluidGas.k', lib('air').k], ['fluidGas.mu', q(0.018133, 'cP')]], { own: true }));
    const h2 = PA.fluids.GASES.find((g) => /^H2$|hydrogen/i.test(g.id + ' ' + g.label)) || PA.fluids.GASES[1];
    app.setVal('sys', 'fluidGas.gas', h2.id);
    app.setVals('sys', [['fluidGas.gas', 'custom'], ['fluidGas.name', h2.label], ['fluidGas.MW', h2.MW], ['fluidGas.k', h2.k]]);
    app.setVal('sys', 'fluidGas.gas', 'air');
    reopen();
    const g = M.effective(app.model, 's1').system.fluidGas;
    ok('ba4ac5e-76 a custom air of a child keeps its molar mass and k while the base tries hydrogen (0.637224 kg/s)',
      g.MW === lib('air').MW && g.k === lib('air').k && Math.abs(flowOf(app.model, 's1') - f0) < 2e-6 && Math.abs(flowOf(app.model, 'base') - f0) < 1e-9, `${g.MW} ${g.k} ${f0} ${flowOf(app.model, 's1')}`);
  }
  // item 77: a table a child makes from its own section of 1 m² stays 10 m³ at 10 m when the base makes one of 10 m²
  {
    const m = tankLine();
    m.junctions[0].tank = Object.assign(PA.time.tanks.newTank(m.junctions[0]), { model: 'open', bottom: q(0, 'm'), height: q(10, 'm'), area: q(10, 'm²'), level: q(5, 'm') });
    inB(() => app.setVal('j:1', 'tank.area', q(1, 'm²')));
    app.setVal('j:1', 'tank.area', q(1, 'm²'));
    pick(render(1), 'f-j_1-tank_shape', 'table');
    pick(render(1), 'f-j_1-tank_shape', 'constant');
    app.setVal('j:1', 'tank.area', q(10, 'm²'));
    inB(() => pick(render(1), 'f-j_1-tank_shape', 'table'));
    pick(render(1), 'f-j_1-tank_shape', 'table');
    pick(render(1), 'f-j_1-tank_shape', 'constant');
    reopen();
    const tb = M.effective(app.model, 's1').junctions[0].tank.table;
    ok('ba4ac5e-77 the table a child made from its own section stays its own (10 m³ at 10 m)', tb && tb.V.join() === '0,10' && tb.h.join() === '0,10', JSON.stringify(tb));
  }
  // item 78: θ, WH and WB of a child stay together while the base spreads its rows otherwise
  {
    const m = fresh(liquid(M.newModel()));
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(150, 'kPa(a)') });
    J(m, 'pump', 2, { mode: 'controlFlow', setQ: q(0.15, 'm³/s'), curve: { x: [0, 0.1, 0.2], y: [70, 60, 30], xUnit: 'm³/s', yUnit: 'm', fit: '2' }, state: 'on', speed: 100, nPumps: 1 });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
    P(m, 1, 1, 2, 10, 0.3); P(m, 2, 2, 3, 500, 0.3); m.nextId = { p: 3, j: 4 };
    const th = [0, 10, 180, 190, 200, 360], wh = [-0.5, -0.4, 1.6, 1.4, 1.2, -0.5], wb = [0.6, 0.7, -0.8, -0.9, -1, 0.6];
    m.junctions[1].fourQuad = { use: true, ref: 'steady', theta: th.slice(), wh: wh.slice(), wb: wb.slice() };
    const edit = (rows) => { const host = div(); built.length = 0; pumpDef.surge(host, { key: 'j:2', j: M.getObj(app.eff(), 'j:2'), f: UI.forms, curveEditor: div }); built.find((b) => /fourQuad|four/.test(b.id || '') || b.ys2).onChange(rows); };
    inB(() => edit({ xs: th.slice(), ys: wh.map((x, i) => (th[i] === 180 ? 1.5 : x)), ys2: wb.slice() }));
    edit({ xs: [0, 10, 180, 190, 193, 200, 360], ys: [-0.5, -0.4, 1.6, 1.4, 1.34, 1.2, -0.5], ys2: [0.6, 0.7, -0.8, -0.9, -0.93, -1, 0.6] });
    reopen();
    const fq = M.effective(app.model, 's1').junctions[1].fourQuad;
    ok('ba4ac5e-78 the four-quadrant table of a child stays one table (its 1.5 at 180°) while the base spreads its rows otherwise',
      fq.theta.join() === th.join() && fq.wh[2] === 1.5 && fq.wb.join() === wb.join(), JSON.stringify(fq));
  }
  // block E, item 28: a controlled pump whose four-quadrant data take the best efficiency names where it comes from, and
  // shows its curve of shaft power when that is the source
  {
    const m = fresh(liquid(M.newModel()));
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(150, 'kPa(a)') });
    J(m, 'pump', 2, { mode: 'controlFlow', setQ: q(0.15, 'm³/s'), curve: { x: [0, 0.1, 0.2], y: [70, 60, 30], xUnit: 'm³/s', yUnit: 'm', fit: '2' }, state: 'on', speed: 100, nPumps: 1,
      fourQuad: { use: true, ref: 'bep', theta: [], wh: [], wb: [] } });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
    P(m, 1, 1, 2, 10, 0.3); P(m, 2, 2, 3, 500, 0.3); m.nextId = { p: 3, j: 4 };
    const look = () => {
      const hints = [], editors = [], h0 = UI.forms.hint;
      UI.forms.hint = (x) => { hints.push(x); return div(); };
      const host = div(); host.after = (n) => editors.push(n);
      try { pumpDef.surge(host, { key: 'j:2', j: M.getObj(app.eff(), 'j:2'), f: UI.forms, curveEditor: (k, p) => { const d = div(); d.path = p; return d; } }); } finally { UI.forms.hint = h0; }
      const buttons = []; const walk = (n) => n.children.forEach((c) => { if (c.tagName === 'BUTTON') buttons.push(c); walk(c); }); walk(host);
      return { hints: hints.join(' | '), power: editors.some((e) => e.path === 'power'), add: buttons.length };
    };
    const none = look();
    m.junctions[1].power = { x: [0, 0.1, 0.2], y: [60, 90, 110], xUnit: 'm³/s', yUnit: 'kW', fit: '2' };
    const power = look();
    m.junctions[1].eff = { x: [0.05, 0.1, 0.2], y: [60, 80, 70], xUnit: 'm³/s', fit: '2' };
    const eff = look();
    m.junctions[1].fourQuad.ref = 'steady';
    const steady = look();
    const tl = (k) => PA.i18n.t('surge.junction.pump.' + k);
    ok('ba4ac5e-28 a controlled pump at the best efficiency: without curves a button adds the power, with one its editor shows, with an efficiency the hint says so; on the steady reference nothing of it',
      none.hints.includes(tl('bepFromPower')) && none.add === 1 && !none.power && power.power && power.hints.includes(tl('bepFromPower')) && eff.hints.includes(tl('bepFromEff')) && !eff.power && eff.add === 0
        && !steady.hints.includes(tl('bepFromEff')) && !steady.hints.includes(tl('bepFromPower')) && !steady.power,
      JSON.stringify([none, power, eff, steady].map((x) => [x.power, x.add])));
  }
  // block E, items 60 and 62: a reversed pipe keeps the force set and the sensor at their physical point, and an undo
  // brings both back
  {
    const m = fresh(liquid(M.newModel()));
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(0.2, 'm³/s'), dir: 'out', surge: { use: true, what: 'Q', basis: 'relative', start: 'single', when: [{ q: 'pStag', obj: 'p:1', end: 'out', op: '<', value: q(1990, 'kPa(a)') }, { q: 'flowVol', obj: 'p:1', op: '<', value: q(0, 'm³/s') }], tables: [{ t: [0, 1], v: [100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' } });
    P(m, 1, 1, 2, 1200, 0.5); m.nextId = { p: 2, j: 3 };
    m.solution.surge = Object.assign(m.solution.surge || {}, { forces: [{ name: 'F', kind: 'segment', a: { pipe: 1, x: q(200, 'm') }, b: { pipe: 1, x: q(1.2, 'km') }, ambient: 'atm' }] });
    const before = JSON.stringify([m.solution.surge.forces, m.junctions[1].surge.when]);
    app.reversePipe(1);
    const f = app.model.solution.surge.forces[0], w = app.model.junctions[1].surge.when;
    const done = app.model.pipes[0].up === 2 && JSON.stringify(f.a.x) === JSON.stringify(q(1000, 'm')) && JSON.stringify(f.b.x) === JSON.stringify(q(0, 'km')) && w[0].end === 'in' && !('end' in w[1]);
    app.undo();
    ok('ba4ac5e-60/62 a reversal maps the force set (200 m → 1000 m, 1.2 km → 0 km) and the end of the sensor (out → in), the flow condition untouched; an undo brings them back',
      done && JSON.stringify([app.model.solution.surge.forces, app.model.junctions[1].surge.when]) === before && app.model.pipes[0].up === 1, JSON.stringify([f.a.x, f.b.x, w[0].end]));
  }
  const tick = (host, id, on) => { const c = find(host, id); c.checked = on; (c.listeners.change || []).forEach((fn) => fn()); };
  // item 71: a hidden column of temperatures follows a change of the basis and of the unit of the times
  {
    const gasLine = (mode) => {
      const m = fresh(M.newModel());
      air(m, mode);
      J(m, 'pressure', 1, { P: q(300, 'kPa(a)'), ptype: 'stagnation', gasT: q(100, '°C') }); J(m, 'valve', 2, { lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 50 }); J(m, 'pressure', 3, { P: q(200, 'kPa(a)'), ptype: 'stagnation' });
      P(m, 1, 1, 2, 10, 0.1); P(m, 2, 2, 3, 10, 0.1); m.nextId = { p: 3, j: 4 };
      Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(3, 's'), step: q(1, 's'), method: 'forward' });
      m.junctions[0].time = { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1, 3], v: [300, 300, 300], tUnit: 's', vUnit: 'kPa(a)', v2: [100, 300, 300], v2Unit: '°C' }], repeat: false, interp: 'step' };
      return m;
    };
    const at1 = () => { reopen(); const r = PA.time.run(M.effective(app.model, 'base')); return r.ok ? r.series.pipes[1].m[1] : NaN; };
    gasLine('adiabatic'); pick(render(1), 'td-1-basis', 'relative');
    const shown = at1();
    gasLine('isothermal'); pick(render(1), 'td-1-basis', 'relative'); app.setVal('sys', 'gasMode', 'adiabatic');
    const viaIso = at1(), isoT = app.model.junctions[0].time.tables[0];
    gasLine('adiabatic'); tick(render(1), 'td-1-second', false); pick(render(1), 'td-1-basis', 'relative'); tick(render(1), 'td-1-second', true);
    const viaOff = at1(), offT = app.model.junctions[0].time.tables[0];
    gasLine('adiabatic'); tick(render(1), 'td-1-second', false);
    const tUnit = (xs, u) => { render(1); built.find((b) => b.id === 'td-1-t0').onChange({ xs, ys: [300, 300, 300], ys2: undefined, xUnit: u, yUnit: 'kPa(a)' }); };
    tUnit([0, 1 / 60, 3 / 60], 'min'); tUnit([0, 1, 3], 's'); tick(render(1), 'td-1-second', true);
    const viaUnit = at1(), unitT = app.model.junctions[0].time.tables[0];
    ok('ba4ac5e-71 300 °C stays 573.15 K by every path: shown, hidden by the isothermal mode, switched off, and through a change of the unit of the times',
      Math.abs(shown - 0.455725) < 2e-6 && Math.abs(viaIso - shown) < 1e-9 && Math.abs(viaOff - shown) < 1e-9 && Math.abs(viaUnit - shown) < 1e-9
      && Math.abs(isoT.v2[1] - 153.597748895) < 1e-6 && isoT.v2Unit === '%' && Math.abs(offT.v2[1] - 153.597748895) < 1e-6 && unitT.v2.join() === '100,300,300' && unitT.v2Unit === '°C',
      `${shown} ${viaIso} ${viaOff} ${viaUnit} ${JSON.stringify(isoT)} ${JSON.stringify(offT)} ${JSON.stringify(unitT)}`);
  }
  // item 79: a child with tables of its own keeps its repetition and interpolation when the base chooses a trip
  {
    const m = fresh(liquid(M.newModel()));
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(150, 'kPa(a)') });
    J(m, 'pump', 2, { mode: 'curve', curve: { x: [0, 0.1, 0.2], y: [70, 60, 30], xUnit: 'm³/s', yUnit: 'm', fit: '2' }, state: 'on', speed: 100, nPumps: 1, rpm: q(1750, 'rpm'), inertia: q(10, 'kg·m²') });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
    P(m, 1, 1, 2, 10, 0.3); P(m, 2, 2, 3, 500, 0.3); m.nextId = { p: 3, j: 4 };
    for (const p of m.pipes) p.surge = { wave: 'given', a: q(1000, 'm/s') };
    m.solution.time.on = false;
    m.solution.surge = Object.assign(PA.surge.inputs.newControl(), { on: true });
    m.junctions[1].surge = { use: true, what: 'speed', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1, 2], v: [100, 100, 100], tUnit: 's', vUnit: '%' }], repeat: true, interp: 'linear' };
    app.surgeOn = () => true; app.timeOn = () => false;
    inB(() => { app.setVal('j:2', 'surge.tables', [{ t: [0, 1, 2], v: [100, 80, 100], tUnit: 's', vUnit: '%' }]); app.setVal('j:2', 'surge.interp', 'step'); });
    const before = JSON.stringify(M.effective(app.model, 's1').junctions[1].surge);
    pick(render(2), 'sd-2-what', 'trip');
    reopen();
    const d = M.effective(app.model, 's1').junctions[1].surge;
    app.surgeOn = () => false; app.timeOn = () => true;
    ok('ba4ac5e-79 a child with tables of its own keeps its speed, its repetition and its interpolation when the base chooses a trip',
      app.model.junctions[1].surge.what === 'trip' && d.what === 'speed' && d.repeat === true && d.interp === 'step' && d.tables[0].v.join() === '100,80,100' && M.validate(M.effective(app.model, 's1')).ok, before + ' → ' + JSON.stringify(d));
  }
  // items 80 and 81: the size and the roughness of a pipe of a child
  const pipeLine = () => {
    const m = fresh(liquid(M.newModel()));
    J(m, 'pressure', 1, { P: q(400, 'kPa(a)'), ptype: 'stagnation' }); J(m, 'pressure', 2, { P: q(200, 'kPa(a)'), ptype: 'stagnation' });
    const p = M.newPipe(1, 1, 2); p.length = q(500, 'm'); p.friction = { model: 'roughness', eps: q(0.046, 'mm'), rel: 0.0001, f: 0.02, C: 120 }; m.pipes.push(p);
    m.nextId = { p: 2, j: 3 };
    return m;
  };
  const bore = (sid) => M.getObj(M.effective(app.model, sid), 'p:1').geometry.d.value;
  {
    pipeLine();
    app.setVal('p:1', 'material.kind', 'ductile'); app.setVal('p:1', 'material.nps', '125');
    inB(() => { app.setVal('p:1', 'material.kind', 'hdpe'); app.setVal('p:1', 'material.nps', '125'); app.setVal('p:1', 'material.sch', '11'); });
    const was = bore('s1');
    app.setVal('p:1', 'material.nps', '150');
    reopen();
    const mat = M.getObj(M.effective(app.model, 's1'), 'p:1').material;
    pipeLine();
    app.setVal('p:1', 'material.kind', 'hdpe'); app.setVal('p:1', 'material.nps', '20');
    inB(() => { app.setVal('p:1', 'material.kind', 'steel'); app.setVal('p:1', 'material.nps', '20'); app.setVal('p:1', 'material.sch', '40'); });
    const was2 = bore('s1');
    app.setVal('p:1', 'material.nps', '125'); app.setVal('p:1', 'material.nps', '20');
    reopen();
    ok('ba4ac5e-80 a size chosen in a child from a catalogue of other sizes stays its own (polyethylene 125 under ductile iron DN 150, steel NPS 20 under polyethylene 20 mm)',
      mat.kind === 'hdpe' && mat.nps === '125' && Math.abs(was - 102.2) < 0.01 && Math.abs(bore('s1') - 477.82) < 0.01 && was2 === bore('s1'), `${was} ${JSON.stringify(mat)} ${was2} ${bore('s1')}`);
  }
  {
    pipeLine();
    app.setVal('p:1', 'friction.eps', q(0.8, 'mm'));
    inB(() => app.setVal('p:1', 'material.kind', 'hdpe'));
    app.setVal('p:1', 'friction.model', 'explicitF'); app.setVal('p:1', 'friction.f', 0.03); app.setVal('p:1', 'friction.model', 'roughness');
    inB(() => app.clearOv('p:1', 'material'));
    const fr = M.getObj(M.effective(app.model, 's1'), 'p:1').friction, own81 = Object.keys(app.model.scenarios.list[1].overrides).join();
    pipeLine();
    app.setVal('p:1', 'friction.eps', q(0.8, 'mm'));
    inB(() => { app.setVal('p:1', 'material.kind', 'hdpe'); app.setVal('p:1', 'friction.eps', q(0.01, 'mm')); app.clearOv('p:1', 'material'); });
    const typed = M.getObj(M.effective(app.model, 's1'), 'p:1').friction.eps.value;
    ok('ba4ac5e-81 the steel restored in a child takes back the inherited roughness of 0.8 mm whatever the inactive factor of the base; a roughness typed in the child stays',
      fr.eps.value === 0.8 && own81 === '' && typed === 0.01, `${JSON.stringify(fr)} [${own81}] ${typed}`);
  }
}

// Review of ba4ac5e (continuation), block B: a trip to relative and back, and a row added under a hidden column
console.log('\nReview of ba4ac5e: numbers that come back');
{
  const cB = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  cB.requestAnimationFrame = () => 0;
  const PB = cB.PumpIt, UI = PB.ui, M = PB.model, q = M.q;
  const built = [], sections = [];
  UI.dialogs = { toast() {}, modal() {}, confirmBox: (t, x, o, fn) => fn() };
  UI.canvas = { dropDraft() {}, fitSchematic() {} };
  UI.scene3d = { carryView() {}, ensureVisible() {} };
  UI.inspector = { addSection: (kind, fn) => sections.push(fn) };
  const div = () => new Node('div');
  UI.forms = { section: div, hint: div, chk: div, sel: div, qty: div, num: div, readout: div, idOf: (k, p) => k + '-' + p, unitOptions: () => '', wrap: (k, p, l, ctl) => { const d = div(); d.appendChild(ctl); return d; } };
  UI.pointTable = { build: (o) => { built.push(o); return div(); } };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), cB, { filename: f });
  run('src/ui/app/state.js');
  const app = PB.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/files.js');
  run('src/ui/time/data-section.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, recalc() {}, closeTransient() {}, okResults: () => null, timeOn: () => true, surgeOn: () => false });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  const find = (n, id) => (n.id === id ? n : n.children.reduce((o, c) => o || find(c, id), null));
  const pick = (host, id, v) => { const sel = find(host, id); sel.value = v; (sel.listeners.change || []).forEach((fn) => fn()); };
  const render = (id) => { const host = div(); built.length = 0; sections.forEach((fn) => fn(host, id)); return host; };
  const reopen = () => app.loadModel(JSON.parse(JSON.stringify(app.model)), { fit: false });
  const J = (m, type, id, props) => { m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(0, 'm') }, props)); };
  const P = (m, id, a, b) => { const p = M.newPipe(id, a, b); p.length = q(10, 'm'); p.geometry.d = q(100, 'mm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p); };
  const line = (gas) => {
    const m = M.newModel();
    m.system.fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
    m.system.patm = q(101.325, 'kPa(a)');
    if (gas) Object.assign(m.system, { regime: 'compressible', gasMode: gas, fluidGas: Object.assign(M.newGasFluid(), { gas: 'air', T: q(300, 'K'), Z: 1 }) });
    J(m, 'pressure', 1, { P: q(gas ? 300 : 200, 'kPa(a)'), ptype: 'stagnation' }); J(m, 'valve', 2, { lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 50 }); J(m, 'pressure', 3, { P: q(gas ? 200 : 150, 'kPa(a)'), ptype: 'stagnation' });
    P(m, 1, 1, 2); P(m, 2, 2, 3); m.nextId = { p: 3, j: 4 };
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(3, 's'), step: q(1, 's'), method: 'forward' });
    app.model = m; app.undoStack = []; app.redoStack = [];
    return m;
  };
  const series = () => { const r = PB.time.run(M.effective(app.model, 'base')); return r.ok && !r.stopped ? [...r.series.pipes[1].m] : []; };

  // item 70: a closure on 300 kPa(a) of a table that went to relative and back
  {
    const m = line(false);
    m.junctions[0].time = { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1, 3], v: [200, 300, 300], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    m.junctions[1].time = { use: true, what: 'open', basis: 'absolute', start: 'single', when: [{ q: 'pStag', obj: 'j:1', end: 'out', op: '>=', value: q(300, 'kPa(a)') }], tables: [{ t: [0, 3], v: [0, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' };
    const before = series().map((x) => +x.toFixed(5)).join();
    pick(render(1), 'td-1-basis', 'relative');
    pick(render(1), 'td-1-basis', 'absolute');
    reopen();
    const after = series().map((x) => +x.toFixed(5)).join();
    app.model.junctions[1].time.when[0].value = q(300001, 'Pa(a)');
    const above = series().map((x) => +x.toFixed(5)).join();
    ok('ba4ac5e-70 a table of 300 kPa(a) through relative and back still reaches a limit of 300 kPa(a) (closed at 2 s); 300 001 Pa(a) does not',
      before === '8.29887,14.37407,0,0' && after === before && above === '8.29887,14.37407,14.37407,14.37407', `${before} | ${after} | ${above}`);
  }
  // item 75: a row added and removed in the isothermal mode, under the hidden temperatures of a jump at 2 s
  {
    const m = line('adiabatic');
    m.junctions[0].gasT = q(100, '°C');
    m.junctions[0].time = { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 2, 2, 3], v: [300, 300, 300, 300], tUnit: 's', vUnit: 'kPa(a)', v2: [100, 100, 700, 700], v2Unit: '°C' }], repeat: false, interp: 'linear' };
    const f0 = series()[1];
    app.setVal('sys', 'gasMode', 'isothermal');
    render(1);
    built.find((b) => b.id === 'td-1-t0').onChange({ xs: [0, 2, 2, 3, 4], ys: [300, 300, 300, 300, 300], ys2: undefined, xUnit: 's', yUnit: 'kPa(a)' });
    app.setVal('sys', 'gasMode', 'adiabatic');
    reopen();
    const added = app.model.junctions[0].time.tables[0].v2.join(), fAdded = series()[1];
    app.setVal('sys', 'gasMode', 'isothermal');
    render(1);
    built.find((b) => b.id === 'td-1-t0').onChange({ xs: [0, 2, 2, 3], ys: [300, 300, 300, 300], ys2: undefined, xUnit: 's', yUnit: 'kPa(a)' });
    app.setVal('sys', 'gasMode', 'adiabatic');
    const removed = app.model.junctions[0].time.tables[0].v2.join();
    ok('ba4ac5e-75 a row added and removed under hidden temperatures keeps each row of the jump at 2 s its own (0.564801 kg/s at 1 s)',
      added === '100,100,700,700,700' && removed === '100,100,700,700' && Math.abs(f0 - 0.564801) < 2e-6 && Math.abs(fAdded - f0) < 1e-9, `${added} | ${removed} | ${f0} ${fAdded}`);
  }
}
// ------------------------------------------------------------ the TODO items of the interface (15 December 2026)
console.log('\nThe TODO items: the pump chart of a run that did not converge, the help of a Cv or a Kv');
{
  const cb = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P = cb.PumpIt, UI = P.ui, M = P.model;
  P.i18n.setLanguage('en');
  const app = P.app || (P.app = {});
  const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), cb, { filename: file });
  // the pump chart: an attempt stopped at 3 iterations is no operating point; 500 iterations again mark it
  let drawn = null, m = null, res = null;
  UI.lineChart = { lineChart: (o) => { drawn = o; return ''; } };
  Object.assign(app, {
    version: 1, prefs: {}, outUnit: (k, cat) => (cat === 'volFlow' ? 'm³/h' : 'm'), validation: () => ({ ok: true }),
    timeRun: () => null, currentResults: () => res, scenario: () => ({ id: 'base', name: 'Base' }),
    eff: () => M.effective(m, 'base'),
  });
  run('src/ui/charts/pump-chart.js');
  // (the run of the results stops at the limit; the samples of the system curve, of the model itself, converge)
  const draw = (iter) => {
    m = P.examples.get('pump').build(); app.version++;
    const e = M.effective(m, 'base'); e.solution.maxIter = iter;
    res = P.solver.run(e);
    drawn = null; const notes = new Node('p'); UI.pumpChart.render(new Node('div'), new Node('div'), notes);
    return { conv: res.converged, pts: drawn ? drawn.points.length : -1, notes: notes.html || '' };
  };
  const a = draw(500), b = draw(3), c = draw(500);
  ok('TODO the pump chart marks no operating point for a run that did not converge (500 → 3 → 500 iterations), and says why',
    a.conv && a.pts === 1 && b.conv === false && b.pts === 0 && /did not converge/.test(b.notes) && c.conv && c.pts === 1 && !/did not converge/.test(c.notes), `${a.pts} ${b.conv} ${b.pts} ${b.notes} | ${c.pts}`);

  // the help of a Cv or a Kv a valve turns into a K: the relation, then the laminar correction of the system and the mode;
  // a relief valve keeps the plain formula
  UI.junctionTypes = UI.junctionTypes || {};
  run('src/ui/junctions/shared.js');
  let sys = { laminarK: 'craneFt' }, gas = false;
  app.eff = () => ({ system: sys });
  const isC = M.isCompressible;
  M.isCompressible = () => gas;
  const field = () => { let info = null; const f = { sel: () => new Node('div'), num: (k, fld, label, o) => { if (fld === 'Kv') info = o.info; return new Node('div'); } }; UI.junctionTypes.shared.lossModelFields(new Node('div'), 'j:2', { type: 'valve', lossModel: 'Kv', Kv: 1 }, f); return info; };
  const crane = field(); sys = { laminarK: 'none' }; const none = field(); sys = { laminarK: 'pipeFt' }; gas = true; const pipeGas = field();
  M.isCompressible = isC;
  const relation = P.i18n.t('junctions.lossModel.KvHint');
  ok('TODO the help of a Kv gives the relation and what the active laminar correction and the mode do to it',
    crane.startsWith(relation) && /basic relation/.test(crane) && /Crane fT/.test(crane) && !/compressible/.test(crane)
    && /holds at any flow/.test(none) && !/Crane/.test(none) && /turbulent f of the pipe/.test(pipeGas) && /compressible mode/.test(pipeGas), `${crane} | ${none} | ${pipeGas}`);
  const relief = fs.readFileSync(path.join(ROOT, 'src/ui/junctions/relief-valve.js'), 'utf8');
  ok('TODO a relief valve, which uses the relation directly, keeps the plain formula', /info: t\('junctions\.lossModel\.KvHint'\)/.test(relief) && !/asKHint/.test(relief));
}
// ------------------------------------------------------------ the UX items of the TODO (15 December 2026)
console.log('\nThe UX items of the TODO: sorting, finding, a profile through a junction, the import report, the event log, the tabs');
{
  const cx = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js']);
  const P = cx.PumpIt, UI = P.ui, M = P.model;
  P.i18n.setLanguage('en');
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), cx, { filename: f });
  const app = P.app || (P.app = {});
  const m = P.examples.get('loop').build();
  const res = P.solver.run(M.effective(m, 'base'));
  Object.assign(app, { prefs: { colUnits: {} }, savePrefs() {}, outUnit: (k, cat) => P.units.list(cat)[0], eff: () => M.effective(m, 'base'), model: m, currentResults: () => res, timeRun: () => null, cursorIndex: () => 0 });
  UI.pipeLabels = { isCatalog: () => false, nominal: () => '', series: () => '' };
  UI.dialogs = { toast() {} };
  run('src/ui/common/download.js');
  ['src/ui/results/catalog.js', 'src/ui/results/column-setup.js', 'src/ui/results/columns.js', 'src/ui/results/export.js'].forEach(run);
  const C = UI.resultColumns, eff = M.effective(m, 'base');

  // the pipe table by its first numeric column: ascending, descending, then the order of the model; the copy and the
  // Excel sheet in the order shown
  const col = C.colsFor('pipes', res).find((c) => !c.t);
  const ids = () => C.sortedRows('pipes', res, eff).map((r) => r.id).join(',');
  const vals = () => C.sortedRows('pipes', res, eff).map((r) => C.number(col, r, C.ctxOf(res)));
  const model = ids();
  C.cycleSort('pipes', col.k);
  const up = vals(), upIds = ids();
  const tsvIds = UI.resultExport.tableTSV('pipes', res, eff).split('\n').slice(1).map((l) => l.split('\t')[0].replace(/^P/, '')).join(',');
  const sheetIds = UI.resultExport.sheet('pipes', res, eff).rows.map((r) => String(r[0]).replace(/^P/, '')).join(',');
  C.cycleSort('pipes', col.k);
  const down = vals();
  C.cycleSort('pipes', col.k);
  const back = ids();
  const sortedUp = up.every((x, i) => i === 0 || !(x < up[i - 1])), sortedDown = down.every((x, i) => i === 0 || !(x > down[i - 1]));
  ok('U20 a numeric column sorts a table ascending, descending, then back to the order of the model; the copy and the Excel sheet follow',
    sortedUp && sortedDown && upIds !== model && back === model && tsvIds === upIds && sheetIds === upIds, `${col.k}: ${model} → ${upIds} | ${tsvIds} | ${sheetIds} → ${back}`);

  // finding an object: by its ID, its number, its name without regard to case or accents, a part of its name
  run('src/ui/network/find.js');
  m.pipes[0].name = 'Linha de sucção';
  const S = (x) => UI.find.search(M.effective(m, 'base'), x).join(',');
  const p0 = 'p:' + m.pipes[0].id, j0 = m.junctions[0].id;
  ok('U22 a pipe or a junction is found by its ID, its number, its name or a part of it',
    S('P' + m.pipes[0].id) === p0 && S('j' + j0) === 'j:' + j0 && S(' p ' + m.pipes[0].id + ' ') === p0 && S('LINHA DE SUCCAO') === p0 && S('sucç') === p0 && S('nothing here') === ''
    && S(String(j0)).split(',').includes('j:' + j0), `${S('P' + m.pipes[0].id)} ${S('LINHA DE SUCCAO')} ${S(String(j0))}`);

  // a profile through a junction: two parallel branches 1-3-2 and 1-4-2, then 2-5
  UI.lineChart = { lineChart: () => '', valuesTable: () => '' };
  const doc0 = cx.document;
  cx.document = Object.assign({}, doc0, { addEventListener() {} });
  run('src/ui/charts/profile-chart.js');
  cx.document = doc0;
  const g = M.newModel();
  for (const id of [1, 2, 3, 4, 5]) g.junctions.push(M.newJunction('branch', id, id * 10, 0));
  [[1, 1, 3], [2, 3, 2], [3, 1, 4], [4, 4, 2], [5, 2, 5]].forEach(([id, a, b]) => g.pipes.push(M.newPipe(id, a, b)));
  const pt = (a, b, via) => { const r = UI.profileChart.pathThrough(g, a, b, via); return r ? r.map((x) => x.pipe.id).join('-') : 'none'; };
  ok('U21 a profile through J4 takes the branch of J4, through J3 that of J3; a junction beyond the end gives no path',
    pt(1, 5, 4) === '3-4-5' && pt(1, 5, 3) === '1-2-5' && pt(1, 5, null) === '1-2-5' && pt(1, 2, 5) === 'none', `${pt(1, 5, 4)} ${pt(1, 5, 3)} ${pt(1, 5, null)} ${pt(1, 2, 5)}`);

  // the import report: every object of a note, each a button that shows it on the drawing (a record not in the model
  // stays text)
  class El {
    constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.listeners = {}; this.textContent = ''; this.className = ''; }
    appendChild(c) { this.children.push(c); c.parent = this; return c; }
    append(...cs) { cs.forEach((c) => this.appendChild(c)); }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    closest(sel) { for (let n = this; n; n = n.parent) if (sel === '[data-goto]' && n.dataset && n.dataset.goto) return n; return null; }
  }
  cx.document = { createElement: (t) => new El(t), createTextNode: (s) => ({ text: s }) };
  let body = null, closed = 0;
  const went = [];
  UI.dialogs = { toast() {}, modal: (o) => { body = o.body; }, closeModal: () => { closed++; } };
  app.gotoKey = (k) => went.push(k);
  run('src/ui/app/import-report.js');
  const objs = m.pipes.map((p) => 'P' + p.id).concat(m.junctions.map((j) => 'J' + j.id), ['P999']);
  const imp = { noteText: P.importers.fth.noteText, LEVELS: P.importers.fth.LEVELS };
  UI.importReport.show('x.fth', { counts: { pipes: 1, junctions: 1, scenario: 'Base' }, notes: [{ level: 'info', key: 'aboveSurface', params: {}, objs }], stored: null }, null, imp);
  const all = (n, out = []) => { out.push(n); (n.children || []).forEach((c) => all(c, out)); return out; };
  const nodes = all(body);
  const buttons = nodes.filter((n) => n.tag === 'button' && n.dataset.goto);
  const text = nodes.map((n) => (n.text !== undefined ? n.text : n.tag === 'button' ? n.textContent : '')).join('');
  body.listeners.click[0]({ target: buttons[buttons.length - 1] });
  // the File menu offers the report again while the imported model is open, not once another one is
  const same = UI.importReport.has();
  app.modelGen = (app.modelGen || 0) + 1;
  const reopen = same && !UI.importReport.has() && UI.importReport.again() === false;
  ok('U23 the import report lists every object of a note (not 12 and "(+n)"), each one a button to the drawing; a record not in the model stays text',
    buttons.length === objs.length - 1 && !/\(\+\d+\)/.test(text) && text.includes('P999') && closed === 1 && went[0] === 'j:' + m.junctions[m.junctions.length - 1].id && reopen,
    `${buttons.length}/${objs.length} ${went.join(',')} ${text.slice(0, 120)}`);

  // the event log: the button takes the cursor to the recorded step of the event, selects its object, shows its results
  UI.timeFormat = { unitFor: () => 'h', clock: () => '00:00:00' };
  run('src/ui/time/results.js');
  let cursor = -1, tab = null;
  const went2 = [];
  Object.assign(app, { timeRun: () => ({ times: [0, 10, 20, 30], events: [{ t: 15, obj: 'p:' + m.pipes[0].id }, { t: 10 * (1 - 1e-12), obj: 'j:999' }] }), setCursor: (i) => { cursor = i; }, gotoKey: (k) => went2.push(k), setView: (v) => went2.push('view:' + v) });
  UI.inspector = { showTab: (k) => { tab = k; } };
  UI.timeResults.showEvent(0);
  const c0 = cursor;
  UI.timeResults.showEvent(1);
  ok('U19 an event of the log shows the network at its instant: the step at or after it, its object and its results',
    c0 === 2 && cursor === 1 && went2[0] === 'p:' + m.pipes[0].id && tab === 'results' && went2[1] === 'view:net' && UI.timeResults.stepOf([0, 10], 99) === 1, `${c0} ${cursor} ${went2.join(',')} ${tab}`);

  // the tabs: the arrows, Home and End, past a hidden tab and round the ends; the state for screen readers
  let shown = null, focused = null;
  const mk = (key, hidden = false) => ({ key, hidden, attrs: {}, tabIndex: 0, setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; }, focus() { focused = this.key; }, closest() { return this; } });
  const tabs = [mk('a'), mk('b'), mk('c', true), mk('d')];
  const list = { listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, querySelectorAll: () => tabs };
  UI.dom.markTabs(list, 'x', (b) => b.key === 'a');
  UI.dom.tabKeys(list, 'x', (b) => b.key, (k) => { shown = k; UI.dom.markTabs(list, 'x', (b) => b.key === k); });
  const key = (k, from) => { let prevented = false; list.listeners.keydown({ key: k, target: tabs.find((b) => b.key === from), preventDefault() { prevented = true; } }); return `${shown}/${focused}/${prevented}`; };
  const seq = [key('ArrowRight', 'a'), key('ArrowRight', 'b'), key('ArrowRight', 'd'), key('ArrowLeft', 'a'), key('Home', 'd'), key('End', 'a')];
  // the helpers of the page stay apart: $$ (all the matches) was once written over by $ (the first) in an edit
  ok('U24 the helpers of the page: $ the first match, $$ all of them', typeof UI.dom['$$'] === 'function' && UI.dom['$$'] !== UI.dom['$'] && /querySelectorAll/.test(String(UI.dom['$$'])));
  ok('U24 the arrows, Home and End run through the tabs, past a hidden one and round the ends, the selected tab alone in the order of the focus',
    seq.join(' ') === 'b/b/true d/d/true a/a/true d/d/true a/a/true d/d/true' && tabs[3].attrs['aria-selected'] === 'true' && tabs[3].tabIndex === 0 && tabs[0].tabIndex === -1 && tabs[0].attrs.role === 'tab', seq.join(' '));
}
// ------------------------------------------------------------ review of 3ceb0df: the interface
console.log('\nReview of 3ceb0df: tables, restores, a paste after a reversal, a converted value and a press');
{
  const c9 = loadContext(['src/ui/namespace.js', 'src/ui/common/format.js', 'src/ui/common/dom.js', 'src/ui/common/num-cell.js']);
  const P9 = c9.PumpIt, UI = P9.ui, M = P9.model, q = M.q;
  const sections = [], built = [];
  let confirmed = 0, answer = true;
  UI.dialogs = { toast() {}, modal() {}, confirmBox: (t, x, o, fn) => { confirmed++; if (answer) fn(); } };
  UI.canvas = { dropDraft() {} };
  UI.scene3d = { carryView() {}, ensureVisible() {}, elevationM: () => 0 };
  UI.inspector = { addSection: (kind, fn) => sections.push(fn) };
  const div = () => new Node('div');
  UI.forms = { section: div, hint: div, chk: div, sel: div, qty: div, num: div, readout: div, unitOptions: () => '', wrap: (k, p, l, ctl, opts) => { const d = div(); d.appendChild(ctl); d.opts = opts || {}; return d; } };
  UI.pointTable = { build: (o) => { built.push(o); return div(); } };
  UI.junctionTypes = { get: () => ({}) };
  c9.navigator = { clipboard: { writeText: () => ({ catch() {} }) } };
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c9, { filename: f });
  run('src/ui/app/state.js');
  const app = P9.app;
  run('src/ui/app/editing.js');
  run('src/ui/app/clipboard.js');
  run('src/ui/time/data-section.js');
  run('src/ui/surge/junction-section.js');
  run('src/ui/inspector/value-convert.js');
  Object.assign(app, { changed: () => { app.version++; }, pruneSelection() {}, renderAll() {}, save() {}, savePrefs() {}, recalc() {}, hitOf: (k) => ({ key: k }), okResults: () => null, timeOn: () => true, surgeOn: () => true, timeRun: () => null, surgeRun: () => null });
  app.eff = () => M.effective(app.model, app.model.scenarios.current);
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const find = (n, id) => (n.id === id ? n : n.children.reduce((o, c) => o || find(c, id), null));
  const render = (id) => { const host = div(); built.length = 0; sections.forEach((fn) => { try { fn(host, id); } catch (e) { host.err = e; } }); return host; };
  const pick = (id, v, jid) => { const sel = find(render(jid), id); sel.value = v; (sel.listeners.change || []).forEach((fn) => fn()); };
  const table = (id, jid) => { render(jid); return built.find((b) => b.id === id); };
  const restore = (id, jid) => find(render(jid), id).parent.opts.restore();
  const tick = (jid) => { const c = find(render(jid), `td-${jid}-second`); c.checked = !c.checked; (c.listeners.change || []).forEach((fn) => fn()); };
  const liquid = (m) => { m.system.fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') }; m.system.patm = q(101.325, 'kPa(a)'); };
  const air = (m, mode) => Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
  // J1 → 10 m → J2 (a valve: linear, Cv 100, 50 %, or a plain junction) → 10 m → J3
  const line = (j1, j2, P3, stop = 10) => {
    const m = M.newModel();
    liquid(m);
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(stop, 's'), step: q(1, 's'), method: 'forward' });
    m.junctions.push(Object.assign(M.newJunction(j1.type, 1, 0, 0), { elevation: q(0, 'm') }, j1));
    m.junctions.push(Object.assign(M.newJunction('valve', 2, 0, 0), { elevation: q(0, 'm'), lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 50 }, j2 || {}));
    m.junctions.push(Object.assign(M.newJunction('pressure', 3, 0, 0), { elevation: q(0, 'm'), P: q(P3, 'kPa(a)'), ptype: 'stagnation' }));
    for (const [id, a, b] of [[1, 1, 2], [2, 2, 3]]) { const p = M.newPipe(id, a, b); p.length = q(10, 'm'); p.geometry.d = q(0.1, 'm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p); }
    m.nextId = { p: 3, j: 4 };
    return m;
  };
  const P500 = { type: 'pressure', P: q(500, 'kPa(a)'), ptype: 'stagnation' };
  const flows = (sid = app.model.scenarios.current, f = 'm') => { const eff = M.effective(app.model, sid); if (!M.validate(eff).ok) return 'invalid'; return [...P9.time.run(eff).series.pipes[1][f]].map((x) => x.toFixed(9)).join(); };
  const data = (jid, sid = app.model.scenarios.current, path = 'time') => M.getObj(M.effective(app.model, sid), 'j:' + jid)[path];
  const start = (m) => { app.model = m; app.undoStack = []; app.redoStack = []; app.model.scenarios.current = 'base'; };
  const clock = (t, v) => ({ use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t, v, tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' });

  // item 17: a closure by the clock at 5 and 6 s, tried after an event: an opening typed and typed back, or the unit of
  // the times changed and back, and the clock again: 5 and 6 s, and the run of before
  const trial = (edits) => {
    start(line(P500, { time: clock([5, 6], [50, 0]) }, 400));
    const f0 = flows();
    pick('td-2-start', 'single', 2);
    edits.forEach((x) => table('td-2-t0', 2).onChange(Object.assign({ yUnit: '%' }, x)));
    pick('td-2-start', 'time', 2);
    return [data(2).tables[0].t.join(), flows() === f0 && f0 !== 'invalid'];
  };
  const typed = trial([{ xs: [0, 1], ys: [50, 10], xUnit: 's' }, { xs: [0, 1], ys: [50, 0], xUnit: 's' }]);
  const units = trial([{ xs: [0, 1 / 60], ys: [50, 0], xUnit: 'min' }, { xs: [0, 1], ys: [50, 0], xUnit: 's' }]);
  const plain = trial([]);
  ok('3ceb0df-17 a closure at 5 and 6 s tried after an event, an opening typed and back, the unit of the times to min and back, or no edit: by the clock again 5 and 6 s and the run of before (0 and 1 s, 11.736 L instead of 70.418 L)',
    [typed, units, plain].every(([t, same]) => t === '5,6' && same), JSON.stringify([typed, units, plain]));
  start(line(P500, { surge: clock([0.5, 0.6], [50, 0]) }, 400));
  pick('sd-2-start', 'single', 2);
  const sz = data(2, 'base', 'surge').tables[0].t.join();
  table('sd-2-t0', 2).onChange({ xs: [0, 0.1], ys: [50, 10], xUnit: 's', yUnit: '%' });
  table('sd-2-t0', 2).onChange({ xs: [0, 0.1], ys: [50, 0], xUnit: 's', yUnit: '%' });
  pick('sd-2-start', 'time', 2);
  const st = data(2, 'base', 'surge').tables[0].t.map((x) => +x.toFixed(12)).join();
  ok('3ceb0df-17 … and the table of the water hammer: 0.5 and 0.6 s again after an edit typed back', sz === '0,0.1' && st === '0.5,0.6', `${sz} → ${st}`);

  // item 20: a scenario with only its own opening (10 % at 6 s) follows the base to an event: 0 and 1 s, valid, the
  // opening held through the 10 s of the run; one undo puts 5 and 6 s back, a redo the event again
  start(line(P500, { time: clock([5, 6], [50, 0]) }, 400));
  const S = M.addScenario(app.model, 'base', 'S').id;
  M.setField(app.model, S, 'j:2', 'time.tables', [{ t: [5, 6], v: [50, 10], tUnit: 's', vUnit: '%' }]);
  const I = M.addScenario(app.model, 'base', 'I').id;
  M.setField(app.model, I, 'j:2', 'time.start', 'time', true);
  M.setField(app.model, I, 'j:2', 'time.tables', [{ t: [5, 6], v: [50, 20], tUnit: 's', vUnit: '%' }]);
  pick('td-2-start', 'single', 2);
  const child = data(2, S), held = flows(S, 'Q');
  const steady = (+held.split(',')[0]) * 1e3;
  const valid = (sid) => M.validate(M.effective(app.model, sid)).ok;
  const own = data(2, I);
  app.undo();
  const undone = data(2, S).tables[0].t.join();
  app.redo();
  ok('3ceb0df-20 the base to an event: the scenario with its own opening at 5 and 6 s takes 0 and 1 s (50 and 10 %), valid, its 11.7364 L/s held through the 10 s; one with its own start keeps 5 and 6 s; undo gives 5 and 6 s back, redo the event',
    child.start === 'single' && child.tables[0].t.join() === '0,1' && child.tables[0].v.join() === '50,10' && held !== 'invalid' && held.split(',').every((x) => x === held.split(',')[0]) && near(steady, 11.7364, 1e-4)
      && own.start === 'time' && own.tables[0].t.join() === '5,6' && undone === '5,6' && data(2, S).tables[0].t.join() === '0,1' && valid(S) && valid(I), `${JSON.stringify(child.tables)} ${steady} ${undone}`);
  start(line(P500, { time: clock([0, 1], [50, 0]) }, 400));
  const S2 = M.addScenario(app.model, 'base', 'S').id;
  M.setField(app.model, S2, 'j:2', 'time.tables', [{ t: [0, 1], v: [50, 10], tUnit: 's', vUnit: '%' }]);
  pick('td-2-start', 'dualSequential', 2);
  const two = data(2, S2);
  ok('3ceb0df-20 the base to two events in sequence: the scenario gets a second table from its own (one table for two events failed its checklist)',
    two.tables.length === 2 && two.tables[1].v.join() === '50,10' && valid(S2), JSON.stringify(two.tables));

  // item 26: a scenario that chose the level and typed 50 %: the dot of the quantity asks before it drops the numbers,
  // and then gives the surface pressure of the base at 100 %; cancelled, the level stays
  const tank = () => {
    const m = line({ type: 'reservoir', liquidElev: q(1, 'm'), surfP: q(500, 'kPa(a)') }, { open: 100 }, 400, 3);
    m.junctions[0].time = { use: true, what: 'surfP', basis: 'relative', start: 'time', when: [], tables: [{ t: [0, 1], v: [100, 100], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' };
    start(m);
    const sid = M.addScenario(app.model, 'base', 'S').id;
    app.model.scenarios.current = sid;
    pick('td-1-what', 'level', 1);
    table('td-1-t0', 1).onChange({ xs: [0, 1], ys: [100, 50], xUnit: 's', yUnit: '%' });
    return sid;
  };
  answer = false; confirmed = 0;
  let sid = tank();
  const typed50 = flows();
  confirmed = 0;
  restore('td-1-what', 1);
  const kept = [data(1).what, data(1).tables[0].v.join(), flows() === typed50, confirmed];
  answer = true; confirmed = 0;
  sid = tank();
  restore('td-1-what', 1);
  const back = [data(1).what, data(1).tables[0].v.join(), flows() === flows('base'), confirmed, M.isOverridden(app.model, sid, 'j:1', 'time.what')];
  ok('3ceb0df-26 the dot of the quantity of a scenario with a level of 50 % asks first: cancelled the level stays; confirmed the surface pressure at 100 % and the run of the base (500 and 250 kPa(a) reversed the flow)',
    kept.join('|') === 'level|100,50|true|1' && back.join('|') === 'surfP|100,100|true|1|false', `${kept} / ${back}`);

  // item 27: the dot of the basis converts the tables: 40 % of a steady opening of 50 % is an opening of 20 %
  const valve = (path) => {
    start(line(P500, { [path]: clock(path === 'time' ? [0, 1] : [0, 0.1], [50, 20]) }, 400, 3));
    const s = M.addScenario(app.model, 'base', 'S').id;
    app.model.scenarios.current = s;
    const pre = path === 'time' ? 'td' : 'sd';
    pick(`${pre}-2-basis`, 'relative', 2);
    const rel = data(2, s, path).tables[0].v.join();
    restore(`${pre}-2-basis`, 2);
    return [rel, data(2, s, path).basis, data(2, s, path).tables[0].v.map((x) => +x.toFixed(9)).join(), path === 'time' ? flows() === flows('base') : true];
  };
  const tv = valve('time'), sv = valve('surge');
  start(line(P500, { time: clock([0, 1], [50, 20]) }, 400, 3));
  const s27 = M.addScenario(app.model, 'base', 'S').id;
  app.model.scenarios.current = s27;
  pick('td-2-basis', 'relative', 2);
  table('td-2-t0', 2).onChange({ xs: [0, 1], ys: [100, 60], xUnit: 's', yUnit: '%' });
  restore('td-2-basis', 2);
  const own60 = data(2).tables[0].v.map((x) => +x.toFixed(9)).join();
  ok('3ceb0df-27 the dot of the basis back to absolute converts: 100 and 40 % are 50 and 20 % again, the run of the base (9.4655 L/s as openings of 40 %), in the water hammer too; 60 % typed is 30 %',
    tv.join('|') === '100,40|absolute|50,20|true' && sv.join('|') === '100,40|absolute|50,20|true' && own60 === '50,30', `${tv} / ${sv} / ${own60}`);

  // items 9 and 10: a temperature column switched off counts as typed, and a row removed takes its own value away
  const gasSource = (type, t, v, v2) => {
    const m = line(type === 'reservoir' ? { type, liquidElev: q(0, 'm'), surfP: q(300, 'kPa(a)') } : { type, P: q(300, 'kPa(a)'), ptype: 'stagnation' }, null, 200, 3);
    air(m, 'adiabatic');
    m.junctions[0].time = { use: true, what: type === 'reservoir' ? 'surfP' : 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t, v, tUnit: 's', vUnit: 'kPa(a)', v2, v2Unit: 'K' }], repeat: false, interp: 'step' };
    start(m);
  };
  gasSource('reservoir', [0, 1, 2, 3], [300, 300, 300, 300], [300, 300, 900, 900]);
  const g0 = flows();
  tick(1);
  answer = false; confirmed = 0;
  pick('td-1-what', 'level', 1);
  const asked = confirmed;
  tick(1);
  ok('3ceb0df-9 a quantity changed with the temperatures switched off asks first (they went without a word and 0.629907 kg/s at 2 s); cancelled, the column on again has 300, 300, 900 and 900 K and the run of before',
    asked === 1 && data(1).what === 'surfP' && (data(1).tables[0].v2 || []).join() === '300,300,900,900' && flows() === g0 && g0 !== 'invalid', `${asked} ${data(1).tables[0].v2}`);
  answer = true;
  const removal = (k, hidden) => {
    gasSource('pressure', [0, 2, 2, 3], [300, 310, 300, 300], [300, 300, 900, 900]);
    if (hidden) tick(1);
    const t = [0, 2, 2, 3].filter((_, r) => r !== k), v = [300, 310, 300, 300].filter((_, r) => r !== k), v2 = [300, 300, 900, 900].filter((_, r) => r !== k);
    table('td-1-t0', 1).onChange(Object.assign({ xs: t, ys: v, xUnit: 's', yUnit: 'kPa(a)', op: { removed: k } }, hidden ? {} : { ys2: v2, y2Unit: 'K' }));
    if (hidden) tick(1);
    return [data(1).tables[0].v2.join(), flows()];
  };
  const r1 = [removal(1, true), removal(1, false)], r2 = [removal(2, true), removal(2, false)];
  ok('3ceb0df-10 the row of 310 kPa(a) at 2 s removed with the temperatures off: 300, 900 and 900 K, as with them shown (300 K at 2 s before); the second row of 2 s removed: 300, 300 and 900 K',
    r1[0][0] === '300,900,900' && r1[0][0] === r1[1][0] && r1[0][1] === r1[1][1] && r2[0][0] === '300,300,900' && r2[0][0] === r2[1][0] && r2[0][1] === r2[1][1], JSON.stringify([r1.map((x) => x[0]), r2.map((x) => x[0])]));

  // item 22: a condition on the end of a pipe left out of a copy reads the same junction in the paste, however the pipe
  // was reversed between the copy and the paste
  const meter = () => {
    const m = M.newModel();
    liquid(m);
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(3, 's'), step: q(1, 's'), method: 'forward' });
    const J = (type, id, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(0, 'm') }, props));
    J('pressure', 1, { P: q(500, 'kPa(a)'), ptype: 'stagnation' }); J('pressure', 2, { P: q(300, 'kPa(a)'), ptype: 'stagnation' });
    J('pressure', 3, { P: q(500, 'kPa(a)'), ptype: 'stagnation' });
    J('flow', 4, { Q: q(10, 'L/s'), dir: 'out', time: { use: true, what: 'Q', basis: 'absolute', start: 'single', when: [{ q: 'pStag', obj: 'p:1', end: 'in', op: '>', value: q(400, 'kPa(a)') }], tables: [{ t: [0, 1], v: [10, 2], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' } });
    for (const [id, a, b] of [[1, 1, 2], [2, 3, 4]]) { const p = M.newPipe(id, a, b); p.length = q(100, 'm'); p.geometry.d = q(0.1, 'm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p); }
    m.nextId = { p: 3, j: 5 };
    start(m);
  };
  const atJ1 = (jid) => { const j = app.model.junctions.find((x) => x.id === jid), c = j.time.when[0], p = app.model.pipes.find((x) => x.id === 1); return c.obj === 'p:1' && (c.end === 'in' ? p.up : p.down) === 1; };
  const copyOf = () => app.model.junctions.find((j) => j.id > 4 && j.type === 'flow').id;
  meter(); app.selSet = new Set(['p:2']); app.copySelection(); app.reversePipe(1); app.paste();
  const a1 = [atJ1(4), atJ1(copyOf())];
  meter(); app.selSet = new Set(['p:2']); app.copySelection(); app.paste(); app.reversePipe(1);
  const a2 = [atJ1(4), atJ1(copyOf())];
  meter(); app.selSet = new Set(['p:2']); app.copySelection(); app.reversePipe(1); app.undo(); app.paste();
  const a3 = [atJ1(4), atJ1(copyOf())];
  ok('3ceb0df-22 a paste after P1 was reversed reads the end at J1 as the original does (it read J2, and drew 10 L/s instead of 2), and so a paste before the reversal and one after the reversal undone',
    [a1, a2, a3].every((x) => x.join() === 'true,true'), JSON.stringify([a1, a2, a3]));

  // item 28: a value converted is written with the digits that give it back: 300 kPa(a) to kgf/cm²(a) fires a limit of
  // 300 kPa(a) still
  const U = P9.units, x = UI.valueConvert.stored(U.fromSI(300000, 'kgf/cm²(a)', 'pressure'), 'kgf/cm²(a)', 300, 'kPa(a)', 'pressure', {});
  const back300 = U.toSI(x, 'kgf/cm²(a)', 'pressure');
  start(line({ type: 'pressure', P: q(x, 'kgf/cm²(a)'), ptype: 'stagnation' }, { time: { use: true, what: 'open', basis: 'absolute', start: 'single', when: [{ q: 'pStag', obj: 'j:1', end: 'out', op: '>=', value: q(300, 'kPa(a)') }], tables: [{ t: [0, 1], v: [50, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' } }, 200, 3));
  const fired = P9.time.run(app.eff()).events.filter((e) => e.key === 'core.time.log.table.started').length;
  app.model.junctions[0].P = q(299.999, 'kPa(a)');
  const notFired = P9.time.run(app.eff()).events.filter((e) => e.key === 'core.time.log.table.started').length;
  ok('3ceb0df-28 300 kPa(a) converted to kgf/cm²(a) is written so that it reads 300 kPa(a) again (3.05914863893 was 299 999.99999963 Pa) and the closure at 300 kPa(a) still fires; 1 Pa below it does not',
    x !== 3.05914863893 && Math.abs(back300 - 300000) <= 1e-9 && fired === 1 && notFired === 0, `${x} → ${back300} Pa, ${fired} ${notFired}`);
}
{
  // TODO c: a panel drawn again while one of its buttons is pressed (a calculation that ends meanwhile) waits for the
  // click, which then reaches the button; the click's own redraw goes at once
  const ls = {};
  const on = (k) => (t, fn) => (ls[k + t] = ls[k + t] || []).push(fn);
  const queue = [];
  const ctx = vm.createContext({ console, PumpIt: { ui: {} }, document: { addEventListener: on('d:'), activeElement: null, querySelectorAll: () => [] }, setTimeout: (fn) => queue.push(fn) });
  ctx.window = ctx; ctx.addEventListener = on('w:');
  const matches = (n, sel) => sel.split(',').some((s) => { const r = /^([a-z]+)(?:\[(\w+)(?:="([^"]*)")?\])?$/.exec(s.trim()); return !!r && n.tag === r[1] && (!r[2] || (r[3] === undefined ? n[r[2]] !== undefined : n[r[2]] === r[3])); });
  const node = (tag, parent, props = {}) => Object.assign({ tag, parent, contains(x) { for (let n = x; n; n = n.parent) if (n === this) return true; return false; },
    closest(sel) { for (let n = this; n; n = n.parent) if (matches(n, sel)) return n; return null; }, matches(sel) { return matches(this, sel); } }, props);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/ui/common/focus-keep.js'), 'utf8'), ctx, { filename: 'focus-keep.js' });
  const FK = ctx.PumpIt.ui.focusKeep;
  const fire = (k, e) => (ls[k] || []).forEach((fn) => fn(e));
  const drain = () => { while (queue.length) queue.shift()(); };
  const host = node('div', null), len = node('input', host, { type: 'text', id: 'f-p_2-length' }), rev = node('button', host), pane = node('div', host);
  let drawn = 0;
  const redraw = () => { drawn++; };
  // the length typed, then a press on "Reverse direction": the change of the field at the press, a run that ends during
  // the press, the click, the release
  fire('d:pointerdown', { target: rev });
  fire('d:change', { target: len });
  const atChange = FK.defer(host, redraw);
  fire('w:change', {});
  drain();
  const late = FK.defer(host, redraw);
  fire('d:click', { target: rev });
  const own = FK.defer(host, redraw);
  fire('d:pointerup', { target: rev });
  drain();
  const flushed = drawn;
  fire('d:pointerdown', { target: pane });
  const plain = FK.defer(host, redraw);
  fire('d:pointerup', { target: pane });
  drain();
  ok('TODO c a redraw of the panel during a press on its button waits for the click (the first click on "Reverse direction" after a length typed was lost), the redraw of the click goes at once, a press elsewhere waits for nothing',
    atChange === true && late === true && own === false && flushed === 1 && plain === false, `${atChange} ${late} ${own} ${flushed} ${plain}`);
}

console.log(`\n${pass} checks passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
