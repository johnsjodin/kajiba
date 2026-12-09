'use strict';
// Kajiba's error logs on disk (main/log.js): a file a day for each kind, each entry with its date and time, today's read back, the
// other days kept, and a day's file that cannot grow without end.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Log = require('../main/log.js');

function dir(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-log-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return path.join(root, 'logs');
}

test('an entry has its date and time; a day has a file of its own for each kind, and today\'s is the one read', (t) => {
  const logs = dir(t), monday = new Date(2026, 11, 7, 9, 5, 3), tuesday = new Date(2026, 11, 8, 23, 59, 0);
  assert.equal(Log.read(logs, 'comfyui', monday), '', 'nothing yet, and no folder');
  assert.equal(Log.append(logs, 'comfyui', 'ComfyUI: Allocation on device\n', monday), true);
  Log.append(logs, 'comfyui', 'second\r\nline', monday);
  Log.append(logs, 'bloom', 'Error: Bloom could not open x.png', monday);
  Log.append(logs, 'comfyui', 'the next day', tuesday);
  assert.equal(Log.read(logs, 'comfyui', monday), '[2026-12-07 09:05:03] ComfyUI: Allocation on device\n\n[2026-12-07 09:05:03] second\nline\n\n');
  assert.equal(Log.read(logs, 'comfyui', tuesday), '[2026-12-08 23:59:00] the next day\n\n');
  assert.equal(Log.read(logs, 'bloom', tuesday), '', 'Bloom had nothing on Tuesday');
  assert.deepEqual(fs.readdirSync(logs).sort(), ['bloom-2026-12-07.log', 'comfyui-2026-12-07.log', 'comfyui-2026-12-08.log'], 'every day kept');
});

test('only Kajiba\'s kinds are logs: a name from a page never becomes a path', (t) => {
  const logs = dir(t);
  for (const kind of ['../x', 'comfyui/../../x', '', null, 'Bloom']) {
    assert.throws(() => Log.append(logs, kind, 'x'), /no log called/, String(kind));
    assert.throws(() => Log.read(logs, kind), /no log called/, String(kind));
  }
  assert.deepEqual(Log.KINDS, ['comfyui', 'cut', 'bloom', 'wave']);
});

test('the end of a program\'s output: its last lines, or nothing when there is no file', (t) => {
  const logs = dir(t), file = path.join(logs, 'comfy.log');
  assert.equal(Log.tail(file), '');
  fs.mkdirSync(logs);
  fs.writeFileSync(file, Array.from({ length: 100 }, (_, i) => 'line ' + i).join('\r\n') + '\r\n');
  assert.equal(Log.tail(file, 3), 'line 97\nline 98\nline 99');
  assert.equal(Log.tail(file, 2, 12), '8\nline 99', 'no more than the last 12 bytes are read: "8\\r\\nline 99\\r\\n"');
});

test('a long entry is cut and says by how much; a full day stops with a line that says so', (t) => {
  const logs = dir(t), when = new Date(2026, 11, 9, 12, 0, 0);
  Log.append(logs, 'wave', 'x'.repeat(Log.MAX_ENTRY + 5), when);
  assert.match(Log.read(logs, 'wave', when), new RegExp('^\\[2026-12-09 12:00:00\\] x{' + Log.MAX_ENTRY + '}\\n\\(cut: 5 more characters\\)\\n\\n$'));

  let written = 0;
  while (Log.append(logs, 'cut', 'y'.repeat(Log.MAX_ENTRY), when)) written++;
  const text = Log.read(logs, 'cut', when);
  assert.ok(written > 10, 'written ' + written);
  assert.ok(Buffer.byteLength(text) <= Log.MAX_DAY, 'within the day\'s size: ' + Buffer.byteLength(text));
  assert.match(text, /\] The log is full for today: later errors are not written\.\n\n$/);
  assert.equal(Log.append(logs, 'cut', 'z', when), false, 'nothing more today');
  assert.equal(Log.read(logs, 'cut', when), text);
});
