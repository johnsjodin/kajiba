'use strict';
// Every action a test makes in the app waits until the page has had a task after it (tests/helpers/app.js ACTIONS; John,
// 2026-12-11: "kör på alternativ 2"), so that a read right after it sees what the page did. GitHub's slower runner read before
// the page had answered, one test at a time (layers.e2e 2026-12-08, settings.e2e 2026-12-11). This test reads every test and
// page helper for the calls they make on a page, its keyboard and mouse, and a locator: each is a listed action, or listed
// here as no action. A new call is red until it is put in one of the two.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, ACTIONS } = require('./helpers/app.js');

// What reads, waits, goes somewhere or changes nothing the page answers: no wait after these.
const NOT_ACTIONS = Object.freeze({
  page: ['evaluate', 'evaluateHandle', 'waitForFunction', 'waitForSelector', 'waitForTimeout', 'waitForURL', 'waitForLoadState', 'waitForEvent',
    'textContent', 'innerText', 'inputValue', 'getAttribute', 'isVisible', 'isHidden', 'isDisabled', 'isEnabled', 'isChecked', 'isClosed',
    'locator', 'getByRole', 'getByText', 'getByLabel', 'url', 'title', 'content', 'screenshot', 'goto', 'reload', 'goBack', 'goForward',
    'addInitScript', 'context', 'on', 'once', 'off', 'close', 'bringToFront', 'setViewportSize', 'viewportSize', '$', '$$', '$eval', '$$eval'],
  locator: ['locator', 'nth', 'first', 'last', 'filter', 'or', 'and', 'count', 'all', 'allTextContents', 'allInnerTexts', 'boundingBox',
    'evaluate', 'evaluateAll', 'getAttribute', 'inputValue', 'textContent', 'innerText', 'isVisible', 'isHidden', 'isDisabled',
    'isEnabled', 'isChecked', 'waitFor', 'screenshot'],
});

function scripts() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'fixtures' && e.name !== 'node_modules') walk(p); } else if (e.name.endsWith('.js')) out.push(p);
    }
  };
  walk(path.join(ROOT, 'tests'));
  for (const editor of fs.readdirSync(path.join(ROOT, 'editors'))) {
    const dir = path.join(ROOT, 'editors', editor, 'tests');
    if (fs.existsSync(dir)) walk(dir);
  }
  // The files that drive the app (an e2e test, a page helper): `page` in the others is a help page's text.
  const drives = (p) => p.endsWith('.e2e.test.js') || /\bpage\.(evaluate|waitForFunction|keyboard)\b/.test(fs.readFileSync(p, 'utf8'));
  return out.filter((p) => !p.endsWith(path.join('helpers', 'app.js')) && !p.endsWith('waits.test.js') && drives(p));
}

// A call made directly on a locator (`page.locator(...).click(`), after its own steps (`nth`, `first`, `filter`).
const ON_LOCATOR = /(?:locator|getByRole|getByText|getByLabel)\((?:[^()]|\([^()]*\))*\)(?:\.(?:nth|first|last|filter)\((?:[^()]|\([^()]*\))*\))*\.([a-zA-Z]+)\(/g;

test('every call a test makes on a page, its keyboard and mouse, or a locator is a listed action or listed as none', () => {
  const unknown = new Set();
  let seen = 0;
  for (const file of scripts()) {
    const text = fs.readFileSync(file, 'utf8');
    const where = path.relative(ROOT, file);
    for (const [, owner, name] of text.matchAll(/\bpage\.(keyboard|mouse)\.([a-zA-Z]+)\(/g)) {
      seen += 1;
      if (!ACTIONS[owner].includes(name)) unknown.add(where + ': page.' + owner + '.' + name);
    }
    for (const [, name] of text.matchAll(/\bpage\.([a-zA-Z$]+)\(/g)) {
      seen += 1;
      if (!ACTIONS.page.includes(name) && !NOT_ACTIONS.page.includes(name)) unknown.add(where + ': page.' + name);
    }
    for (const [, name] of text.matchAll(ON_LOCATOR)) {
      seen += 1;
      if (!ACTIONS.locator.includes(name) && !NOT_ACTIONS.locator.includes(name)) unknown.add(where + ': locator .' + name);
    }
  }
  assert.ok(seen > 1000, 'the tests were read: ' + seen + ' calls');
  assert.deepEqual([...unknown], [], 'an action goes in ACTIONS (tests/helpers/app.js), anything else in NOT_ACTIONS here');
});

test('the lists say each name once, and no name is both an action and none', () => {
  for (const owner of ['page', 'locator']) {
    const both = ACTIONS[owner].filter((name) => NOT_ACTIONS[owner].includes(name));
    assert.deepEqual(both, [], owner);
  }
  for (const [owner, names] of Object.entries({ ...ACTIONS, notPage: NOT_ACTIONS.page, notLocator: NOT_ACTIONS.locator })) {
    assert.equal(new Set(names).size, names.length, owner);
  }
});
