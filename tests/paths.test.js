'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { START, VIEWER, fileFor, isAppAddress, helpOf, helpAddress, isViewer } = require('../main/paths.js');

test('the only page a page may open as a window is Bloom\'s picture viewer, on the app\'s origin', () => {
  assert.equal(isViewer(VIEWER), true);
  assert.ok(fileFor(require('path').join(__dirname, '..'), VIEWER).endsWith(require('path').join('editors', 'bloom', 'viewer.html')));
  for (const url of ['kajiba://help/editors/bloom/viewer.html', 'kajiba://app/editors/bloom/viewer.html?x', 'kajiba://app/editors/cut/viewer.html',
    'https://example.com/editors/bloom/viewer.html', 'kajiba://app/editors/bloom/index.html', null]) assert.equal(isViewer(url), false, String(url));
});

const ROOT = path.resolve(__dirname, '..');
const under = (...parts) => path.join(ROOT, ...parts);

test('the start page, the editors and what they share are served', () => {
  assert.equal(fileFor(ROOT, START), under('launcher', 'index.html'));
  assert.equal(fileFor(ROOT, 'kajiba://app/editors/cut/index.html'), under('editors', 'cut', 'index.html'));
  assert.equal(fileFor(ROOT, 'kajiba://app/editors/bloom/src/app.js'), under('editors', 'bloom', 'src', 'app.js'));
  assert.equal(fileFor(ROOT, 'kajiba://app/shared/kajiba.css'), under('shared', 'kajiba.css'));
  assert.equal(fileFor(ROOT, 'kajiba://app/editors/wave/help.html?x=1#keys'), under('editors', 'wave', 'help.html'));
  assert.equal(fileFor(ROOT, 'kajiba://app/editors/cut/a%20b.png'), under('editors', 'cut', 'a b.png'));
});

test('nothing else is served', () => {
  const refused = [
    'kajiba://app/',
    'kajiba://app/main/main.js',
    'kajiba://app/package.json',
    'kajiba://app/node_modules/electron/index.js',
    'kajiba://app/editors/cut/tests/fixtures/testsrc-12f-16fps.mp4',
    'kajiba://app/editors/cut/docs/x.md',
    'kajiba://app/editors/.git/config',
    'kajiba://app/editors/cut/%2e%2e/%2e%2e/main/main.js',
    'kajiba://app/editors/cut/..%5c..%5cmain%5cmain.js',
    'kajiba://app/editors/cut/C:%5cWindows%5cwin.ini',
    'kajiba://app/editors/cut/%E0%A4%A',
    'kajiba://app/editors/x%2F..%2F..%2Fdocs%2Fdesign.md',
    'kajiba://app/editors/cut/TESTS/help.test.js',
    'kajiba://app/editors/cut/Tests/fixtures/testsrc-12f-16fps.mp4',
    'kajiba://app/editors/cut/tests./help.test.js',
    'kajiba://app/editors/cut/tests%20/help.test.js',
    'kajiba://app/editors/cut/DOCS/x.md',
    'kajiba://app/editors/cut/TEST~1/help.test.js',
    'kajiba://app/editors/x%2F..%2F..%2Fmain%2Fmain.js',
    'kajiba://app/editors/cut%2Ftests%2Fhelp.test.js',
    'kajiba://app/shared%2F..%2Fnode_modules%2Felectron%2Findex.js',
    'kajiba://other/launcher/index.html',
    'file:///C:/CKG/apps/kajiba/launcher/index.html',
    'https://app/launcher/index.html',
    'not a url',
  ];
  for (const url of refused) assert.equal(fileFor(ROOT, url), null, url);
});

test('only the app own pages count as inside the app', () => {
  assert.equal(isAppAddress(START), true);
  assert.equal(isAppAddress('kajiba://app/editors/cut/help.html'), true);
  for (const url of ['kajiba://other/x', 'https://example.com/', 'file:///C:/x', 'kajiba://application/x', null]) {
    assert.equal(isAppAddress(url), false, String(url));
  }
});

// UX review 2026-12-06-5, M3: a help page on the app's origin was drawn at the main window's zoom.
test('a help page has an origin of its own, with the same files, and it is not inside the app', () => {
  assert.equal(helpAddress('editors/cut/help.html'), 'kajiba://help/editors/cut/help.html');
  // Node gives a scheme it does not know the origin "null"; Chromium, where kajiba is a standard scheme, the scheme and the host.
  assert.notEqual(new URL(helpAddress('editors/cut/help.html')).host, new URL(START).host);
  for (const file of ['editors/cut/help.html', 'editors/cut/styles.css', 'shared/help.css', 'shared/help.js', 'shared/fonts/Inter.woff2']) {
    assert.equal(fileFor(ROOT, 'kajiba://help/' + file), fileFor(ROOT, 'kajiba://app/' + file), file);
    assert.ok(fileFor(ROOT, 'kajiba://help/' + file), file);
  }
  for (const file of ['main/main.js', 'editors/cut/tests/help.test.js', 'editors/x%2F..%2F..%2Fdocs%2Fdesign.md']) assert.equal(fileFor(ROOT, 'kajiba://help/' + file), null, file);
  assert.equal(isAppAddress(helpAddress('editors/cut/help.html')), false);
});

test('helpOf names an editor\'s help page, whatever its anchor and origin, and nothing else', () => {
  assert.equal(helpOf('kajiba://app/editors/cut/help.html'), 'editors/cut/help.html');
  assert.equal(helpOf('kajiba://help/editors/cut/help.html'), 'editors/cut/help.html');
  assert.equal(helpOf('kajiba://app/editors/wave/help.html#keys'), 'editors/wave/help.html');
  assert.equal(helpOf('kajiba://app/editors/bloom/help.html?x=1'), 'editors/bloom/help.html');
  for (const help of ['editors/cut/help.html', 'editors/bloom/help.html', 'editors/wave/help.html']) assert.equal(helpOf(helpAddress(help)), help);
  for (const url of ['kajiba://app/editors/cut/index.html', 'kajiba://app/launcher/help.html', 'kajiba://other/editors/cut/help.html',
    'https://example.com/editors/cut/help.html', 'kajiba://app/editors/cut/help.html/x', 'not a url', null]) {
    assert.equal(helpOf(url), null, String(url));
  }
});
