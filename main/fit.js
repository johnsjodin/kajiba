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

// A help window is drawn at zoom 1 and may scroll (its own origin, main/paths.js). It is as large as it was made, but never more
// than 90 % of the work area of the screen it opens on, and in its middle: a 1280 × 720 screen has about 670 pixels to show, and
// the bottom of a window 900 high went under the taskbar (UX review 2026-12-06-5, L4).
const HELP = Object.freeze({ width: 1100, height: 900 });
const HELP_SHARE = 0.9;

function helpBounds(area) {
  const width = Math.min(HELP.width, Math.floor(area.width * HELP_SHARE)), height = Math.min(HELP.height, Math.floor(area.height * HELP_SHARE));
  return { x: area.x + Math.floor((area.width - width) / 2), y: area.y + Math.floor((area.height - height) / 2), width, height };
}

module.exports = { ROOM, HELP, zoomFor, helpBounds };
