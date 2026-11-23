'use strict';
// "With the other editors" tells the same story in all three help pages. Each page names itself
// without a link and links the other two; apart from that the text is the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const EDITORS = { cut: 'Cut', bloom: 'Bloom', wave: 'Wave' };

function together(editor) {
  const page = fs.readFileSync(path.join(__dirname, '..', 'editors', editor, 'help.html'), 'utf8');
  const start = page.indexOf('<h2 id="together">');
  assert.ok(start >= 0, editor + ' has no "With the other editors" section');
  const end = page.indexOf('</section>', start);
  return page.slice(start, end).replace(/\r\n/g, '\n');
}

const links = (html) => [...html.matchAll(/<a href="\.\.\/(\w+)\/help\.html">/g)].map((m) => m[1]).sort();
const plain = (html, name) =>
  html.replace(/<a href="[^"]*">([^<]*)<\/a>/g, '$1').replace('<p>' + name + ' is one', '<p>X is one');

test('each editor links the other two and not itself', () => {
  for (const editor of Object.keys(EDITORS)) {
    const others = Object.keys(EDITORS).filter((e) => e !== editor).sort();
    assert.deepEqual(links(together(editor)), others, editor);
  }
});

test('the text is the same in all three editors', () => {
  const [first, ...rest] = Object.entries(EDITORS).map(([editor, name]) => [editor, plain(together(editor), name)]);
  for (const [editor, text] of rest) assert.equal(text, first[1], editor + ' differs from ' + first[0]);
});
