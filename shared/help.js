// The help pages' own script: Close help (the button and Escape) closes the
// help window. A link back to the editor turned the help window into a second,
// empty editor (UX review 2026-11-22).
(function () {
  'use strict';
  const close = () => window.close();
  document.getElementById('help-close').addEventListener('click', close);
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey) close();
  });
})();
