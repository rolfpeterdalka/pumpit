// "Convert value…" beside the unit of a field: shows the quantity as stored, converts it to the unit chosen, with a
// preview, and writes the pair { value, unit } in one step (one undo snapshot, one recalculation). The unit selector
// itself stays an input unit: changing it keeps the number typed (15 m becomes 15 mm).
(function (root) {
  const PumpIt = root.PumpIt;
  const U = PumpIt.units, M = PumpIt.model, UI = PumpIt.ui;
  const F = UI.format;
  const { el } = UI.dom;
  const app = PumpIt.app;
  const { t } = PumpIt.i18n;
  const tx = (k, p) => t('inspector.convert.' + k, p);

  // What a conversion of the field of objKey may need, as the core reads the same quantities: the ambient pressure
  // of the scenario; for a liquid its density; for a gas the normal density and, for a volume at the conditions of
  // the point, the density at the junction from the steady results of the scenario (the value stored is the one the steady state
  // reads, not the one of the time of the cursor: review of f309c58, item 4). The core reads the ambient
  // pressure itself, typed as a gauge pressure, against the standard atmosphere (U.PATM): its own field converts
  // against that fixed reference, never against itself. eff, res: of another scenario (its effective model and results).
  const isPatm = (objKey, path) => objKey === 'sys' && path === 'patm';
  // a result the densities of a conversion may come from: solved and converged (one that did not converge has the
  // density of its last iteration, and a demand converted there kept 54 % of its mass; item 39 of the review of f1e1e59)
  const usable = (r) => (r && r.ok && r.converged !== false ? r : null);
  const steadyOk = () => usable(app.steadyResults ? app.steadyResults() : app.currentResults());
  function context(objKey, path, eff = app.eff(), res = steadyOk()) {
    const sys = eff.system, ctx = {};
    if (isPatm(objKey, path)) ctx.patm = U.PATM;
    else try { ctx.patm = U.toSI(sys.patm.value, sys.patm.unit, 'pressure'); } catch (e) { /* no ambient pressure */ }
    if (M.isCompressible(eff)) {
      try { ctx.rhoN = PumpIt.fluids.normalDensity(PumpIt.fluids.evaluateGas(sys).MW); } catch (e) { /* incomplete gas */ }
      const jr = res && objKey.startsWith('j:') ? res.junctions[objKey.slice(2)] : null;
      if (jr && jr.rho > 0 && !jr.isolated) ctx.rho = jr.rho;
    } else {
      try { ctx.rho = PumpIt.fluids.evaluate(sys).rho; } catch (e) { /* incomplete fluid */ }
    }
    return { ctx, gas: M.isCompressible(eff) };
  }

  // a number for reading: grouped digits, up to 8 significant ones (the stored value keeps its precision)
  function show(v) {
    const a = Math.abs(v);
    if (a !== 0 && (a >= 1e9 || a < 1e-6)) return F.fmt(v, 8);
    return F.num(v, { maximumSignificantDigits: 8 });
  }

  // why the conversion cannot be done, or '' when it can
  function reason(v, from, to, cat, c) {
    if (!Number.isFinite(v)) return tx('why.empty');
    // a gas converts a normal volume only with its normal density (never the density at the point)
    const normal = cat === 'flow' && U.flowFamily(from) !== U.flowFamily(to) && (U.isNormal(from) || U.isNormal(to));
    if (c.gas && normal && !(c.ctx.rhoN > 0)) return tx('why.rhoN');
    const need = U.convertNeeds(from, to, cat, c.ctx);
    if (!need) return '';
    if (need === 'rho') return tx(c.gas ? 'why.rhoGas' : 'why.rho');
    return tx('why.' + need);
  }

  // opener: the button that opened the window, given the focus back when it closes
  function open(objKey, path, label, cat, opener) {
    const q = app.getVal(objKey, path) || {};
    const from = q.unit, v = q.value === null || q.value === undefined ? NaN : q.value;
    const c = context(objKey, path);
    const units = UI.forms.unitOptions(cat, from);
    const body = el('div', { class: 'conv' });
    body.innerHTML = `<p class="muted small conv-field">${F.esc(label)}</p>
      <div class="conv-row"><span>${F.esc(tx('current'))}</span><b class="num">${Number.isFinite(v) ? `${F.esc(show(v))} ${F.esc(F.unit(from))}` : '—'}</b></div>
      <div class="conv-row"><label for="conv-unit">${F.esc(tx('to'))}</label><select id="conv-unit" class="unit">${units}</select></div>
      <div class="conv-row"><span>${F.esc(tx('result'))}</span><b class="num" id="conv-out" aria-live="polite"></b></div>
      <p class="hint conv-why" id="conv-why" hidden></p>${isPatm(objKey, path) && cat === 'pressure' ? `<p class="muted small conv-ref">${F.esc(tx('patmRef', { p: show(U.PATM / 1000) }))}</p>` : ''}`;
    const sel = body.querySelector('#conv-unit');
    // the first unit other than the current one
    const other = [...sel.options].find((o) => o.value !== from);
    if (other) sel.value = other.value;
    let result = null;
    const update = () => {
      const to = sel.value;
      const why = reason(v, from, to, cat, c);
      result = why ? null : U.convert(v, from, to, cat, c.ctx);
      if (result !== null && !Number.isFinite(result)) result = null;
      body.querySelector('#conv-out').textContent = result === null ? '—' : `${show(result)} ${F.unit(to)}`;
      const w = body.querySelector('#conv-why');
      w.textContent = why; w.hidden = !why;
      const ok = document.querySelector('#modal-actions .primary');
      if (ok) ok.disabled = result === null || to === from;
    };
    sel.addEventListener('change', update);
    UI.dialogs.modal({
      title: tx('title'), body, opener,
      actions: [
        { label: t('app.dialog.cancel') },
        {
          label: tx('apply'), primary: true,
          onClick: () => {
            if (result === null) return false;
            convertKeeping(objKey, path, cat, { value: stored(result, sel.value, v, from, cat, c.ctx), unit: sel.value });
          },
        },
      ],
    });
    update();
  }

  // The number written for a conversion: the fewest significant digits, from 12, that give back the quantity it had to
  // the last bits of a double. Twelve drop the noise of the binary arithmetic (15 m → 15000.000000000002 mm), but 300
  // kPa(a) written as 3.05914863893 kgf/cm²(a) is 299 999.99999963 Pa, below an event of 300 kPa(a) that then never
  // fired (item 28 of the review of 3ceb0df)
  function stored(result, to, v, from, cat, ctx) {
    const was = U.toSI(v, from, cat, ctx);
    for (let d = 12; d <= 17; d++) {
      const x = Number(result.toPrecision(d));
      if (Math.abs(U.toSI(x, to, cat, ctx) - was) <= 4 * Number.EPSILON * Math.abs(was)) return x;
    }
    return result;
  }

  // The pair written in the current scenario, while every descendant keeps the quantity it had: a conversion that needs
  // the ambient pressure or the density (0 kgf/cm²(g) → 101.325 kPa(a)) gives another quantity in a child with another
  // ambient pressure, which then keeps its pair (item 14 of the review of f309c58). One undo step.
  function convertKeeping(objKey, path, cat, pair) {
    const m = app.model, sid = m.scenarios.current, was = app.getVal(objKey, path);
    const free = !was || U.convertNeeds(was.unit, pair.unit, cat, {}) === null;
    const desc = free ? [] : M.descendants(m, sid);
    const si = (id, q) => {
      try {
        const eff = M.effective(m, id), r = app.results && app.results[id];
        const v = U.toSI(q.value, q.unit, cat, context(objKey, path, eff, usable(r)).ctx);
        return Number.isFinite(v) ? v : NaN;
      } catch (e) { return NaN; }
    };
    const before = desc.map((id) => { const q = M.effValue(m, id, objKey, path); return { q, v: q ? si(id, q) : NaN }; });
    app.setVal(objKey, path, pair);
    let kept = false;
    desc.forEach((id, n) => {
      const b = before[n], q = M.effValue(m, id, objKey, path);
      if (!b.q || M.deepEqual(q, b.q)) return;
      const v = q ? si(id, q) : NaN;
      if (Number.isFinite(b.v) && Number.isFinite(v) && Math.abs(v - b.v) <= 1e-9 * Math.max(1, Math.abs(b.v))) return;
      M.setField(m, id, objKey, path, b.q);
      kept = true;
    });
    if (kept) app.changed();
  }

  PumpIt.ui.valueConvert = { open, context, reason, convertKeeping, stored };
})(window);
