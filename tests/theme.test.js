'use strict';
// The themes in shared/theme.css (John, 2026-11-23): the start page's and one per editor, each
// reading well. Text read all day at 7:1 or more (AAA: AA was hard to read for him), the edge of
// a control and an icon in the accent at 3:1 or more (WCAG non-text). Each editor's page and help
// page carries its theme.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CSS = fs.readFileSync(path.join(ROOT, 'shared', 'theme.css'), 'utf8');

// The variables of :root, and of each [data-editor] over them.
function themes() {
  const blocks = [...CSS.matchAll(/(:root|\[data-editor="(\w+)"\])\s*\{([^}]*)\}/g)];
  const vars = (body) => Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const home = vars(blocks.find((b) => b[1] === ':root')[3]);
  const out = { home };
  for (const b of blocks.filter((x) => x[2])) out[b[2]] = { ...home, ...vars(b[3]) };
  return out;
}

const lum = (hex) => {
  const c = hex.replace('#', '').match(/\w\w/g).map((h) => parseInt(h, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const PAIRS = [
  ['text', 'panel', 7], ['text', 'bg', 7], ['text', 'panel-2', 7], ['text', 'select', 7],
  ['muted', 'panel', 7], ['muted', 'panel-2', 7], ['muted', 'bg', 7],
  ['accent-text', 'accent', 7],
  ['accent', 'panel-2', 3], ['control-border', 'panel', 3], ['control-border', 'bg', 3],
];

test('the start page and the three editors each have a theme', () => {
  assert.deepEqual(Object.keys(themes()).sort(), ['bloom', 'cut', 'home', 'wave']);
});

test('every theme reads at 7:1 for text and 3:1 for edges and accent icons', () => {
  for (const [name, t] of Object.entries(themes())) {
    for (const [fg, bg, min] of PAIRS) {
      const r = ratio(t[fg], t[bg]);
      assert.ok(r >= min, `${name}: --${fg} on --${bg} is ${r.toFixed(2)}:1, under ${min}:1`);
    }
  }
});

test('each editor page and its help page carry the editor\'s theme', () => {
  for (const editor of ['bloom', 'cut', 'wave']) {
    for (const page of ['index.html', 'help.html']) {
      const html = fs.readFileSync(path.join(ROOT, 'editors', editor, page), 'utf8');
      assert.match(html, new RegExp(`<html[^>]*data-editor="${editor}"`), `${editor}/${page}`);
    }
  }
});

test('the font is in the app with its licence, and every page uses it', () => {
  assert.ok(fs.statSync(path.join(ROOT, 'shared', 'fonts', 'Inter.woff2')).size > 10000);
  assert.match(fs.readFileSync(path.join(ROOT, 'shared', 'fonts', 'Inter-LICENSE.txt'), 'utf8'), /SIL Open Font License/);
  for (const css of ['launcher/launcher.css', 'editors/bloom/styles.css', 'editors/cut/styles.css', 'editors/wave/styles.css', 'shared/help.css', 'shared/kajiba.css']) {
    const text = fs.readFileSync(path.join(ROOT, css), 'utf8');
    for (const m of text.matchAll(/font(?:-family)?:\s*([^;]+);/g)) {
      if (/inherit/.test(m[1]) || !/[a-z]{3,}.*,|serif|system-ui/i.test(m[1])) continue; // sizes and weights only
      assert.match(m[1], /var\(--font\)|monospace/, `${css}: ${m[0]} names a font other than --font`);
    }
  }
});
