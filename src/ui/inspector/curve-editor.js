// Curve editor (pump head, efficiency and NPSHR; generic component loss): table of points with units, fit
// type, and a small plot of the points against the fitted curve.
(function (root) {
  const PumpIt = root.PumpIt;
  const M = PumpIt.model, H = PumpIt.hyd, UI = PumpIt.ui;
  const F = UI.format;
  const Fm = UI.forms;
  const NC = UI.numCell;
  const { el, section, hint } = Fm;
  const app = PumpIt.app;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('inspector.curve.' + key, params);

  // o = { xCat, yCat ('head' | 'dp' | 'pct'), yName, min }
  function build(key, path, title, o) {
    Fm.remember(key, path, { label: title, curve: { xCat: o.xCat, yCat: o.yCat, yName: o.yName } });
    const s = section(title);
    const c0 = app.getVal(key, path) || { x: [], y: [], xUnit: 'm³/h', yUnit: o.yCat === 'head' ? 'm' : o.yCat === 'dp' ? 'bar' : '', fit: '2' };
    const c = M.clone(c0);
    if (!c.yUnit && o.yCat !== 'pct') c.yUnit = o.yCat === 'head' ? 'm' : 'bar';
    const save = () => app.setVal(key, path, c);
    const table = el('table', { class: 'mini-table' });
    const xu = el('select', { id: `cv-xu-${key}-${path}`, 'aria-label': tx('flowUnit'), style: 'min-height:24px;padding:1px 3px;font-size:11.5px' }, Fm.unitOptions(o.xCat, c.xUnit));
    xu.addEventListener('change', () => { c.xUnit = xu.value; save(); });
    let yu = null;
    if (o.yCat !== 'pct') {
      yu = el('select', { id: `cv-yu-${key}-${path}`, 'aria-label': tx('unit'), style: 'min-height:24px;padding:1px 3px;font-size:11.5px' }, Fm.unitOptions(o.yCat, c.yUnit));
      yu.addEventListener('change', () => { c.yUnit = yu.value; save(); });
    }
    const thead = el('thead');
    const hr = el('tr');
    const th1 = el('th', {}, tx('flow') + ' '); th1.appendChild(xu);
    const th2 = el('th', {}, F.esc(o.yName) + ' '); if (yu) th2.appendChild(yu);
    hr.append(th1, th2, el('th'));
    thead.appendChild(hr); table.appendChild(thead);
    const tb = el('tbody');
    // a text that is not a number stays in its cell, with its message under the table, and the curve keeps its point
    const errs = NC.errors();
    const unitOf = (u) => (u ? F.unit(u) : o.yCat === 'pct' ? '%' : '');
    c.x.forEach((xv, i) => {
      const tr = el('tr');
      const mk = (arr, aria, sfx) => {
        const x = sfx === 'x';
        const inp = NC.input({
          id: `cv-${key}-${path}-${sfx}-${i}`, aria, value: arr[i], errs,
          where: NC.where(NC.row(i + 1), x ? tx('flow') : o.yName, x ? F.unit(c.xUnit) : unitOf(c.yUnit)),
          // two points at the same flow: the row is marked, and a flow typed that another point has is not taken
          check: x ? (n) => (c.x.some((v, k) => k !== i && v === n) ? tx('duplicateFlow') : '') : undefined,
          markStored: x,
          onCommit: (n) => { arr[i] = n; save(); },
        });
        const td = el('td'); td.appendChild(inp); return td;
      };
      const x = el('button', { class: 'row-btn', type: 'button', 'aria-label': tx('removePoint') }, '×');
      x.addEventListener('click', () => { c.x.splice(i, 1); c.y.splice(i, 1); save(); });
      const tdx = el('td', { class: 'x' }); tdx.appendChild(x);
      tr.append(mk(c.x, tx('pointFlow', { n: i + 1 }), 'x'), mk(c.y, tx('pointValue', { name: o.yName, n: i + 1 }), 'y'), tdx);
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    s.append(table, errs);
    const row = el('div', { class: 'btn-row' });
    const add = el('button', { class: 'btn small', type: 'button' }, tx('addPoint'));
    add.addEventListener('click', () => {
      // the next flow is a quarter above the highest one, to four significant digits in any unit (a fixed count of
      // decimals turned a small flow into 0, the flow of another point), with the value of the point at that flow
      const n = c.x.length;
      const top = n ? Math.max(...c.x.filter(Number.isFinite)) : NaN;
      const iTop = c.x.indexOf(top);
      c.x.push(!n ? 0 : top > 0 ? +(top * 1.25).toPrecision(4) : 1);
      c.y.push(n ? c.y[iTop >= 0 ? iTop : n - 1] : 0);
      save();
    });
    const fit = el('select', { id: `cv-fit-${key}-${path}`, 'aria-label': tx('fitType') },
      [['1', tx('poly', { n: 1 })], ['2', tx('poly', { n: 2 })], ['3', tx('poly', { n: 3 })], ['4', tx('poly', { n: 4 })], ['xy', tx('linear')]]
        .map(([v, l]) => `<option value="${v}"${v === String(c.fit) ? ' selected' : ''}>${l}</option>`).join(''));
    fit.addEventListener('change', () => { c.fit = fit.value; save(); });
    row.append(add, fit);
    if (c.x.length) {
      const clr = el('button', { class: 'btn small', type: 'button' }, tx('clear'));
      clr.addEventListener('click', () => { c.x = []; c.y = []; save(); });
      row.appendChild(clr);
    }
    s.appendChild(row);
    if (c.x.length >= 1) {
      try {
        const cv = H.makeCurve(c.x, c.y, c.fit);
        s.appendChild(miniPlot(c, cv));
        if (cv.kind === 'poly') {
          // in Q itself when the points start near zero; otherwise in t = (Q − x0) / s, from −1 to 1 over the points
          // (the coefficients in Q of points far from zero are huge numbers that cancel, and 4 digits of them say nothing)
          const plain = Math.abs(cv.x0) <= 2 * cv.s, a = plain ? H.expand(cv.c, cv.x0, cv.s) : cv.c, x = plain ? 'Q' : 't';
          const terms = a.map((ai, i) => `${i === 0 ? '' : ai >= 0 ? ' + ' : ' − '}${F.fmt(i === 0 ? ai : Math.abs(ai), 4)}${i ? '·' + x + (i > 1 ? '<sup>' + i + '</sup>' : '') : ''}`).join('');
          s.appendChild(hint(plain ? tx('fit', { terms }) : tx('fitT', { terms, x0: F.fmt(cv.x0, 6), s: F.fmt(cv.s, 4) })));
        }
        if (o.yCat === 'pct') pctHints(s, c, cv);
      } catch (e) { s.appendChild(hint(F.esc(e.message))); }
    }
    return s;
  }

  // an efficiency curve: points outside 0 to 100 % (0 only at zero flow), or a fit that leaves the range between them
  function pctHints(s, c, cv) {
    const ptsOk = c.y.every((y, i) => Number.isFinite(y) && y <= 100 && (y > 0 || (y === 0 && c.x[i] === 0)));
    if (!ptsOk) { s.appendChild(hint(F.esc(tx('pctPoints')))); return; }
    const lo = Math.min(...c.x), hi = Math.max(...c.x);
    let worst = null;
    for (let i = 0; i <= 200; i++) {
      const x = lo + (hi - lo) * i / 200, y = H.evalCurve(cv, x);
      // zero flow may have no efficiency
      if (y > 100 + 1e-9 || (y <= 0 && x > 0)) { if (worst === null || Math.abs(y - 50) > Math.abs(worst - 50)) worst = y; }
    }
    if (worst !== null) s.appendChild(hint(F.esc(tx('pctFit', { v: F.fmt(worst, 4) }))));
  }

  // small plot of the points against the fitted curve
  function miniPlot(c, cv) {
    const W = 300, Hh = 130, pad = 26;
    const xs = c.x, ys = c.y;
    const xmax = Math.max(...xs, 1e-9) * 1.1;
    const samples = Array.from({ length: 41 }, (_, i) => { const x = (xmax * i) / 40; return [x, H.evalCurve(cv, x)]; });
    const allY = ys.concat(samples.map((p) => p[1])).filter(Number.isFinite);
    let ymin = Math.min(0, ...allY), ymax = Math.max(...allY, 1e-9);
    if (ymax === ymin) ymax = ymin + 1;
    const X = (x) => pad + (x / xmax) * (W - pad - 6);
    const Y = (y) => Hh - 16 - ((y - ymin) / (ymax - ymin)) * (Hh - 24);
    const path = samples.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(Math.max(ymin, Math.min(ymax, y))).toFixed(1)}`).join('');
    const pts = xs.map((x, i) => `<circle cx="${X(x)}" cy="${Y(ys[i])}" r="3" style="fill:var(--sel)"/>`).join('');
    const svg = `<svg viewBox="0 0 ${W} ${Hh}" width="100%" class="curve-chart" role="img" aria-label="${tx('plotAria')}">
      <line x1="${pad}" y1="${Y(0)}" x2="${W - 6}" y2="${Y(0)}" style="stroke:var(--line)"/>
      <line x1="${pad}" y1="6" x2="${pad}" y2="${Hh - 16}" style="stroke:var(--line)"/>
      <path d="${path}" fill="none" style="stroke:var(--accent)" stroke-width="2"/>${pts}
      <text x="${pad - 4}" y="12" text-anchor="end" style="font:10px var(--f-mono);fill:var(--ink-3)">${F.fmt(ymax, 3)}</text>
      <text x="${W - 6}" y="${Hh - 3}" text-anchor="end" style="font:10px var(--f-mono);fill:var(--ink-3)">${F.fmt(xmax, 3)}</text>
    </svg>`;
    return el('div', {}, svg);
  }

  PumpIt.ui.curveEditor = { build };
})(typeof window !== 'undefined' ? window : globalThis);
