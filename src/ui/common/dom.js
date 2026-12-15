// DOM shortcuts shared by the interface modules.
(function (root) {
  const PumpIt = root.PumpIt;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  // element with attributes (false/null/undefined are skipped, true becomes an empty attribute) and inner HTML
  function el(tag, attrs = {}, html = '') {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v; else e.setAttribute(k, v === true ? '' : v);
    }
    if (html) e.innerHTML = html;
    return e;
  }

  // A row of tabs, as the tabs of the properties panel: each tab its role, its state and its place in the order of the
  // focus (only the selected one is reached by Tab), and the keyboard runs through them: the arrows to the next or the
  // previous visible tab, Home and End to the first and the last; the tab reached is shown (show(key)) and keeps the
  // focus, found again by its key after the row is drawn anew
  function markTabs(list, sel, isOn) {
    if (!list) return;
    for (const b of list.querySelectorAll(sel)) {
      const on = !!isOn(b);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }
  function tabKeys(list, sel, keyOf, show) {
    if (!list) return;
    list.addEventListener('keydown', (e) => {
      const tabs = Array.from(list.querySelectorAll(sel)).filter((b) => !b.hidden);
      if (!tabs.length) return;
      const here = e.target && e.target.closest ? e.target.closest(sel) : null;
      let i = tabs.indexOf(here);
      if (i < 0) i = Math.max(0, tabs.findIndex((b) => b.getAttribute('aria-selected') === 'true'));
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const key = keyOf(tabs[(to + tabs.length) % tabs.length]);
      show(key);
      const again = Array.from(list.querySelectorAll(sel)).find((b) => keyOf(b) === key);
      if (again && again.focus) again.focus();
    });
  }

  PumpIt.ui.dom = { $, $$, el, markTabs, tabKeys };
})(typeof window !== 'undefined' ? window : globalThis);
