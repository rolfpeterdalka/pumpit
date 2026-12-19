// Copy and paste (Ctrl+C / Ctrl+V). Copies the selected junctions, the end junctions of the selected pipes and
// the pipes between them, with the effective values of the current scenario; a selected pipe with a loose end goes
// with its loose spot (docs/pipe-ends.md). Each paste is shifted a little, and the conditions of the pasted junctions
// watch the copies of the objects they watched. The named events that the copied junctions start with ('combined'),
// and the events those lead to, go with the copy (review of c3b3ec4, item 2).
(function (root) {
  const PumpIt = root.PumpIt;
  const M = PumpIt.model;
  const app = PumpIt.app;
  const { toast } = PumpIt.ui.dialogs;
  const { t } = PumpIt.i18n;

  app.copySelection = () => {
    if (!app.selSet.size) { toast(t('app.clipboard.selectFirst')); return; }
    const eff = app.eff();
    const jIds = new Set([...app.selSet].filter((k) => k[0] === 'j').map((k) => Number(k.slice(2))));
    const picked = new Set([...app.selSet].filter((k) => k[0] === 'p').map((k) => Number(k.slice(2))));
    for (const p of eff.pipes) if (picked.has(p.id)) for (const end of M.PIPE_ENDS) if (!M.isLoose(p, end)) jIds.add(p[end]);
    const junctions = eff.junctions.filter((j) => jIds.has(j.id));
    const pipes = eff.pipes.filter((p) => M.PIPE_ENDS.every((end) => (M.isLoose(p, end) ? picked.has(p.id) : jIds.has(p[end]))));
    const events = namedOfCopy(eff, junctions);
    // gen: the model the copy comes from (app.modelGen), whose objects left out of the copy mean nothing in another one
    app.clipboard = { junctions: M.clone(junctions), pipes: M.clone(pipes), events: M.clone(events), pastes: 0, gen: app.modelGen };
    const inCopy = new Set(pipes.map((p) => p.id));
    for (const j of app.clipboard.junctions) for (const f of CONDITIONS) { const d = j[f]; if (d && typeof d === 'object' && Array.isArray(d.when)) d.when.forEach((c) => pinEnds(c, eff, inCopy)); }
    for (const e of app.clipboard.events) if (e && e.cond && typeof e.cond === 'object') pinEnds(e.cond, eff, inCopy);
    try { navigator.clipboard.writeText(JSON.stringify({ pumpit: 1, junctions, pipes, events })).catch(() => {}); } catch (e) { /* internal clipboard only */ }
    toast(t('app.clipboard.copied', { junctions: junctions.length, pipes: pipes.length }));
  };

  // The conditions of the time data and of the water hammer data of a pasted junction follow the objects they watch
  // when those were copied with it: P1 copied as P4 makes a condition on P1 watch P4. A condition on an object left out
  // of the copy keeps watching it, as it did in the model it came from. Pasted into another model (foreign), such a
  // condition loses its object: the same ID there is another object (review of b96997b, item 1), so the key is left
  // empty, the checklist asks for it, and lost(owner, key) tells the note of the paste.
  const CONDITIONS = ['time', 'surge'];
  function retarget(j, keyOf, lost) {
    for (const f of CONDITIONS) {
      const d = j[f];
      if (!d || typeof d !== 'object' || !Array.isArray(d.when)) continue;
      for (const c of d.when) if (c && typeof c === 'object') retargetCondition(c, keyOf, (key) => lost('j:' + j.id, key));
    }
  }
  function retargetCondition(c, keyOf, lost) {
    for (const [k, e] of SIDES) {
      const at = c[AT + e];
      delete c[AT + e];
      if (!(k in c)) continue;
      const from = c[k], to = keyOf(from);
      if (to === null) { lost(from); c[k] = ''; continue; }
      c[k] = to;
      // an end of a pipe left out of the copy: the end at the junction it read when it was copied (pinEnds), however
      // the pipe is drawn now; a pipe no longer at that junction loses the reference, which the checklist asks for
      if (to === from && Number.isFinite(at) && typeof from === 'string' && from.startsWith('p:')) {
        const p = app.model.pipes.find((x) => x.id === Number(from.slice(2)));
        const side = p && p.up === at ? 'in' : p && p.down === at ? 'out' : null;
        if (side) c[e] = side; else { lost(from); c[k] = ''; }
      }
    }
  }
  // The end of a pipe left out of the copy that a condition reads ('in' or 'out' of the drawing), pinned to the junction
  // there when it is copied: a reversal of that pipe before the paste moved the end of the original (reverseRefs) and
  // not that of the copy, which read the other end, 300 kPa(a) instead of 500, and drew five times its demand (item 22
  // of the review of 3ceb0df). A pipe of the copy keeps its own drawing, and its ends with it.
  const AT = '__pin_', SIDES = [['obj', 'end'], ['obj2', 'end2']];
  function pinEnds(c, eff, inCopy) {
    if (!c || typeof c !== 'object') return;
    for (const [k, e] of SIDES) {
      const key = c[k];
      if (typeof key !== 'string' || !key.startsWith('p:') || (c[e] !== 'in' && c[e] !== 'out')) continue;
      const id = Number(key.slice(2));
      if (inCopy.has(id)) continue;
      const p = eff.pipes.find((x) => x.id === id);
      const at = p ? (c[e] === 'in' ? p.up : p.down) : null;
      if (Number.isFinite(at)) c[AT + e] = at;
    }
  }
  // the key of an object in the pasted model: its copy, the same object in the same model, or null (another model)
  const keyMap = (jMap, pMap, foreign) => (key) => {
    if (typeof key !== 'string' || !key) return key;
    const id = Number(key.slice(2));
    if (key.startsWith('p:') && pMap.has(id)) return 'p:' + pMap.get(id);
    if (key.startsWith('j:') && jMap.has(id)) return 'j:' + jMap.get(id);
    return foreign ? null : key;
  };

  // the named events a set of junctions starts with, and every event those lead to, once each, in the order of the model
  const CONDITIONS_NAMED = ['time', 'surge'];
  const eventsOf = (m) => (Array.isArray(m.events) ? m.events : []);
  const findEvent = (m, name) => eventsOf(m).find((e) => e && e.name === name) || null;
  function namedOfCopy(eff, junctions) {
    const names = new Set();
    const add = (name) => {
      const e = findEvent(eff, name);
      if (!e || names.has(name)) return;
      names.add(name);
      if (Array.isArray(e.of)) e.of.forEach(add);
    };
    for (const j of junctions) for (const f of CONDITIONS_NAMED) {
      const d = j[f];
      // (an event kept while the junction starts by the clock for a while too: the copy came back to it and watched the
      // original line; item 16 of the review of ba4ac5e)
      if (d && typeof d === 'object' && typeof d.combined === 'string' && d.combined) add(d.combined);
    }
    return eventsOf(eff).filter((e) => names.has(e.name));
  }
  // a definition compared whatever the order of its keys and its name
  const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).join(',') + ']'
    : v && typeof v === 'object' ? '{' + Object.keys(v).filter((k) => k !== 'name').sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
      : JSON.stringify(v));
  // the copied events in the model: their conditions watch the copies of their objects, as the conditions of the
  // junctions do; an event of the model with the same name and the same definition is used as it is, a name the model
  // lacks is added, and a name the model gives to another definition is added under a free name, "Name (2)". Gives the
  // name of each copied event in the model, and the names added and renamed (for the note of the paste)
  function placeEvents(list, keyOf, lost) {
    const byName = new Map(list.map((e) => [e.name, e]));
    const names = new Map(), added = [], renamed = [];
    if (!Array.isArray(app.model.events)) app.model.events = [];
    const place = (name, path = new Set()) => {
      if (names.has(name)) return names.get(name);
      const e0 = byName.get(name);
      if (!e0 || path.has(name)) return name;
      path.add(name);
      const e = M.clone(e0);
      if (e.cond && typeof e.cond === 'object') retargetCondition(e.cond, keyOf, (key) => lost('"' + name + '"', key));
      if (Array.isArray(e.of)) e.of = e.of.map((n) => place(n, path));
      path.delete(name);
      const def = canon(e);
      let k = 1, out = name;
      for (;;) {
        out = k === 1 ? name : `${name} (${k})`;
        const there = findEvent(app.model, out);
        if (!there) { e.name = out; app.model.events.push(e); added.push(out); if (out !== name) renamed.push([name, out]); break; }
        if (canon(there) === def) break;
        k++;
      }
      names.set(name, out);
      return out;
    };
    list.forEach((e) => place(e.name));
    return { names, added, renamed };
  }

  app.paste = () => {
    const cb = app.clipboard;
    if (!cb || !(cb.junctions.length || cb.pipes.length)) { toast(t('app.clipboard.empty')); return; }
    app.pushUndo();
    cb.pastes++;
    const off = 40 * cb.pastes;
    const jMap = new Map(), pMap = new Map();
    for (const j of cb.junctions) jMap.set(j.id, app.model.nextId.j++);
    for (const p of cb.pipes) pMap.set(p.id, app.model.nextId.p++);
    const keyOf = keyMap(jMap, pMap, cb.gen !== app.modelGen);
    const lostBy = new Map();
    const lost = (owner, key) => { if (!lostBy.has(owner)) lostBy.set(owner, new Set()); lostBy.get(owner).add(key); };
    const placed = placeEvents(cb.events || [], keyOf, lost);
    const keys = [];
    for (const j0 of cb.junctions) {
      const j = M.clone(j0);
      j.id = jMap.get(j0.id); j.x += off; j.y += off;
      if (j.pipeK) j.pipeK = Object.fromEntries(Object.entries(j.pipeK).filter(([pid]) => pMap.has(Number(pid))).map(([pid, v]) => [pMap.get(Number(pid)), v]));
      retarget(j, keyOf, lost);
      for (const f of CONDITIONS_NAMED) {
        const d = j[f];
        if (d && typeof d === 'object' && typeof d.combined === 'string' && placed.names.has(d.combined)) d.combined = placed.names.get(d.combined);
      }
      app.model.junctions.push(j);
      keys.push('j:' + j.id);
    }
    for (const p0 of cb.pipes) {
      const p = M.clone(p0);
      p.id = pMap.get(p0.id);
      for (const end of M.PIPE_ENDS) p[end] = M.isLoose(p0, end) ? null : jMap.get(p0[end]); // its route follows the new ends
      if (p.loose) for (const s of Object.values(p.loose)) { s.x += off; s.y += off; }
      app.model.pipes.push(p);
      keys.push('p:' + p.id);
    }
    app.selSet = new Set(keys);
    app.sel = app.hitOf(keys[0]);
    app.changed();
    const moved = new Set(placed.renamed.map(([, b]) => b)), plain = placed.added.filter((n) => !moved.has(n));
    let note = '';
    if (plain.length) note += ' ' + t('app.clipboard.eventsAdded', { list: plain.map((n) => `"${n}"`).join(', ') });
    if (placed.renamed.length) note += ' ' + t('app.clipboard.eventsRenamed', { list: placed.renamed.map(([a, b]) => `"${a}" → "${b}"`).join(', ') });
    const label = (k) => (k.startsWith('p:') ? 'P' : k.startsWith('j:') ? 'J' : '') + k.slice(2);
    if (lostBy.size) note += ' ' + t('app.clipboard.linksLost', { list: [...lostBy].map(([o, ks]) => `${o.startsWith('"') ? o : label(o)} (${[...ks].map(label).join(', ')})`).join('; ') });
    toast(t('app.clipboard.pasted', { junctions: cb.junctions.length, pipes: cb.pipes.length }) + note);
  };
})(window);
