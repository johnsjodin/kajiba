// Writes shared/icons.css from the SVGs in shared/icons/ (Phosphor, Bold, MIT; John 2026-11-23):
// one class per icon, .ic-<name>, drawn as a mask in the colour of the text around it. A class in
// a stylesheet, because the pages' CSP (style-src 'self') takes no style written in the HTML.
//   node tools/icons.js           writes shared/icons.css
//   node tools/icons.js --check   exits 1 when the file is out of date (tests/icons.test.js)
'use strict';
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'shared', 'icons');
const OUT = path.join(__dirname, '..', 'shared', 'icons.css');

// Only plain names (Phosphor's are lower case and hyphens): anything else would write CSS of
// its own into icons.css, so it stops the tool (security review 2026-11-23, note A).
function names() {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.svg'));
  const odd = files.filter((f) => !/^[a-z0-9-]+\.svg$/.test(f));
  if (odd.length) throw new Error('shared/icons/ has names that are not plain: ' + odd.join(', '));
  return files.map((f) => f.slice(0, -4)).sort();
}

// Three ways to show one:
//   <span class="ic ic-x"></span>                an icon on its own
//   <button class="ic-only ic-x">Name</button>   only the icon shows; the name stays for a
//                                                screen reader, the help and the tests
//   <button class="ic-text ic-x">Name</button>   the icon before the name
function css(list) {
  return [
    '/* Written by tools/icons.js from shared/icons/: do not edit by hand. */',
    '.ic, .ic-only::before, .ic-text::before { display: inline-block; flex: none; width: 18px; height: 18px; background: currentColor;',
    '  -webkit-mask: var(--ic) center / contain no-repeat; mask: var(--ic) center / contain no-repeat; }',
    '.ic-only::before, .ic-text::before { content: ""; }',
    '.ic-only { font-size: 0 !important; display: inline-flex; align-items: center; justify-content: center; }',
    '.ic-text { display: inline-flex; align-items: center; gap: 8px; }',
    ...list.map((n) => `.ic-${n} { --ic: url(icons/${n}.svg); }`),
    '',
  ].join('\n');
}

module.exports = { names, css, OUT };

if (require.main === module) {
  const text = css(names());
  if (process.argv.includes('--check')) {
    const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (now !== text) { console.error('shared/icons.css is out of date: run node tools/icons.js'); process.exit(1); }
  } else {
    fs.writeFileSync(OUT, text);
    console.log('shared/icons.css:', names().length, 'icons');
  }
}
