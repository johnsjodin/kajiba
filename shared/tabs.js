// The keys of a row of tabs, as ARIA's tab pattern has them: the row is one tab stop, the tab shown; Left and Right go to the next
// tab and show it, round the ends, and Home and End to the first and the last. The page shows a tab at a click and says which it is
// with aria-selected; attach(row) does the rest. The keys pass over a tab that is hidden, or stands in something hidden; the tab stop
// is set on every tab, since the row may stand in a part of the page that is hidden as it is attached (Create).
(function (root) {
  'use strict';

  // Where a key goes from tab `at` of `n`, or null: not one of these keys.
  function next(key, at, n) {
    if (key === 'ArrowRight') return (at + 1) % n;
    if (key === 'ArrowLeft') return (at + n - 1) % n;
    if (key === 'Home') return 0;
    return key === 'End' ? n - 1 : null;
  }

  function attach(row) {
    const every = () => [...row.querySelectorAll('[role="tab"]')], tabs = () => every().filter((t) => !t.closest('[hidden]'));
    const isShown = (t) => t.getAttribute('aria-selected') === 'true';
    const rove = () => { for (const t of every()) t.tabIndex = isShown(t) ? 0 : -1; };
    new root.MutationObserver(rove).observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'hidden'] });
    rove();
    row.addEventListener('keydown', (ev) => {
      const all = tabs(), at = all.indexOf(ev.target);
      if (at < 0 || ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey) return;
      const to = next(ev.key, at, all.length);
      if (to === null) return;
      ev.preventDefault();
      all[to].click();
      all[to].focus();
    });
  }

  const api = { next, attach };
  root.KajibaTabs = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
