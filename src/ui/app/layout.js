// Views (tabs: network, model data, results, charts) and the full redraw.
(function (root) {
  const PumpIt = root.PumpIt;
  const UI = PumpIt.ui;
  const app = PumpIt.app;
  const { $, $$ } = UI.dom;

  app.renderAll = () => {
    UI.header.render();
    UI.canvas.render();
    UI.inspector.render();
    UI.systemWindow.render(); // when open
    app.renderView();
  };

  app.renderView = () => {
    UI.dom.markTabs($('.tabs[role="tablist"]'), '.tab', (t) => t.dataset.view === app.view);
    $$('.view').forEach((v) => { v.hidden = v.id !== 'view-' + app.view; });
    if (app.view === 'data') UI.modelData.render($('#data-tables'));
    if (app.view === 'out') UI.results.render($('#out-body'), $('#out-tabs'), $('#out-sub'));
    if (app.view === 'charts') UI.charts.renderView();
  };

  app.setView = (v) => {
    app.view = v;
    app.renderView();
    if (v === 'net') requestAnimationFrame(() => UI.canvas.render());
  };

  function bind() {
    $$('.tab').forEach((t) => t.addEventListener('click', () => app.setView(t.dataset.view)));
    // the arrows, Home and End run through the views, as through the tabs of the properties panel
    UI.dom.tabKeys($('.tabs[role="tablist"]'), '.tab', (t) => t.dataset.view, (v) => app.setView(v));
    // unit chosen per column: a result table keeps it in the columns of its regime (column-setup.js), the summary and the
    // charts in prefs.colUnits
    document.addEventListener('change', (e) => {
      const s = e.target.closest('.unit-sel');
      if (!s) return;
      if (s.dataset.regime) UI.columnSetup.setUnit(s.dataset.regime, s.dataset.t, s.dataset.c, s.value);
      else { app.prefs.colUnits[s.dataset.t + '.' + s.dataset.c] = s.value; app.savePrefs(); }
      app.renderView();
    });
  }

  PumpIt.ui.layout = { bind };
})(window);
