// Inspector panel of a pipe, in two tabs (inspector.js): Properties, with what it still lacks, identification, the
// junctions of its ends, geometry, friction, fittings and closed state; Results, with its quick results.
(function (root) {
  const PumpIt = root.PumpIt;
  const D = PumpIt.data, M = PumpIt.model, UI = PumpIt.ui, I = UI.inspector;
  const F = UI.format;
  const { el, section, qty, num, sel, chk, text, readout, hint, wrap } = UI.forms;
  const app = PumpIt.app;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('inspector.pipe.' + key, params);

  I.panels.pipe = (host, id) => {
    const key = 'p:' + id;
    const p = app.effObj(key);
    if (!p) return I.panels.system(host);
    const h = I.head(host, tx('title'), 'P' + id, F.esc(UI.pipeLabels.ends(p)));
    const rev = el('button', { class: 'btn small', type: 'button' }, tx('reverse'));
    rev.addEventListener('click', () => app.reversePipe(id));
    h.querySelector('.meta').appendChild(rev);
    const pane = I.tabs(host);
    const props = pane.props;
    I.missingBox(props, key);
    quickResults(pane.results, id);

    const s0 = section(t('inspector.identification'));
    s0.appendChild(text(key, 'name', t('inspector.name')));
    props.appendChild(s0);
    props.appendChild(connections(id, p));

    const s1 = section(tx('geometry'));
    s1.appendChild(qty(key, 'length', tx('length'), 'length'));
    s1.appendChild(sel(key, 'material.kind', tx('material'), [['user', tx('userDefined')]].concat(D.PIPE_KINDS.map((k) => [k, tx('materials.' + k)])), { info: tx('materialInfo') }));
    const cat = D.PIPE_KINDS.includes(p.material.kind);
    if (cat) catalogFields(s1, key, p.material);
    s1.appendChild(sel(key, 'geometry.kind', tx('section'), ['circular', 'annulus', 'rectangular', 'noncircular'].map((g) => [g, tx('sections.' + g)]), { disabled: cat, derived: cat }));
    const g = p.geometry.kind;
    if (g === 'circular') s1.appendChild(qty(key, 'geometry.d', tx('innerDiameter'), 'length', { disabled: cat, derived: cat }));
    if (g === 'annulus') { s1.appendChild(qty(key, 'geometry.dOuter', tx('outerDiameter'), 'length')); s1.appendChild(qty(key, 'geometry.dInner', tx('innerDiameter'), 'length')); }
    if (g === 'rectangular') { s1.appendChild(qty(key, 'geometry.width', tx('width'), 'length')); s1.appendChild(qty(key, 'geometry.height', tx('height'), 'length')); }
    if (g === 'noncircular') { s1.appendChild(qty(key, 'geometry.area', tx('area'), 'area')); s1.appendChild(qty(key, 'geometry.perim', tx('perimeter'), 'length')); }
    s1.appendChild(num(key, 'idReduction', tx('idReduction'), { suffix: '%' }));
    s1.appendChild(num(key, 'nParallel', tx('nParallel'), { int: true }));
    const gm = I.pipeGeom(p);
    if (gm) s1.appendChild(readout(tx('hydraulicDiameter'), F.fmt(gm.Dh * 1000, 5) + ' mm'));
    props.appendChild(s1);

    const s2 = section(tx('friction'));
    // a model that is not one of the list (a file) shows as itself, chosen, so that it is seen and any choice writes
    const fm = p.friction && typeof p.friction === 'object' ? p.friction.model : undefined;
    const fmOpts = M.FRICTION_MODELS.map((m) => [m, tx('models.' + m)]);
    if (!M.FRICTION_MODELS.includes(fm)) fmOpts.unshift([String(fm), fm === undefined || fm === null || fm === '' ? tx('models.missing') : tx('models.unknown', { model: String(fm) })]);
    s2.appendChild(sel(key, 'friction.model', tx('model'), fmOpts));
    if (fm === 'roughness') {
      const preset = el('select', { class: 'unit', 'aria-label': tx('typicalRoughness'), id: 'rough-preset', title: tx('typicalValues') },
        `<option value="">${tx('typical')}</option>` + D.ROUGHNESS.map((r, i) => `<option value="${i}">${F.esc(r.name)} — ${F.fmt(r.mm, 2)} mm</option>`).join(''));
      preset.addEventListener('change', () => {
        if (preset.value === '') return;
        app.setVal(key, 'friction.eps', { value: D.ROUGHNESS[+preset.value].mm, unit: 'mm' });
      });
      s2.appendChild(qty(key, 'friction.eps', tx('roughness'), 'length'));
      const f2 = el('div', { class: 'field' });
      f2.innerHTML = `<label for="rough-preset">${tx('typicalValue')}</label>`;
      const c = el('div', { class: 'ctl' }); preset.classList.remove('unit'); c.appendChild(preset); f2.appendChild(c);
      s2.appendChild(f2);
    }
    if (fm === 'relRoughness') s2.appendChild(num(key, 'friction.rel', 'ε/D'));
    if (fm === 'explicitF') s2.appendChild(num(key, 'friction.f', tx('darcyF')));
    if (fm === 'hw') s2.appendChild(num(key, 'friction.C', tx('hwC'), { info: tx('hwHint') }));
    props.appendChild(s2);

    props.appendChild(UI.fittingsEditor.build(key, p, gm));

    const s4 = section(tx('special'));
    s4.appendChild(chk(key, 'closed', tx('closed')));
    props.appendChild(s4);
    return pane;
  };

  // The junctions of the two ends (docs/pipe-ends.md): choosing another one moves that end there, and the loose
  // option lets it go, next to the junction it leaves. The connections are the same in every scenario.
  function connections(id, p) {
    const s = section(tx('connections'));
    const js = [...app.model.junctions].sort((a, b) => a.id - b.id);
    const name = (j) => {
      const e = app.effObj('j:' + j.id) || j;
      return ['J' + j.id, M.JT[j.type] ? M.JT[j.type].label : j.type, e.name].filter(Boolean).join(' · ');
    };
    for (const end of M.PIPE_ENDS) {
      const cur = M.isLoose(p, end) ? null : p[end];
      const ctl = el('select', { id: 'pipe-end-' + end },
        `<option value=""${cur === null ? ' selected' : ''}>${F.esc(tx('loose'))}</option>`
        + js.map((j) => `<option value="${j.id}"${j.id === cur ? ' selected' : ''}>${F.esc(name(j))}</option>`).join(''));
      ctl.addEventListener('change', () => {
        if (ctl.value === '') app.disconnectEnd(id, end);
        else if (!app.connectEnd(id, end, Number(ctl.value))) I.render(); // refused: the choice goes back
      });
      s.appendChild(wrap(null, null, tx(end === 'up' ? 'startJunction' : 'endJunction'), ctl));
    }
    if (M.PIPE_ENDS.some((end) => M.isLoose(p, end))) s.appendChild(hint(tx('looseHint')));
    return s;
  }

  // a pipe of a catalogue: its nominal size, its grade when the catalogue has grades (the compound of HDPE, which sets
  // the nominal pressure of each series) and its series, with the outside diameter, the wall and the lining that the
  // standard gives them. The fields follow the kinds of size and series of the catalogue (pipe-library.js).
  function catalogFields(s, key, mat) {
    const L = UI.pipeLabels, kind = mat.kind, c = D.pipeCatalog(kind);
    s.appendChild(sel(key, 'material.nps', tx('sizes.' + c.system), D.pipeSizes(kind).map((n) => [n, L.size(kind, n)])));
    const grades = D.pipeGrades(kind);
    if (grades.length) s.appendChild(sel(key, 'material.grade', tx('grade'), grades.map((g) => [g, L.grade(g)])));
    // a series, with its nominal pressure in a catalogue with grades (SDR 11 · PN 16)
    const pn = (x) => D.pipePN(Object.assign({}, mat, { sch: x }));
    const seriesText = (x) => (grades.length ? L.series({ kind, sch: x }) + (Number.isFinite(pn(x)) ? ' · ' + L.pn(pn(x)) : '') : L.num(x));
    s.appendChild(sel(key, 'material.sch', tx('series.' + c.seriesKind), D.pipeSeries(kind, mat.nps).map((x) => [x, seriesText(x)])));
    const d = D.pipeDims(mat);
    if (!d) return;
    s.appendChild(readout(tx('outsideWall'), `${L.dim(d.od, c.digits.od)} × ${L.dim(d.wall, c.digits.wall)} mm`));
    if (d.lining) s.appendChild(readout(tx('lining'), `${L.num(d.lining)} mm`));
  }

  function quickResults(host, id) {
    const res = app.okResults();
    if (!res || !res.pipes[id]) return;
    const r = res.pipes[id];
    const s = section(t('inspector.result'));
    if (r.isolated) { s.appendChild(hint(tx('isolated'))); host.appendChild(s); return; }
    if (res.regime === 'compressible') { gasQuickResults(s, r, res); host.appendChild(s); return; }
    s.appendChild(readout(tx('quick.flow'), I.out(r.Q, 'volFlow')));
    s.appendChild(readout(tx('quick.velocity'), `${I.out(r.V, 'velocity')} · ${D.velocityBand(r.V)}`));
    s.appendChild(readout(tx('quick.reynolds'), `${F.fmt(r.Re, 4)} · ${F.fmt(r.f, 4)}`));
    s.appendChild(readout(tx('quick.staticInOut'), `${I.out(r.Pin, 'pressure')} / ${F.fmt(F.conv(r.Pout, 'pressure', app.outUnit('insp', 'pressure'), { patm: res.patm }))}`));
    s.appendChild(readout(tx('quick.dP0'), I.out(r.dP0, 'dp')));
    host.appendChild(s);
  }

  // a gas (R-25): mass and volume flows, and at both ends velocity, Mach number, static and stagnation pressures and the
  // temperature; the choking, when there is one
  function gasQuickResults(s, r, res) {
    const both = (a, b, cat) => `${I.out(a, cat)} / ${F.fmt(F.conv(b, cat, app.outUnit('insp', cat), { patm: res.patm }))}`;
    if (r.choked) s.appendChild(el('div', { class: 'missing' }, F.esc(tx(r.chokeIso ? 'quick.chokedIso' : 'quick.choked'))));
    s.appendChild(readout(tx('quick.massFlow'), I.out(r.m, 'massFlow')));
    s.appendChild(readout(tx('quick.gasFlow'), `${I.out(r.Q, 'volFlow')} · ${I.out(r.QN, 'normFlow')}`));
    s.appendChild(readout(tx('quick.velocityInOut'), both(Math.abs(r.Vin), Math.abs(r.Vout), 'velocity')));
    s.appendChild(readout(tx('quick.machInOut'), `${F.fmt(r.Min, 4)} / ${F.fmt(r.Mout, 4)}`));
    s.appendChild(readout(tx('quick.staticInOut'), both(r.Pin, r.Pout, 'pressure')));
    s.appendChild(readout(tx('quick.stagnationInOut'), both(r.P0in, r.P0out, 'pressure')));
    s.appendChild(readout(tx('quick.temperatureInOut'), both(r.Tin, r.Tout, 'temperature')));
    s.appendChild(readout(tx('quick.reynolds'), `${F.fmt(r.Re, 4)} · ${F.fmt(r.f, 4)}`));
  }
})(typeof window !== 'undefined' ? window : globalThis);
