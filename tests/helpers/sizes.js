// The inside of a maximized Kajiba on the usual laptop screens, last John's: each screen's work area less Windows' title bar
// (Kajiba's docs/wave-narrow.md). Kajiba is not made for phones or tablets (John, 2026-12-06), so these are the sizes the tests try.
// `EVERY` has one larger window too, where the page is drawn as it is and has more room than John's.
'use strict';

const USUAL = Object.freeze([[1280, 650], [1366, 698], [1440, 830], [1536, 794], [1600, 830], [1707, 889]]);
const EVERY = Object.freeze([...USUAL, [1920, 1000]]);

module.exports = { USUAL, EVERY };
