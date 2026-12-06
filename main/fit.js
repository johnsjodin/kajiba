// How much smaller Kajiba draws its pages in a window smaller than John's, so that every page has the room it is made and
// measured for (John, 2026-12-06: "Ja, rita mindre"; Kajiba's docs/wave-narrow.md). The room is the page in John's maximized
// window: his screen's work area of 1707 × 912 less Windows' title bar, 34 pixels at 150 % (GetSystemMetricsForDpi), so 889.
// A page is never drawn larger than it is. A window within half a percent of the room (8 x 4 pixels) is drawn as it is, since a
// zoom of 0.998 only blurs the text: its page is that much smaller. Any other zoom is rounded down, so that the page is never
// smaller than the room.
'use strict';

const ROOM = Object.freeze({ width: 1707, height: 889 });
const NEAR = 0.995;
// Chromium draws nothing smaller, and Electron throws at 0 (measured 2026-12-06): a window smaller than a quarter of the room has a
// page larger than itself.
const LEAST = 0.25;

// The zoom for a window whose inside is this large (in the screen's own pixels), or null for one that has no size (minimized).
function zoomFor(width, height) {
  if (!(width > 0 && height > 0)) return null;
  const zoom = Math.min(1, width / ROOM.width, height / ROOM.height);
  return zoom >= NEAR ? 1 : Math.max(LEAST, Math.floor(zoom * 1000) / 1000);
}

module.exports = { ROOM, zoomFor };
