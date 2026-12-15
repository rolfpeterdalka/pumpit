// Inspector panel of a junction, in two tabs (inspector.js): Properties, with what it still lacks, identification
// (name, type, elevation), the type's own form and sections (from its junction view) and, for single-node types, the
// per-pipe loss table; Results, with its quick results.
(function (root) {
  const PumpIt = root.PumpIt;
  const M = PumpIt.model, UI = PumpIt.ui, I = UI.inspector;
  const F = UI.format;
  const { el, section, qty, text, readout, hint } = UI.forms;
  const views = UI.junctionTypes;
  const app = PumpIt.app;
  const { t } = PumpIt.i18n;

  // the types the selector offers: those the page offers (a type of a module only with the module), and the current one
  // the types the model can take: those offered, and in the compressible mode those it calculates (a check valve is not
  // offered to a gas; review of ba4ac5e, TODO), with the current type always
  const TYPE_OPTIONS = (current, gas) => PumpIt.junctionTypes.list().filter((def) => def.type === current || ((!def.offered || def.offered()) && (!gas || def.gas))).map((def) => [def.type, def.label]);

  I.panels.junction = (host, id) => {
    const key = 'j:' + id;
    const j = app.effObj(key);
    if (!j) return I.panels.system(host);
    const def = M.JT[j.type];
    const v = views.get(j.type);
    const n = M.pipesAt(app.model, id).length;
    I.head(host, def.label, 'J' + id, t('inspector.junction.meta', { n, accepted: def.pipes[0] === def.pipes[1] ? def.pipes[0] : def.pipes[0] + '–' + def.pipes[1] }));
    const pane = I.tabs(host);
    const props = pane.props;
    I.missingBox(props, key);
    quickResults(pane.results, id, j);

    const s0 = section(t('inspector.identification'));
    s0.appendChild(text(key, 'name', t('inspector.name')));
    const ts = el('select', { id: 'jtype-' + id }, TYPE_OPTIONS(j.type, M.isCompressible(app.eff())).map(([val, l]) => `<option value="${val}"${val === j.type ? ' selected' : ''}>${F.esc(l)}</option>`).join(''));
    ts.addEventListener('change', () => app.changeType(id, ts.value));
    const tf = el('div', { class: 'field' }); tf.innerHTML = `<label for="jtype-${id}">${t('inspector.junction.type')}</label>`;
    const tc = el('div', { class: 'ctl' }); tc.appendChild(ts); tf.appendChild(tc);
    s0.appendChild(tf);
    s0.appendChild(qty(key, 'elevation', v.elevationLabel || t('inspector.junction.elevation'), 'length', { info: v.elevationInfo }));
    props.appendChild(s0);

    const s = section(t('inspector.junction.data'));
    const sys = app.eff().system;
    const ctx = { key, j, f: UI.forms, curveEditor: UI.curveEditor.build, gas: M.isCompressible(app.eff()), adiabatic: M.isCompressible(app.eff()) && sys.gasMode === 'adiabatic' };
    if (v.form) v.form(s, ctx);
    props.appendChild(s);
    for (const extra of v.sections ? v.sections(ctx) : []) props.appendChild(extra);
    if (def.multi && j.pipeK !== undefined) props.appendChild(UI.pipeLossesTable.build(key, j));
    return pane;
  };

  function quickResults(host, id, j) {
    const res = app.okResults();
    if (!res || !res.junctions[id]) return;
    const r = res.junctions[id];
    const v = views.get(j.type);
    const s = section(t('inspector.result'));
    const row = (label, value) => s.appendChild(readout(label, value));
    if (r.isolated) { s.appendChild(hint(t('inspector.junction.isolated'))); host.appendChild(s); return; }
    const gas = res.regime === 'compressible';
    // a flow as the regime shows it: the volume of a liquid, the mass of a gas
    const flow = (m) => (gas ? I.out(m, 'massFlow') : I.out(m / res.fluid.rho, 'volFlow'));
    if (gas && r.choked) s.appendChild(el('div', { class: 'missing' }, F.esc(t('inspector.junction.choked'))));
    if (M.JT[j.type].multi) {
      row(t('inspector.junction.stagnation'), I.out(r.P0in, 'pressure'));
      if (gas) {
        row(t('inspector.junction.static'), I.out(r.Pin, 'pressure'));
        row(t('inspector.junction.temperature'), `${I.out(r.T, 'temperature')} · T₀ ${F.fmt(F.conv(r.T0, 'temperature', app.outUnit('insp', 'temperature')))}`);
        row(t('inspector.junction.massThrough'), `${flow(r.m)} · ${I.out(r.Q, 'volFlow')}`);
      } else row(t('inspector.junction.flowThrough'), flow(r.m));
    } else {
      row(t('inspector.junction.flow'), gas ? `${flow(r.m)} · ${I.out(r.Q, 'volFlow')}` : I.out(r.Q, 'volFlow'));
      row(t('inspector.junction.p0InOut'), `${I.out(r.P0in, 'pressure')} / ${F.fmt(F.conv(r.P0out, 'pressure', app.outUnit('insp', 'pressure'), { patm: res.patm }))}`);
      row(v.pressureRise ? t('inspector.junction.pressureRise') : 'ΔP', I.out(v.pressureRise ? -r.dP : r.dP, 'dp'));
    }
    if (v.quickResults) v.quickResults(row, r, { id, j, res, out: I.out, flow, gas });
    const vr = res.valves[id];
    if (vr) row(t('inspector.junction.state'), vr.state);
    host.appendChild(s);
  }
})(typeof window !== 'undefined' ? window : globalThis);
