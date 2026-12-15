// Find an object on the drawing: a pipe or a junction by its ID (P12, J3, or the number alone when only one kind has it)
// or by its name, in the schematic and in 3D. The list under the field offers every object of the scenario shown; the one
// found is selected and brought into sight (app.gotoKey), as from a table or a warning.
(function (root) {
  const PumpIt = root.PumpIt;
  const UI = PumpIt.ui;
  const app = PumpIt.app;
  const { $ } = UI.dom;
  const F = UI.format;
  const { t } = PumpIt.i18n;
  const tx = (key, params) => t('network.find.' + key, params);

  // the objects of a model, with the text the list shows: "P12 name" or "J3 name"
  function entries(m) {
    const out = [];
    for (const p of m.pipes || []) out.push({ key: 'p:' + p.id, id: 'P' + p.id, name: p.name || '' });
    for (const j of m.junctions || []) out.push({ key: 'j:' + j.id, id: 'J' + j.id, name: j.name || '' });
    return out.map((e) => Object.assign(e, { text: e.name ? `${e.id} ${e.name}` : e.id }));
  }

  // what a text finds: an entry of the list as written, an ID (a letter and a number, or a number that only one kind
  // has), then a name (whole, then a part of it, without regard to case or accents). → { keys: [...] } in that order
  const fold = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  function search(m, text) {
    const q = fold(text);
    if (!q) return [];
    const all = entries(m);
    const exact = all.filter((e) => fold(e.text) === q);
    if (exact.length) return exact.map((e) => e.key);
    const id = q.match(/^([pj])\s*-?\s*(\d+)$/);
    if (id) return all.filter((e) => fold(e.id) === id[1] + id[2]).map((e) => e.key);
    if (/^\d+$/.test(q)) {
      const both = all.filter((e) => e.id.slice(1) === String(Number(q)));
      if (both.length) return both.map((e) => e.key);
    }
    const whole = all.filter((e) => e.name && fold(e.name) === q);
    if (whole.length) return whole.map((e) => e.key);
    return all.filter((e) => e.name && fold(e.name).includes(q)).map((e) => e.key);
  }

  // the list of the field: the objects of the scenario shown, written again when the field takes the focus
  function fill() {
    const dl = $('#find-list');
    if (!dl) return;
    dl.innerHTML = entries(app.eff()).map((e) => `<option value="${F.esc(e.text)}"></option>`).join('');
  }

  // the objects a text finds, in turn: Enter again on the same text goes to the next one
  let last = { text: null, keys: [], i: -1 };
  function go(text) {
    const msg = $('#find-msg');
    const keys = text === last.text ? last.keys : search(app.eff(), text);
    if (!keys.length) {
      last = { text: null, keys: [], i: -1 };
      if (msg) msg.textContent = tx('none', { text: String(text).trim() });
      return false;
    }
    const i = text === last.text ? (last.i + 1) % keys.length : 0;
    last = { text, keys, i };
    if (msg) msg.textContent = keys.length > 1 ? tx('many', { i: i + 1, n: keys.length }) : '';
    app.gotoKey(keys[i]);
    return true;
  }

  function bind() {
    const form = $('#find-obj'), input = $('#find-input');
    if (!form || !input) return;
    input.addEventListener('focus', fill);
    // a choice in the list goes there at once; a text typed goes at Enter
    input.addEventListener('input', (e) => {
      const msg = $('#find-msg');
      if (msg) msg.textContent = '';
      if (e.inputType === 'insertReplacementText' || !e.inputType) { const v = input.value; if (entries(app.eff()).some((x) => x.text === v)) go(v); }
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); go(input.value); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { input.value = ''; const msg = $('#find-msg'); if (msg) msg.textContent = ''; input.blur(); } });
  }

  PumpIt.ui.find = { bind, search, entries, go };
})(typeof window !== 'undefined' ? window : globalThis);
