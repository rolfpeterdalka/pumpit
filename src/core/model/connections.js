// Ends of a pipe (decisions E-01 to E-07 of docs/pipe-ends.md). Each end of a pipe is connected to a junction or
// loose: pipe.up or pipe.down is then null. A loose end keeps the pipe with all its data while it waits for a
// junction, and the checklist holds the calculation until both ends are connected. Where a loose end lies is drawing
// data (pipe.loose, one of the LAYOUT_KEYS of layout.js): its place on the schematic (x, y) and its elevation in metres
// (z), the height at which the 3D view draws it.
(function (root) {
  const PumpIt = root.PumpIt;
  const M = PumpIt.model;
  const U = PumpIt.units;

  const PIPE_ENDS = Object.freeze(['up', 'down']);
  const otherEnd = (end) => (end === 'up' ? 'down' : 'up');
  // a loose end leaves its junction this far towards the other end of the pipe (schematic units: two grid cells), and
  // never more than half the way
  const LOOSE_GAP = 40;

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const isSpot = (s) => s !== null && typeof s === 'object' && isNum(s.x) && isNum(s.y) && isNum(s.z);
  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
  const spot = (x, y, z) => ({ x: round(x, 2), y: round(y, 2), z: round(z, 6) });

  const isLoose = (p, end) => p[end] === null || p[end] === undefined;
  // the junction of an end, or null (a loose end)
  const junctionOf = (m, p, end) => (isLoose(p, end) ? null : m.junctions.find((j) => j.id === p[end]) || null);

  // elevation in metres of a junction (0 while it is undefined)
  function elevationOf(j) {
    try {
      const z = U.toSI(Number(j.elevation.value), j.elevation.unit, 'length');
      return Number.isFinite(z) ? z : 0;
    } catch (e) { return 0; }
  }

  // where an end is on the schematic, { x, y }: its junction, or its loose spot (null when neither is known)
  function endPoint(m, p, end) {
    const j = junctionOf(m, p, end);
    if (j) return { x: j.x, y: j.y };
    const s = p.loose && p.loose[end];
    return isSpot(s) ? { x: s.x, y: s.y } : null;
  }

  // The spot where the end of p goes when it leaves its junction: towards the other end of the pipe, LOOSE_GAP away
  // (at most half the way), or to the right of the junction when the other end is on top of it; at the elevation of the
  // junction. elevOf(j) gives that elevation in metres (the current scenario's); by default the model's own.
  function spotNear(m, p, end, elevOf = elevationOf) {
    const j = junctionOf(m, p, end);
    if (!j) return null;
    const o = endPoint(m, p, otherEnd(end));
    const dx = o ? o.x - j.x : 0, dy = o ? o.y - j.y : 0, L = Math.hypot(dx, dy);
    if (L < 1e-6) return spot(j.x + LOOSE_GAP, j.y, elevOf(j));
    const k = Math.min(LOOSE_GAP, L / 2) / L;
    return spot(j.x + dx * k, j.y + dy * k, elevOf(j));
  }

  // The end of p left loose at the spot s ({ x, y, z }). The pipe keeps everything else.
  function loosenEnd(p, end, s) {
    p[end] = null;
    p.loose = Object.assign({}, p.loose, { [end]: spot(s.x, s.y, s.z) });
  }

  // The end of p connected to the junction jid; false when that cannot be (a junction that is not in the model, or the
  // junction of the other end: a pipe joins two different junctions).
  function connectEnd(m, p, end, jid) {
    if (!m.junctions.some((j) => j.id === jid) || p[otherEnd(end)] === jid) return false;
    p[end] = jid;
    if (p.loose) {
      delete p.loose[end];
      if (!Object.keys(p.loose).length) delete p.loose;
    }
    return true;
  }

  // the two ends exchanged, with their loose spots (a reversed pipe)
  function swapEnds(p) {
    [p.up, p.down] = [p.down, p.up];
    if (!p.loose) return;
    const { up, down } = p.loose;
    p.loose = {};
    if (up) p.loose.down = up;
    if (down) p.loose.up = down;
  }

  // The references to the ends of a pipe just reversed keep their physical point: a condition that reads the pressure
  // or the grade line at one of its ends takes the other end, and a force set of the water hammer takes its distance
  // from the new up end, L − x with the length of the pipe in the scenario of the set; quantities with a sense (flows,
  // velocities) keep theirs. In the base, in the overrides of the scenarios and in the named events. → how many moved.
  // (The reversal moved a force from the discharge to the reservoir, 466 kN of swing read as 16 N, item 60 of the review
  // of ba4ac5e, and a sensor of pressure to the other end, which cancelled a closure and hid a peak of 1.2 MPa, item 62)
  const END_READS = new Set(['pStatic', 'pStag', 'hgl', 'egl']);
  const swapSide = (e) => (e === 'in' ? 'out' : e === 'out' ? 'in' : e);
  function reverseRefs(m, pid) {
    const key = 'p:' + pid;
    let n = 0;
    const reads = (c, side) => !!c && typeof c === 'object' && END_READS.has(c.q) && c[side === 'end' ? 'obj' : 'obj2'] === key;
    const cond = (c) => {
      for (const side of ['end', 'end2']) if (reads(c, side) && (c[side] === 'in' || c[side] === 'out')) { c[side] = swapSide(c[side]); n++; }
    };
    const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { cond(v); for (const k of Object.keys(v)) walk(v[k]); } };
    // a distance along the pipe, mirrored on its length (SI) in the unit it was given
    const mirrored = (x, L) => {
      if (!(x && typeof x === 'object' && Number.isFinite(x.value) && U.has('length', x.unit) && L > 0)) return x;
      const Lu = U.fromSI(L, x.unit, 'length'), v = Lu - x.value;
      return { value: Math.abs(v) <= 1e-12 * Lu ? 0 : +v.toPrecision(14), unit: x.unit };
    };
    const mirror = (x, L) => { const y = mirrored(x, L); if (y !== x) n++; return y; };
    const point = (o, L) => { if (o && typeof o === 'object' && o.pipe === pid && 'x' in o) o.x = mirror(o.x, L); };
    // the end that discharges of an exit whose pipe B is the one reversed, when the set fixes it: the other end of the
    // drawing is the same physical end (the discharge moved to the junction behind it, and no path reached it; item 15
    // of the review of 3ceb0df)
    const flip = (d) => (d === 'up' ? 'down' : d === 'down' ? 'up' : d);
    const exitOn = (fs) => !!fs && fs.kind === 'exit' && !!fs.b && fs.b.pipe === pid;
    const sets = (v, L) => {
      for (const fs of Array.isArray(v) ? v : []) {
        if (!fs || typeof fs !== 'object') continue;
        point(fs.a, L); point(fs.b, L);
        if (exitOn(fs) && (fs.discharge === 'up' || fs.discharge === 'down')) { fs.discharge = flip(fs.discharge); n++; }
      }
    };
    const lengthIn = (eff) => {
      const p = eff.pipes.find((x) => x.id === pid);
      return p && p.length && Number.isFinite(p.length.value) && U.has('length', p.length.unit) ? U.toSI(p.length.value, p.length.unit, 'length') : NaN;
    };
    // the scenarios first, read against the model as it is (their lengths, and the objects of the conditions and sets
    // whose single fields they change)
    const scen = m.scenarios && Array.isArray(m.scenarios.list) ? m.scenarios.list : [];
    // the force sets of each scenario as it reads them before the reversal: a scenario that changes the length of the
    // pipe but takes its sets from its parent took the distance its parent mirrored on its own length (0 m of 150 m went
    // to 100 m, 50 m from J1; item 14 of the review of 3ceb0df)
    const forcesOf = (sid) => {
      const e = M.effective(m, sid), fsl = e.solution && e.solution.surge && Array.isArray(e.solution.surge.forces) ? e.solution.surge.forces : [];
      return { L: lengthIn(e), sets: fsl };
    };
    const before = new Map(scen.filter((sc) => sc && sc.id !== 'base').map((sc) => [sc.id, M.clone(forcesOf(sc.id))]));
    for (const sc of scen) {
      if (!sc || !sc.overrides || typeof sc.overrides !== 'object') continue;
      let eff = null;
      const effOf = () => eff || (eff = M.effective(m, sc.id));
      for (const k of Object.keys(sc.overrides)) {
        const [objKey, path] = k.split('|');
        const v = sc.overrides[k];
        if (objKey.startsWith('j:') && /^(time|surge)(\.|$)/.test(path)) {
          const leaf = path.match(/^(.*)\.(end2?)$/);
          if (leaf) {
            const j = M.getObj(effOf(), objKey), c = j ? M.getPath(j, leaf[1]) : null;
            if (reads(c, leaf[2]) && (v === 'in' || v === 'out')) { sc.overrides[k] = swapSide(v); n++; }
          } else walk(v);
        } else if (objKey === 'sol' && /^surge(\.forces|$)/.test(path)) {
          const L = lengthIn(effOf());
          if (path === 'surge') sets(v && v.forces, L);
          else if (path === 'surge.forces') sets(v, L);
          else if (/^surge\.forces\.\d+$/.test(path)) sets([v], L);
          else if (/^surge\.forces\.\d+\.[ab]$/.test(path)) point(v, L);
          else if (/^surge\.forces\.\d+\.[ab]\.x$/.test(path)) {
            const o = M.getPath(effOf().solution, path.slice(0, -2));
            if (o && o.pipe === pid) sc.overrides[k] = mirror(v, L);
          } else if (/^surge\.forces\.\d+\.discharge$/.test(path)) {
            const fs = M.getPath(effOf().solution, path.slice(0, -'.discharge'.length));
            if (exitOn(fs) && (v === 'up' || v === 'down')) { sc.overrides[k] = flip(v); n++; }
          }
        }
      }
    }
    for (const j of m.junctions) { walk(j.time); walk(j.surge); }
    walk(m.events);
    if (m.solution && m.solution.surge) sets(m.solution.surge.forces, lengthIn(m));
    // then each scenario, parents before children, reads what it should: L − x on its own length and the other end that
    // discharges; one that reads otherwise (it takes them from its parent) gets that single field, the rest still taken
    const order = [];
    const down = (id) => scen.filter((sc) => sc && sc.parent === id && sc.id !== 'base').forEach((sc) => { order.push(sc); down(sc.id); });
    down('base');
    for (const sc of order) {
      const was = before.get(sc.id);
      if (!was || !sc.overrides || typeof sc.overrides !== 'object') continue;
      const now = forcesOf(sc.id);
      was.sets.forEach((fs, i) => {
        const f2 = now.sets[i];
        if (!fs || typeof fs !== 'object' || !f2) return;
        for (const end of ['a', 'b']) {
          const o = fs[end], o2 = f2[end];
          if (!(o && o.pipe === pid && o2 && o2.pipe === pid && o.x && o2.x && Number.isFinite(o.x.value) && Number.isFinite(o2.x.value) && U.has('length', o.x.unit) && U.has('length', o2.x.unit))) continue;
          const want = mirrored(o.x, now.L);
          if (Math.abs(U.toSI(o2.x.value, o2.x.unit, 'length') - U.toSI(want.value, want.unit, 'length')) > 1e-9 * Math.max(1, now.L)) {
            sc.overrides['sol|surge.forces.' + i + '.' + end + '.x'] = want;
            n++;
          }
        }
        if (exitOn(fs) && exitOn(f2) && (fs.discharge === 'up' || fs.discharge === 'down') && f2.discharge !== flip(fs.discharge)) {
          sc.overrides['sol|surge.forces.' + i + '.discharge'] = flip(fs.discharge);
          n++;
        }
      });
    }
    return n;
  }

  // Ends of a loaded model: an end tied to a junction that is not in the model becomes loose, and every loose end gets
  // a spot (the one it had, or one next to the other end); the spots of connected ends are dropped.
  function normalizeEnds(m) {
    const ids = new Set(m.junctions.map((j) => j.id));
    for (const p of m.pipes) {
      const had = p.loose && typeof p.loose === 'object' ? p.loose : {};
      delete p.loose;
      for (const end of PIPE_ENDS) if (isLoose(p, end) || !ids.has(p[end])) p[end] = null;
      for (const end of PIPE_ENDS) {
        if (p[end] !== null) continue;
        if (isSpot(had[end])) { loosenEnd(p, end, had[end]); continue; }
        const o = p[otherEnd(end)] !== null ? junctionOf(m, p, otherEnd(end)) : null;
        const os = o ? { x: o.x, y: o.y, z: elevationOf(o) } : (p.loose && p.loose[otherEnd(end)]) || (isSpot(had[otherEnd(end)]) ? had[otherEnd(end)] : null);
        loosenEnd(p, end, os ? { x: os.x + 3 * LOOSE_GAP / 2, y: os.y, z: os.z } : { x: end === 'up' ? 0 : 3 * LOOSE_GAP / 2, y: 0, z: 0 });
      }
    }
    return m;
  }

  // the ids of a loaded model: whole numbers for its junctions and pipes (an end that names no junction is made loose
  // above), short words for its scenarios. The interface writes ids into the page and reads them back, so a file with
  // anything else is not a model.
  const isId = (x) => Number.isInteger(x) && x > 0;
  const isScenarioId = (x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
  function idsWellFormed(m) {
    const scenarios = m.scenarios && Array.isArray(m.scenarios.list) ? m.scenarios.list : [];
    return m.junctions.every((j) => !!j && isId(j.id)) && m.pipes.every((p) => !!p && isId(p.id))
      && scenarios.every((s) => !!s && isScenarioId(s.id) && (s.parent == null || isScenarioId(s.parent)));
  }

  // the ids that appear more than once in a collection of a model: [{ what: 'pipe' | 'junction' | 'scenario', id }], each
  // repeated id once, in the order of the file. The editor, the checklist and the calculation find objects by their id,
  // so two objects with one id would be read as one (only a file edited by hand can have them)
  function duplicateIds(m) {
    const out = [];
    const scan = (what, arr) => {
      const seen = new Set(), told = new Set();
      for (const o of Array.isArray(arr) ? arr : []) {
        if (!o) continue;
        if (seen.has(o.id) && !told.has(o.id)) { told.add(o.id); out.push({ what, id: o.id }); }
        seen.add(o.id);
      }
    };
    scan('pipe', m.pipes);
    scan('junction', m.junctions);
    scan('scenario', m.scenarios && m.scenarios.list);
    return out;
  }
  // the message of a repeated id
  const duplicateText = (d) => PumpIt.i18n.t('core.model.duplicate.' + d.what, { id: d.id });

  // The scenarios of a loaded model form a tree under the base: the parent of each one is a scenario of the file, and no
  // chain of parents comes back to where it started (only a file edited by hand can have that; the effective model of a
  // scenario in a loop would never be found, and the page would hang). → [{ what: 'parent' | 'cycle', id, parent }]
  function scenarioTreeIssues(m) {
    const list = m.scenarios && Array.isArray(m.scenarios.list) ? m.scenarios.list.filter(Boolean) : [];
    const byId = new Map(list.map((s) => [s.id, s]));
    const out = [];
    for (const s of list) {
      if (s.parent != null && !byId.has(s.parent)) { out.push({ what: 'parent', id: s.id, parent: s.parent }); continue; }
      const seen = new Set([s.id]);
      for (let x = s; x && x.parent != null; x = byId.get(x.parent)) {
        if (seen.has(x.parent)) { if (x.parent === s.id) out.push({ what: 'cycle', id: s.id }); break; }
        seen.add(x.parent);
      }
    }
    return out;
  }
  const scenarioTreeText = (d) => PumpIt.i18n.t('core.model.scenarioTree.' + d.what, { id: d.id, parent: d.parent });

  Object.assign(M, { PIPE_ENDS, otherEnd, LOOSE_GAP, isLoose, junctionOf, endPoint, spotNear, loosenEnd, connectEnd, swapEnds, reverseRefs, normalizeEnds, idsWellFormed, duplicateIds, duplicateText, scenarioTreeIssues, scenarioTreeText });
})(typeof window !== 'undefined' ? window : globalThis);
