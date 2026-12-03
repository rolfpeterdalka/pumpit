// SVG line chart with "nice" axis steps, used by the pump and profile charts.
(function (root) {
  const PumpIt = root.PumpIt;
  const F = PumpIt.ui.format;
  const { t } = PumpIt.i18n;

  // a range that is not a positive number (all values equal, or a minimum above the maximum) gets a step of 1
  function niceStep(range, n = 6) {
    if (!(range > 0) || !Number.isFinite(range)) return 1;
    const raw = range / n;
    const p = 10 ** Math.floor(Math.log10(raw));
    const m = raw / p;
    return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
  }

  // the sample of a series in the legend: a short piece of its line, with its colour, width and dashes, and its marker
  // when it has one, so that a series can be told apart by its line alone (in grey, or for whoever does not see colour)
  function swatch(s) {
    const w = s.width || 2.4;
    const dash = s.dash ? ` stroke-dasharray="${s.dash}"` : '';
    const mark = s.marker ? `<circle cx="15" cy="6" r="3.2" style="fill:${s.color}"/>` : '';
    return `<svg class="swatch" viewBox="0 0 30 12" width="30" height="12" aria-hidden="true"><line x1="1" x2="29" y1="6" y2="6" style="stroke:${s.color}" stroke-width="${w}"${dash}/>${mark}</svg>`;
  }

  // the values of the series of a chart in a table that opens under it (a <details>, by keyboard as well): one row per
  // point, in the order drawn, with the name of its series, x and y in the units of the chart. Points at the same x
  // stay apart (a step at a junction); a point repeated exactly is shown once.
  // o = { summary, xHead, yHead, series, open (shown open), id (of the <details>) }
  function valuesTable(o) {
    const rows = [];
    for (const s of o.series) {
      if (!s.name) continue;
      let last = null;
      for (const p of s.pts) {
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
        if (last && last[0] === p[0] && last[1] === p[1]) continue;
        last = p;
        rows.push(`<tr><td class="txt">${F.esc(s.name)}</td><td class="num">${F.fmt(p[0], 5)}</td><td class="num">${F.fmt(p[1], 5)}</td></tr>`);
      }
    }
    if (!rows.length) return '';
    const head = `<tr><th class="txt">${F.esc(t('charts.values.series'))}</th><th>${F.esc(o.xHead)}</th><th>${F.esc(o.yHead)}</th></tr>`;
    return `<details class="chart-values"${o.id ? ` id="${o.id}"` : ''}${o.open ? ' open' : ''}><summary>${F.esc(o.summary)}</summary>`
      + `<div class="table-scroll"><table class="grid"><thead>${head}</thead><tbody>${rows.join('')}</tbody></table></div></details>`;
  }

  // generic line chart: o = { title, xLabel, yLabel, xMin, yMin, series: [{ name, pts, color, dash, width, marker }], points,
  // xTick (optional: the text of a tick of the x axis, from its value) }. xMin and yMin are values the axes always
  // include (the zero of the pump chart), not a floor: values below them extend the axis (review of c3b3ec4, TODO a).
  // A point without a value (NaN, a closed valve) breaks the line there, and a point with a value between two without
  // one is drawn as a dot (review of c3b3ec4, item B)
  function lineChart(o) {
    const W = 880, Hh = 400, L = 70, R = 24, T = 18, B = 52;
    const all = o.series.flatMap((s) => s.pts).concat((o.points || []).map((p) => [p.x, p.y])).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (!all.length) return `<div class="empty">${t('charts.noData')}</div>`;
    // the extremes by a loop: spreading a long series into Math.min overflows the stack (two series of a day at 1 s,
    // review of d581ce0)
    let x0 = Number.isFinite(o.xMin) ? o.xMin : Infinity, x1 = Number.isFinite(o.xMin) ? o.xMin : -Infinity;
    let y0 = Number.isFinite(o.yMin) ? o.yMin : Infinity, y1 = Number.isFinite(o.yMin) ? o.yMin : -Infinity;
    for (const p of all) {
      if (p[0] < x0) x0 = p[0];
      if (p[0] > x1) x1 = p[0];
      if (p[1] < y0) y0 = p[1];
      if (p[1] > y1) y1 = p[1];
    }
    // a range within the rounding of its values is a constant: a step below the spacing of the doubles would never move
    // the tick loop (a flat pressure of 1976.0432 ± 5e-13 hung the tab, review of d581ce0)
    const flat = (a, b) => !(b - a > 1e-9 * Math.max(Math.abs(a), Math.abs(b)));
    if (flat(x0, x1)) x1 = x0 + Math.max(1, Math.abs(x0) * 1e-6);
    if (flat(y0, y1)) { const m = (y0 + y1) / 2, h = Math.max(1, Math.abs(m) * 1e-6); y0 = m - h; y1 = m + h; }
    const xs = niceStep(x1 - x0), ys = niceStep(y1 - y0);
    x0 = Math.floor(x0 / xs) * xs; x1 = Math.ceil(x1 / xs) * xs;
    y0 = Math.floor(y0 / ys) * ys; y1 = Math.ceil(y1 / ys) * ys;
    const tick = (v, step) => { const d = Math.min(20, Math.max(0, -Math.floor(Math.log10(step) + 1e-9))); return F.fixed(+v.toFixed(d), d); };
    const X = (x) => L + ((x - x0) / (x1 - x0)) * (W - L - R);
    const Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (Hh - T - B);
    // the ticks of an axis by an integer index, never more than 100
    const ticks = (a, b, s) => {
      const n = Math.min(100, Math.max(0, Math.round((b - a) / s)));
      const out = [];
      for (let i = 0; i <= n; i++) out.push(i === n ? b : a + i * s);
      return out;
    };
    let g = '';
    for (const v of ticks(y0, y1, ys)) g += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${tick(v, ys)}</text>`;
    for (const v of ticks(x0, x1, xs)) g += `<line class="gridline" y1="${T}" y2="${Hh - B}" x1="${X(v)}" x2="${X(v)}" opacity=".5"/><text x="${X(v)}" y="${Hh - B + 17}" text-anchor="middle">${o.xTick ? F.esc(o.xTick(v)) : tick(v, xs)}</text>`;
    g += `<line class="axis" x1="${L}" x2="${W - R}" y1="${Hh - B}" y2="${Hh - B}"/><line class="axis" x1="${L}" x2="${L}" y1="${T}" y2="${Hh - B}"/>`;
    g += `<text class="axis-label" x="${(L + W - R) / 2}" y="${Hh - 10}" text-anchor="middle">${F.esc(o.xLabel)}</text>`;
    g += `<text class="axis-label" transform="translate(16 ${(T + Hh - B) / 2}) rotate(-90)" text-anchor="middle">${F.esc(o.yLabel)}</text>`;
    for (const s of o.series) {
      const ok = (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]);
      const pts = s.pts.filter(ok);
      if (!pts.length) continue;
      // the runs of points with a value, split where a point has none
      const runs = [[]];
      for (const p of s.pts) {
        if (ok(p)) runs[runs.length - 1].push(p);
        else if (runs[runs.length - 1].length) runs.push([]);
      }
      const lines = runs.filter((r) => r.length > 1);
      const d = lines.map((r) => r.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('')).join('');
      if (d) g += `<path d="${d}" fill="none" style="stroke:${s.color}" stroke-width="${s.width || 2.4}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''} stroke-linejoin="round"/>`;
      if (s.marker) g += pts.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3.2" style="fill:${s.color}"/>`).join('');
      else g += runs.filter((r) => r.length === 1).map(([p]) => `<circle class="lone" cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="${Math.max(2.4, (s.width || 2.4) * 1.1)}" style="fill:${s.color}"/>`).join('');
    }
    for (const p of o.points || []) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      g += `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="6" style="fill:var(--panel);stroke:${p.color}" stroke-width="2.6"/>`;
      if (p.label) g += `<text x="${X(p.x) + 10}" y="${Y(p.y) - 10}" style="fill:var(--ink);font-weight:500">${F.esc(p.label)}</text>`;
    }
    const legend = o.series.filter((s) => s.name).map((s) => `<span>${swatch(s)}${F.esc(s.name)}</span>`).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="${F.esc(o.title || t('charts.chart'))}">${g}</svg><div class="chart-legend">${legend}</div>`;
  }

  PumpIt.ui.lineChart = { niceStep, lineChart, swatch, valuesTable };
})(typeof window !== 'undefined' ? window : globalThis);
