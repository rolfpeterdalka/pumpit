// Model editing with undo and redo: field values (following the scenario inheritance rule), adding, deleting,
// reversing and retyping objects, and connecting and letting go the ends of pipes. Every edit pushes an undo snapshot
// and ends in app.changed().
(function (root) {
  const PumpIt = root.PumpIt;
  const M = PumpIt.model, D = PumpIt.data, U = PumpIt.units;
  const app = PumpIt.app;
  const { toast } = PumpIt.ui.dialogs;
  const { t } = PumpIt.i18n;

  // ------------------------------------------------------------ undo / redo
  // An entry is { json, gen }: the model as JSON and its identity (app.modelGen), so that undoing or redoing the opening
  // of another file also gives back the identity of the model it restores (a copy or a dialog of one model does nothing
  // in another). snap, gen: the model before and its identity, when the caller took them before changing the model
  // (app.replaceModel)
  const entry = () => ({ json: JSON.stringify(app.model), gen: app.modelGen });
  app.pushUndo = (snap = JSON.stringify(app.model), gen = app.modelGen) => {
    app.undoStack.push({ json: snap, gen });
    if (app.undoStack.length > 80) app.undoStack.shift();
    app.redoStack = [];
  };
  // the active view and the cameras are view settings: undo and redo leave them as they are (3D views R-61)
  function restore(e) {
    const view = app.model.view3, ids = app.model.nextId || {};
    app.model = JSON.parse(e.json);
    // in the same document the ids are never given twice: an object made after the state restored and undone keeps its
    // id from the new ones, so a copy that names it cannot take another object for it (review of b26d626, item 7: a
    // pasted demand answered to a new reservoir of the id of one undone)
    if (e.gen === app.modelGen && app.model.nextId) for (const k of Object.keys(ids)) app.model.nextId[k] = Math.max(app.model.nextId[k] || 0, ids[k] || 0);
    // the texts left in cells of another model (num-cell.js) mean nothing in this one
    if (e.gen !== app.modelGen) { app.modelGen = e.gen; PumpIt.ui.numCell.clearDrafts(); }
    PumpIt.ui.scene3d.carryView(view, app.model);
    // a pipe being drawn starts at a junction of the model before, which may be gone
    PumpIt.ui.canvas.dropDraft();
    app.pruneSelection();
    app.changed();
  }
  app.undo = () => { if (!app.undoStack.length) return toast(t('app.edit.nothingToUndo')); app.redoStack.push(entry()); restore(app.undoStack.pop()); };
  app.redo = () => { if (!app.redoStack.length) return toast(t('app.edit.nothingToRedo')); app.undoStack.push(entry()); restore(app.redoStack.pop()); };

  // ------------------------------------------------------------ fields
  // an edit of the material or of the section of a pipe: the scenarios below it follow the catalogue rules too
  // (M.fitPipesBelow, src/core/model/pipe-scenarios.js)
  const pipeField = (key, path, what) => key.startsWith('p:') && (path === what || path.startsWith(what + '.'));
  app.setVal = (key, path, value) => {
    app.pushUndo();
    const sid = app.model.scenarios.current;
    const mat = pipeField(key, path, 'material');
    const before = mat || pipeField(key, path, 'geometry') ? M.pipeStates(app.model, sid, key) : null;
    // (a size of a catalogue whose sizes are not those of the parent's is the scenario's own: M.sizesOwn)
    M.setField(app.model, sid, key, path, value, /^material\.(nps|sch|grade)$/.test(path) && M.sizesOwn(app.model, sid, key));
    if (mat) fitPipe(sid, key, before.get(sid));
    if (before) M.fitPipesBelow(app.model, sid, key, before);
    app.changed();
  };
  // A pipe of a catalogue (src/core/data/pipe-library.js): its nominal size and series define the inner diameter. A new
  // material keeps the size when both catalogues mean the same sizes (carbon and stainless steel) and otherwise takes the
  // size whose bore is closest to the pipe's, with the roughness of the material; a series that the size lacks becomes
  // the nearest one (decision P-07 of docs/pipe-library.md).
  // restore: the material came back from the parent scenario (app.clearOv). The size, series and grade of the child
  // that the restored catalogue does not have, the diameter the catalogue gave and, with a new material, the default
  // roughness of the abandoned one go back to the parent too; a roughness the user changed on their own stays. A section
  // of its own, from a user-defined material, goes dormant (P-11).
  function fitPipe(sid, key, before, restore = false) {
    const m = app.model;
    let mat = M.getObj(M.effective(m, sid), key).material;
    const newKind = before.material.kind !== mat.kind;
    const g = before.geometry;
    const own = (p) => M.isOverridden(m, sid, key, p);
    const wasCatalogue = M.isCatalogue(before.material);
    // the friction the abandoned material gave, field by field: a field of the scenario equal to its default goes back to
    // the parent, one the user changed stays. (The whole block was compared, and an inactive factor of the parent of
    // 0.03, not the default 0.02, kept the roughness of polyethylene under the steel restored; item 81 of the review of
    // ba4ac5e.)
    if (restore && newKind && wasCatalogue && own('friction')) {
      const dflt = defaultFriction(before.material.kind);
      for (const f of Object.keys(dflt)) if (own('friction.' + f) && M.deepEqual(before.friction[f], dflt[f])) M.clearOverride(m, sid, key, 'friction.' + f);
    }
    if (!M.isCatalogue(mat)) {
      // back to a material without a catalogue: the geometry the catalogue gave goes back to the parent, and a section of
      // its own that went dormant under an inherited catalogue comes back (P-10)
      if (restore && own('geometry') && M.fitsCatalogue(g, before.material)) M.clearOverride(m, sid, key, 'geometry');
      M.unparkSection(m, sid, key);
      return;
    }
    if (restore && newKind) {
      if (!wasCatalogue) M.parkSection(m, sid, key);
      M.dropForeign(m, sid, key, before.material.kind, mat.kind);
      mat = M.getObj(M.effective(m, sid), key).material;
    }
    const refId = g.kind === 'circular' && g.d && Number.isFinite(g.d.value) ? U.toSI(g.d.value, g.d.unit, 'length') * 1000 : NaN;
    const fit = D.fitMaterial(mat, { refId, resize: newKind && !restore && !D.sameSizes(before.material.kind, mat.kind) });
    // a size of a catalogue other than the parent's is written as the scenario's own, also when its text is the parent's
    const ownSizes = M.sizesOwn(m, sid, key);
    for (const f of ['nps', 'sch', 'grade']) if (fit[f] !== undefined && (fit[f] !== mat[f] || (ownSizes && !own('material.' + f)))) M.setField(m, sid, key, 'material.' + f, fit[f], ownSizes);
    M.setField(m, sid, key, 'geometry.kind', 'circular');
    M.setField(m, sid, key, 'geometry.d', { value: M.catalogueBore(fit), unit: 'mm' });
    // the friction of the material field by field: a field equal to the parent's stays inherited
    if (newKind && !restore) for (const [f, v] of Object.entries(defaultFriction(mat.kind))) M.setField(m, sid, key, 'friction.' + f, v);
  }
  const defaultFriction = (kind) => ({ model: 'roughness', eps: { value: D.pipeEps(kind), unit: 'mm' }, rel: 0.0001, f: 0.02, C: 120 });
  // several fields of one object in a single step (one undo snapshot, one recalculation): [[path, value], ...];
  // opts.own: the values are the scenario's own even where equal to the parent's (M.setField)
  app.setVals = (key, pairs, opts = {}) => {
    app.pushUndo();
    const sid = app.model.scenarios.current;
    for (const [path, value] of pairs) M.setField(app.model, sid, key, path, value, !!opts.own);
    app.changed();
  };
  // the value of the parent back: for the material of a pipe, with the catalogue rules of an edit (fitPipe); for the
  // section of a catalogue pipe, the section of its catalogue again; in the same undo step
  app.clearOv = (key, path) => {
    app.pushUndo();
    const sid = app.model.scenarios.current;
    const mat = pipeField(key, path, 'material');
    const before = mat || pipeField(key, path, 'geometry') ? M.pipeStates(app.model, sid, key) : null;
    M.clearOverride(app.model, sid, key, path);
    if (mat) fitPipe(sid, key, before.get(sid), true);
    else if (before && M.isCatalogue(M.getObj(M.effective(app.model, sid), key).material)) M.fitCatalogueHere(app.model, sid, key);
    if (before) M.fitPipesBelow(app.model, sid, key, before);
    app.changed();
  };

  // ------------------------------------------------------------ objects
  app.addJunction = (type, x, y, opts = {}) => {
    app.pushUndo();
    const id = app.model.nextId.j++;
    const j = M.newJunction(type, id, x, y);
    if (opts.elevation) j.elevation = opts.elevation; // placed in a 3D view, at a height
    app.model.junctions.push(j);
    if (!opts.silent) { app.selSet = new Set(['j:' + id]); app.sel = { kind: 'junction', id }; }
    app.changed();
    return id;
  };

  // a new pipe copies its data from the reference pipe, as the user sees it in the current scenario: the selected
  // pipe, or else the last one created. The drawn length never counts (R-13 of the 3D views). opts.bends3 and
  // opts.snap3: its route when it was drawn in a 3D view.
  // Both ends must be junctions of the model: a pipe is never created towards an id that is not there (a loose end
  // comes only from letting an end go, connections.js), and a refused pipe leaves the history as it was.
  app.addPipe = (up, down, opts = {}) => {
    const has = (id) => app.model.junctions.some((j) => j.id === id);
    if (up === down || !has(up) || !has(down)) return null;
    app.pushUndo();
    const id = app.model.nextId.p++;
    const last = app.model.pipes[app.model.pipes.length - 1];
    const ref = (app.sel && app.sel.kind === 'pipe' && app.effObj('p:' + app.sel.id)) || (last && app.effObj('p:' + last.id));
    const p = Object.assign(M.newPipe(id, up, down), M.pipeDefaults(ref));
    if (opts.bends3) p.bends3 = opts.bends3;
    if (opts.snap3 === false) p.snap3 = false;
    app.model.pipes.push(p);
    app.selSet = new Set(['p:' + id]); app.sel = { kind: 'pipe', id };
    app.changed();
    return id;
  };

  // removes the per-pipe losses and the scenario overrides that refer to a deleted pipe
  function dropPipeRefs(pid) {
    for (const j of app.model.junctions) if (j.pipeK) delete j.pipeK[pid];
    for (const s of app.model.scenarios.list) {
      for (const k of Object.keys(s.overrides)) if (/\|pipeK\.(\d+)/.test(k) && Number(k.match(/\|pipeK\.(\d+)/)[1]) === pid) delete s.overrides[k];
    }
    M.removeObjectOverrides(app.model, 'p:' + pid);
  }

  // What deleting the selection removes from the network, in every scenario (the topology is shared): the selected
  // junctions and pipes, plus the pipes connected to those junctions; `extra` counts the pipes that were not selected.
  app.deletionOf = () => {
    const jIds = new Set([...app.selSet].filter((k) => k[0] === 'j').map((k) => Number(k.slice(2))));
    const pIds = new Set([...app.selSet].filter((k) => k[0] === 'p').map((k) => Number(k.slice(2))));
    const chosen = pIds.size;
    for (const p of app.model.pipes) if (jIds.has(p.up) || jIds.has(p.down)) pIds.add(p.id);
    return { jIds, pIds, extra: pIds.size - chosen };
  };

  app.deleteSelection = () => {
    if (!app.selSet.size) return;
    app.pushUndo();
    const { jIds, pIds } = app.deletionOf();
    app.model.pipes = app.model.pipes.filter((p) => !pIds.has(p.id));
    pIds.forEach(dropPipeRefs);
    app.model.junctions = app.model.junctions.filter((j) => !jIds.has(j.id));
    jIds.forEach((id) => M.removeObjectOverrides(app.model, 'j:' + id));
    app.selSet.clear(); app.sel = null;
    app.changed();
  };

  app.reversePipe = (id) => {
    const p = app.model.pipes.find((x) => x.id === id);
    if (!p) return;
    app.pushUndo();
    M.swapEnds(p);
    // the bends go from the start to the end of the pipe, and each follows the start (a) or the end (b)
    if (p.bends3) p.bends3 = p.bends3.reverse().map(({ ref, d }) => ({ ref: [...ref].map((c) => (c === 'a' ? 'b' : 'a')).join(''), d }));
    // the conditions on the pressure at its ends and the force sets along it keep their physical point, and say so
    // (items 60 and 62 of the review of ba4ac5e)
    const moved = M.reverseRefs(app.model, id);
    app.changed();
    if (moved) toast(t('app.edit.reversedRefs', { id, n: moved }));
  };

  // ------------------------------------------------------------ ends of pipes (docs/pipe-ends.md)
  const findPipe = (id) => app.model.pipes.find((x) => x.id === id);
  // the elevation of a junction in the current scenario (m): a loose end that leaves it stays at that height in 3D
  const elevNow = (j) => PumpIt.ui.scene3d.elevationM(app.effObj('j:' + j.id) || j);

  // The end of a pipe connected to the junction jid (dropped on it, or chosen in the panel). False when nothing changed:
  // the end was there already, or jid is the junction of the other end (a pipe joins two different junctions).
  app.connectEnd = (pid, end, jid) => {
    const p = findPipe(pid);
    if (!p || p[end] === jid || !app.model.junctions.some((j) => j.id === jid)) return false;
    if (p[M.otherEnd(end)] === jid) { toast(t('app.edit.sameEnds')); return false; }
    app.pushUndo();
    M.connectEnd(app.model, p, end, jid);
    app.changed();
    return true;
  };

  // The end of a pipe let go: it stays loose at the spot s ({ x, y, z }), or next to the junction it leaves. The pipe
  // keeps its data, and the checklist waits for the end to be connected again.
  app.disconnectEnd = (pid, end, s) => {
    const p = findPipe(pid);
    if (!p) return;
    if (M.isLoose(p, end)) { if (s) app.moveLooseEnd(pid, end, s); return; }
    const at = s || M.spotNear(app.model, p, end, elevNow);
    app.pushUndo();
    M.loosenEnd(p, end, at);
    app.changed();
  };

  // a loose end moved: drawing data only, so the results stay (like a junction moved on the schematic)
  app.moveLooseEnd = (pid, end, s) => {
    const p = findPipe(pid);
    if (!p || !M.isLoose(p, end)) return;
    const was = p.loose && p.loose[end];
    const r = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
    if (was && was.x === r(s.x, 2) && was.y === r(s.y, 2) && was.z === r(s.z, 6)) return;
    app.pushUndo();
    M.loosenEnd(p, end, s);
    app.save();
    app.layoutChanged();
    app.renderAll();
  };

  // every pipe at the junction jid let go of it: their ends stay loose next to it, and the junction stays
  app.disconnectJunction = (jid) => {
    const ps = M.pipesAt(app.model, jid);
    if (!ps.length) return;
    app.pushUndo();
    for (const p of ps) for (const end of M.PIPE_ENDS) if (p[end] === jid) M.loosenEnd(p, end, M.spotNear(app.model, p, end, elevNow));
    app.changed();
  };

  // Changing the type keeps the compatible data, by the same rule in the base and in every scenario
  // (PumpIt.junctionTypes.shared.keepsOnRetype): the name, the elevation, the losses at the pipes, a loss model the new
  // type accepts and the coefficients the new type has. What only the old type had goes, in the base and in the
  // overrides of the scenarios.
  app.changeType = (id, type) => {
    const old = app.model.junctions.find((j) => j.id === id);
    if (!old || old.type === type) return;
    app.pushUndo();
    const keeps = PumpIt.junctionTypes.shared.keepsOnRetype;
    const def = PumpIt.junctionTypes.get(type), from = PumpIt.junctionTypes.get(old.type);
    const nj = M.newJunction(type, id, old.x, old.y);
    const defaults = def.defaults();
    for (const k of Object.keys(old)) if (k !== 'type' && k !== 'id' && keeps(def, defaults, k, old[k], from)) nj[k] = old[k];
    for (const k of M.LAYOUT_KEYS.junction) if (old[k] !== undefined) nj[k] = old[k]; // the drawing stays
    Object.keys(old).forEach((k) => delete old[k]);
    Object.assign(old, nj);
    for (const s of app.model.scenarios.list) {
      for (const k of Object.keys(s.overrides)) {
        const [ok, path] = k.split('|');
        if (ok === 'j:' + id && !keeps(def, defaults, path, s.overrides[k], from)) delete s.overrides[k];
      }
    }
    app.changed();
  };
})(window);
