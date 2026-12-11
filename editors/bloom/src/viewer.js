// The picture viewer (John, 2026-12-11: Create's picture "fit to screen" in a window of its own, as in Forge's). The window is
// Bloom's (main/main.js opens it for window.open from Bloom, and closes it when Bloom goes); the pictures are read from Bloom,
// window.opener.BloomGenerate.pictures(), at each key, so that a picture made meanwhile is in the row.
(function () {
  'use strict';
  const V = window.BloomViewerForm, img = document.getElementById('viewer-picture');
  let at = null; // the result shown

  const bloom = () => {
    try {
      return window.opener && !window.opener.closed && window.opener.BloomGenerate ? window.opener.BloomGenerate : null;
    } catch (err) {
      return null; // the opener is another page now
    }
  };

  function show(result) {
    const G = bloom();
    if (!G || !result) return window.close();
    // The same picture again (a picture made meanwhile: only the count in the title changes) keeps its src, megabytes as a data URL.
    if (result !== at) img.src = result.picture;
    at = result;
    const list = G.pictures().list, i = list.indexOf(result);
    img.alt = 'Seed ' + result.seed;
    document.title = V.titleOf(result, i, list.length);
  }

  window.addEventListener('keydown', (ev) => {
    const action = Keys.action(BloomKeys.VIEWER_KEYS, ev), G = bloom();
    if (!action) return;
    ev.preventDefault();
    if (action === 'close' || !G) return window.close();
    const list = G.pictures().list, to = V.step(list.length, list.indexOf(at), action);
    if (list[to] && list[to] !== at) show(list[to]);
  });

  window.BloomViewer = { show, shown: () => at };
  const G = bloom();
  show(G && G.pictures().shown);
})();
