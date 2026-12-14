// The picture viewer (John, 2026-12-11: Create's picture "fit to screen" in a window of its own, as in Forge's). The window is
// Bloom's (main/main.js opens it for window.open from Bloom, and closes it when Bloom goes); the pictures are read from Bloom,
// window.opener.BloomGenerate.pictures(), at each step, so that a picture made meanwhile is in the row. The keys and the buttons
// on the screen (John: "Ja, pilar och stäng") are the same actions, VIEWER_KEYS.
(function () {
  'use strict';
  const V = window.BloomViewerForm, $ = (id) => document.getElementById(id), img = $('viewer-picture');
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
    // An arrow with nowhere to go is off.
    $('viewer-previous').disabled = V.step(list.length, i, 'previous') === i;
    $('viewer-next').disabled = V.step(list.length, i, 'next') === i;
  }

  function act(action) {
    const G = bloom();
    if (action === 'close' || !G) return window.close();
    const list = G.pictures().list, to = V.step(list.length, list.indexOf(at), action);
    if (list[to] && list[to] !== at) show(list[to]);
  }

  window.addEventListener('keydown', (ev) => {
    const action = Keys.action(BloomKeys.VIEWER_KEYS, ev);
    if (!action) return;
    ev.preventDefault();
    act(action);
  });
  $('viewer-previous').addEventListener('click', () => act('previous'));
  $('viewer-next').addEventListener('click', () => act('next'));
  $('viewer-close').addEventListener('click', () => act('close'));
  // A click on the picture closes it again (John, 2026-12-14). Not the second click of a double click on the picture in Create, which
  // lands here when the viewer is over it.
  const DOUBLE_MS = 500;
  let called = performance.now();
  img.addEventListener('click', () => { if (performance.now() - called > DOUBLE_MS) act('close'); });

  window.BloomViewer = { show(result) { if (result !== at) called = performance.now(); show(result); }, shown: () => at };
  const G = bloom();
  show(G && G.pictures().shown);
})();
