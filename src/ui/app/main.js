// Start-up: connects every block to the page and opens the last model (or the first example).
// This is the last script in index.html.
(function (root) {
  const PumpIt = root.PumpIt;
  const UI = PumpIt.ui;
  const app = PumpIt.app;
  const { $ } = UI.dom;

  function start() {
    UI.language.init();
    UI.inspector.init($('#inspector'));
    UI.canvas.init($('#canvas'), $('#canvas-wrap'));
    UI.menus.bind();
    UI.checklist.bind();
    UI.files.bind();
    UI.header.bind();
    UI.scenarios.bind();
    UI.layout.bind();
    UI.results.bind();
    UI.charts.bind();
    UI.modelData.bind();
    UI.palette.bind();
    UI.fullScreen.bind();
    UI.find.bind();
    UI.hud3d.bind();
    UI.cube3d.bind();
    UI.keyboard.bind();
    UI.dialogs.bind();
    UI.tips.bind();
    UI.language.bind();
    UI.theme.bind();
    // one tab edits the study at a time (single-tab.js)
    UI.singleTab.start();
    // the model kept in the browser, or the first example when there is none or it no longer opens
    let m = app.storedModel();
    try { if (m) app.loadModel(m); } catch (e) { m = null; }
    if (!m) app.loadModel(PumpIt.examples.get('pump').build());
    if (!m) app.toast(PumpIt.i18n.t('app.welcome'));
    // the guided tour, offered once, and not in a tab that another one locks (its answer comes within 700 ms)
    setTimeout(() => { if (!UI.singleTab.state()) UI.tour.offer(); }, 800);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(window);
