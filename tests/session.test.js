'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Session = require('../shared/session.js');

test('the start page opens an editor with the project in the address', () => {
  assert.equal(Session.editorUrl('cut'), '../editors/cut/index.html');
  assert.equal(Session.editorUrl('bloom', 'Ada skrattar'), '../editors/bloom/index.html?project=Ada%20skrattar');
  assert.equal(Session.editorUrl('wave', 'a&b=c?#'), '../editors/wave/index.html?project=a%26b%3Dc%3F%23');
  assert.throws(() => Session.editorUrl('photoshop', 'x'), /No editor called photoshop/);
});

test('asksBeforeReplace: only a project that has this editor part, and not the current one', () => {
  const listed = [
    { name: 'Ada laughing', editors: ['cut', 'bloom'] },
    { name: 'Ada blinks', editors: ['bloom'] },
    { name: 'Empty', editors: [] },
  ];
  assert.equal(Session.asksBeforeReplace('cut', 'Ada laughing', null, listed), true);
  assert.equal(Session.asksBeforeReplace('cut', 'Ada laughing', 'Ada blinks', listed), true);
  assert.equal(Session.asksBeforeReplace('cut', 'Ada laughing', 'Ada laughing', listed), false, 'saving where it already goes');
  assert.equal(Session.asksBeforeReplace('cut', 'Ada blinks', null, listed), false, 'only Bloom has something there');
  assert.equal(Session.asksBeforeReplace('bloom', 'Ada blinks', null, listed), true);
  assert.equal(Session.asksBeforeReplace('wave', 'Ada laughing', null, listed), false);
  assert.equal(Session.asksBeforeReplace('cut', 'Empty', 'Ada laughing', listed), false);
  assert.equal(Session.asksBeforeReplace('cut', 'New one', null, listed), false, 'a project made in the box');
  assert.equal(Session.asksBeforeReplace('cut', null, null, listed), false);
  assert.equal(Session.asksBeforeReplace('cut', 'Ada laughing', null, undefined), false);
});

test('an editor reads the project from its address', () => {
  assert.equal(Session.projectFrom('?project=Ada%20skrattar'), 'Ada skrattar');
  assert.equal(Session.projectFrom('?project=a%26b%3Dc%3F%23'), 'a&b=c?#');
  assert.equal(Session.projectFrom('?other=1&project=%C3%85sa'), 'Åsa');
  for (const none of ['', '?', '?project=', '?project=%20%20', null, undefined, '?projekt=x']) assert.equal(Session.projectFrom(none), null, String(none));
  const name = 'Ada skrattar';
  assert.equal(Session.projectFrom('?' + Session.editorUrl('cut', name).split('?')[1]), name, 'there and back');
});
