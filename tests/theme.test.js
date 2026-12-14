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

// Every background text stands on: the panels, a row pointed at (--hover) and a chosen row
// (--select). The code review of 2026-11-23 found muted text under 7:1 on the last two.
const PAIRS = [
  ['text', 'panel', 7], ['text', 'bg', 7], ['text', 'panel-2', 7], ['text', 'select', 7], ['text', 'hover', 7],
  ['muted', 'panel', 7], ['muted', 'panel-2', 7], ['muted', 'bg', 7], ['muted', 'hover', 7], ['muted', 'select', 7],
  ['text', 'field', 7], ['muted', 'field', 7], // what one types, and what a box says when it is empty
  ['accent', 'panel', 7], // the editor's name and the start page's card names are text in the accent
  ['accent-text', 'accent', 7],
  ['stop-text', 'stop', 7], ['stop-edge', 'panel', 3], // a button that stops a run
  ['accent', 'panel-2', 3], ['control-border', 'panel', 3], ['control-border', 'bg', 3],
];

test('the start page and the three editors each have a theme', () => {
  assert.deepEqual(Object.keys(themes()).sort(), ['bloom', 'cut', 'home', 'wave']);
});

// An editor's card on the start page keeps its tint, with the start page's text on it.
const CARD_PAIRS = [['text', 'card', 7], ['muted', 'card', 7], ['muted', 'card-hover', 7], ['accent', 'card', 7], ['accent', 'card-hover', 7]];

test('every theme reads at 7:1 for text and 3:1 for edges and accent icons', () => {
  for (const [name, t] of Object.entries(themes())) {
    for (const [fg, bg, min] of name === 'home' ? PAIRS : [...PAIRS, ...CARD_PAIRS]) {
      const r = ratio(t[fg], t[bg]);
      assert.ok(r >= min, `${name}: --${fg} on --${bg} is ${r.toFixed(2)}:1, under ${min}:1`);
    }
  }
});

// The browser's own grey for it is 4.2:1 (UI review 2026-11-29).
test('what an empty box says has the muted grey, at full strength, on every page', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'shared', 'base.css'), 'utf8'), /^::placeholder \{ color: var\(--muted\); opacity: 1; \}/m);
  const pages = ['launcher', 'editors/bloom', 'editors/cut', 'editors/wave'].map((page) => page + '/index.html');
  for (const page of pages) assert.match(fs.readFileSync(path.join(ROOT, page), 'utf8'), /shared\/base\.css/, page);
  const colours = fs.readdirSync(ROOT, { recursive: true }).map((file) => file.replace(/\\/g, '/')).filter((file) => /^(shared|launcher|editors)\/[^.]*\.css$/.test(file))
    .filter((file) => file !== 'shared/base.css' && /::placeholder/.test(fs.readFileSync(path.join(ROOT, file), 'utf8')));
  assert.deepEqual(colours, []);
});

// John, 2026-11-23: the editors have the start page's greys; the colour is only in the details,
// and in a chosen row ("tinted chosen row").
test('an editor sets only its colour, its chosen row and its card, never the greys', () => {
  for (const editor of ['bloom', 'cut', 'wave']) {
    const block = CSS.match(new RegExp(`\\[data-editor="${editor}"\\]\\s*\\{([^}]*)\\}`))[1];
    const names = [...block.matchAll(/--([\w-]+):/g)].map((m) => m[1]).sort();
    assert.deepEqual(names, ['accent', 'accent-text', 'card', 'card-hover', 'select'], editor);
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

// What the editors draw on a canvas takes the theme's colours too (UX review 2026-11-23, M2:
// Bloom's checkerboard and curve were left in the old blue palette). Allowed in code: black and
// white (marks that must show on any picture), a fallback right where a theme colour is read,
// and the curve's channel colours, which mean red, green and blue.
// And in the theme's font: Edit's ruler was drawn in system-ui beside Compose's in Inter (UX review 2026-12-06-5, L2).
test('the editors\' code draws in the theme\'s colours and font, not its own', () => {
  const neutral = /^(#000|#fff|#000000|#ffffff|rgba?\((0, 0, 0|255, 255, 255)(, [\d.]+)?\))$/i;
  const wrong = [], fonts = [];
  // Wave's page code is also in folders of its own; the other two have all of it in app.js.
  const inFolder = (editor, folder) => fs.readdirSync(path.join(ROOT, 'editors', editor, 'src', folder)).map((f) => [editor, folder + '/' + f]);
  for (const [editor, file] of [['bloom', 'app.js'], ['cut', 'app.js'], ['wave', 'app.js'], ...inFolder('wave', 'shell'), ...inFolder('wave', 'edit'), ...inFolder('wave', 'compose'), ...inFolder('wave', 'sound'), ...inFolder('wave', 'mix')]) {
    const lines = fs.readFileSync(path.join(ROOT, 'editors', editor, 'src', file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/\.font = /.test(line) && /['"`][^'"`]*\b(serif|sans-serif|system-ui|monospace|Inter|Arial|Segoe)\b/i.test(line)) fonts.push(`${editor}/src/${file}:${i + 1}`);
      if (/themeColour\(|getPropertyValue\(|CURVE_COLOURS = /.test(line)) return;
      for (const m of line.matchAll(/'(#[0-9a-f]{3,8}|rgba?\([^)]*\))'/gi)) {
        if (!neutral.test(m[1]) && !/rrggbb/.test(line)) wrong.push(`${editor}/src/${file}:${i + 1} ${m[1]}`);
      }
    });
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(fonts, [], 'a canvas font names its own family, not --font');
});

// John, 2026-11-23 (UX review M1): a text button has a thin line in the edge colour under it,
// as a box one types in has, so it is told from a label by more than its word.
test('a text button has a line in the edge colour under it', () => {
  const base = fs.readFileSync(path.join(ROOT, 'shared', 'base.css'), 'utf8');
  assert.match(base, /\nbutton \{[^}]*border-bottom: 1px solid var\(--control-border\)/);
  const dialog = fs.readFileSync(path.join(ROOT, 'shared', 'kajiba.css'), 'utf8');
  assert.match(dialog, /\.kajiba-dialog button,\s*\.kajiba-dialog input\[type="text"\][^{]*\{[^}]*border-bottom: 1px solid var\(--control-border\)/);
});

test('the font is in the app with its licence, and every page uses it', () => {
  for (const font of ['Inter', 'ScienceGothic']) {
    assert.ok(fs.statSync(path.join(ROOT, 'shared', 'fonts', font + '.woff2')).size > 10000, font);
    assert.match(fs.readFileSync(path.join(ROOT, 'shared', 'fonts', font + '-LICENSE.txt'), 'utf8'), /SIL Open Font License/, font);
  }
  // Science Gothic is Kajiba's name on the start page and nothing else (John, 2026-11-23).
  for (const css of ['editors/bloom/styles.css', 'editors/cut/styles.css', 'editors/wave/styles.css', 'shared/help.css', 'shared/kajiba.css', 'shared/base.css']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, css), 'utf8'), /--font-name|Science Gothic/, css);
  }
  assert.equal((fs.readFileSync(path.join(ROOT, 'launcher', 'launcher.css'), 'utf8').match(/var\(--font-name\)/g) || []).length, 2, 'the name and its line');
  for (const css of ['launcher/launcher.css', 'editors/bloom/styles.css', 'editors/cut/styles.css', 'editors/wave/styles.css', 'shared/help.css', 'shared/kajiba.css']) {
    const text = fs.readFileSync(path.join(ROOT, css), 'utf8');
    for (const m of text.matchAll(/font(?:-family)?:\s*([^;]+);/g)) {
      if (/inherit/.test(m[1]) || !/[a-z]{3,}.*,|serif|system-ui/i.test(m[1])) continue; // sizes and weights only
      assert.match(m[1], /var\(--font\)|monospace/, `${css}: ${m[0]} names a font other than --font`);
    }
  }
});
