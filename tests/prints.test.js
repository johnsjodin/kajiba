'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const Prints = require('../shared/prints.js');

test('hex writes a digest as main/files.js does', () => {
  assert.equal(Prints.hex(new Uint8Array([0, 15, 16, 255]).buffer), '000f10ff');
  assert.equal(Prints.hex(new Uint8Array([171, 205])), 'abcd');
});

test('sha256 and fingerprint match node\'s own hash of the same bytes', async () => {
  const bytes = new Uint8Array(Buffer.from('abc'));
  assert.equal(await Prints.sha256(bytes, crypto.webcrypto.subtle), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.deepEqual(await Prints.fingerprint(bytes, crypto.webcrypto.subtle), { size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' });
});

test('join keeps the folder\'s own separator and one of it', () => {
  assert.equal(Prints.join('C:\\projects\\Ada\\video', 'out.mp4'), 'C:\\projects\\Ada\\video\\out.mp4');
  assert.equal(Prints.join('C:\\projects\\Ada\\video\\', 'out.mp4'), 'C:\\projects\\Ada\\video\\out.mp4');
  assert.equal(Prints.join('/home/j/projects/Ada/video', 'out.mp4'), '/home/j/projects/Ada/video/out.mp4');
});
