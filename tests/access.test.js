'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Access = require('../main/access.js');
const Settings = require('../main/settings.js');

const P = (...parts) => path.resolve(path.sep, ...parts);

test('nothing may be read or written until the user hands it over', () => {
  const a = Access.create();
  assert.equal(a.canRead(P('Users', 'x', 'secret.txt')), false);
  assert.equal(a.canWriteIn(P('Users', 'x')), false);
  for (const bad of [null, 7, 'relative/file.png', '']) {
    assert.equal(a.canRead(bad), false);
    assert.equal(a.canWriteIn(bad), false);
  }
});

test('a picked file may be read, and only that file', () => {
  const a = Access.create();
  a.grantFile(P('Forge', 'out', 'ada.png'));
  assert.equal(a.canRead(P('Forge', 'out', 'ada.png')), true);
  assert.equal(a.canRead(P('FORGE', 'Out', 'ADA.png')), true, 'any case: Windows');
  assert.equal(a.canRead(P('Forge', 'out', 'other.png')), false);
  assert.equal(a.canWriteIn(P('Forge', 'out')), false, 'reading a file is not writing beside it');
});

test('a dropped file is taken only when it is something an editor opens', () => {
  const a = Access.create();
  assert.equal(a.grantDropped(P('Forge', 'clip.mp4')), true);
  for (const kind of ['aiff', 'aif', 'wma', 'caf', 'au', 'mka']) assert.equal(a.grantDropped(P('Sounds', 'x.' + kind)), true, kind);
  assert.equal(a.canRead(P('Forge', 'clip.mp4')), true);
  for (const bad of [P('Users', 'x', '.ssh', 'id_rsa'), P('x', 'notes.txt'), P('x', 'run.exe'), 'clip.mp4', null]) {
    assert.equal(a.grantDropped(bad), false, String(bad));
    if (typeof bad === 'string') assert.equal(a.canRead(bad), false);
  }
});

test('a picked folder may be read and written in, also below it, and nothing beside it', () => {
  const a = Access.create();
  a.grantFolder(P('Exports'));
  assert.equal(a.canWriteIn(P('Exports')), true);
  assert.equal(a.canWriteIn(P('Exports', 'frames_1')), true);
  assert.equal(a.canRead(P('Exports', 'a.png')), true);
  assert.equal(a.canWriteIn(P('Exports-old')), false);
  assert.equal(a.canWriteIn(P('Exports', '..', 'Windows')), false);
});

test('a link inside a granted folder is not followed, and no part may end in a dot or space', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-access-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-outside-'));
  t.after(() => { fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(outside, 'private.txt'), 'x');
  fs.symlinkSync(outside, path.join(base, 'linked'), 'junction');
  const a = Access.create();
  a.setProjects(base);
  assert.equal(a.canRead(path.join(base, 'linked', 'private.txt')), false);
  assert.equal(a.canWriteIn(path.join(base, 'linked')), false);
  assert.equal(a.canWriteIn(path.join(base, 'real')), true, 'a folder that is not there yet is fine');
  fs.writeFileSync(path.join(base, '..intro.wav'), 'x');
  assert.equal(a.canRead(path.join(base, '..intro.wav')), true, 'a name that starts with two dots is in it');
  // Nor a colon or a control character after the drive: NTFS reads "..::$INDEX_ALLOCATION" as "..", and linkFree refuses
  // only ".." itself (security review 2026-12-06 (2)). The drive's own colon is fine.
  const streams = ['..::$INDEX_ALLOCATION', '..:$I30:$INDEX_ALLOCATION', '..:', '..::$DATA', 'a:b', '..\t', 'a\u0001b'];
  for (const odd of [path.join(base, '.. '), path.join(base, 'x.'), path.join(base, 'a ', 'b'), ...streams.map((part) => path.join(base, part))]) {
    assert.equal(a.canWriteIn(odd), false, JSON.stringify(odd));
    assert.equal(a.canRead(path.join(odd, 'f.png')), false, JSON.stringify(odd));
  }
  assert.equal(a.canRead(path.join(base, '.. intro.wav')), true, 'a name with another space after the dots is in it');
});

test('the projects folder may be read and written in', () => {
  const a = Access.create();
  a.setProjects(P('Docs', 'projects'));
  assert.equal(a.canWriteIn(P('Docs', 'projects', 'Ada', 'video')), true);
  assert.equal(a.canRead(P('Docs', 'projects', 'Ada', 'video', 'clip.mp4')), true);
  assert.equal(a.canRead(P('Docs', 'secret.txt')), false);
  assert.equal(a.canWriteIn(P('DOCS', 'Projects', 'Ada')), true, 'any case: Windows');
  a.setProjects(null);
  assert.equal(a.canWriteIn(P('Docs', 'projects', 'Ada')), false);
});

test('settings: defaults when there are none or they are broken, and kept as written', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(Settings.load(dir), { projectsRoot: null, recent: [], folders: {}, comfyRoot: null, forgeRoot: null, outputRoot: null, charactersRoot: null });
  fs.writeFileSync(path.join(dir, Settings.FILE), '{broken');
  assert.deepEqual(Settings.load(dir), { projectsRoot: null, recent: [], folders: {}, comfyRoot: null, forgeRoot: null, outputRoot: null, charactersRoot: null });
  fs.writeFileSync(path.join(dir, Settings.FILE), JSON.stringify({ projectsRoot: 'relative', recent: ['x', 7, P('a.png')], extra: 1, folders: { soundfonts: P('Music', 'SoundFonts'), odd: 'relative', 'a b': P('x'), ['__proto__']: P('y') } }));
  assert.deepEqual(Settings.load(dir), { projectsRoot: null, recent: [P('a.png')], folders: { soundfonts: P('Music', 'SoundFonts') }, comfyRoot: null, forgeRoot: null, outputRoot: null, charactersRoot: null }, 'only plain kinds and whole paths');
  fs.writeFileSync(path.join(dir, Settings.FILE), JSON.stringify({ comfyRoot: P('AI', 'ComfyUI'), forgeRoot: 'relative', outputRoot: 'relative' }));
  assert.deepEqual([Settings.load(dir).comfyRoot, Settings.load(dir).forgeRoot, Settings.load(dir).outputRoot], [P('AI', 'ComfyUI'), null, null], 'Forge\'s and the pictures\' folders only as a whole path');
  fs.writeFileSync(path.join(dir, Settings.FILE), JSON.stringify({ outputRoot: P('Pictures', 'AI') }));
  assert.equal(Settings.load(dir).outputRoot, P('Pictures', 'AI'));
  fs.writeFileSync(path.join(dir, Settings.FILE), JSON.stringify({ civitaiKey: 'dpapi:AAAA' }));
  assert.equal(Settings.load(dir).civitaiKey, 'dpapi:AAAA', 'Civitai\'s key, kept as it was written');
  fs.writeFileSync(path.join(dir, Settings.FILE), JSON.stringify({ civitaiKey: 42 }));
  assert.equal('civitaiKey' in Settings.load(dir), false);
  Settings.save(dir, { projectsRoot: P('Docs', 'projects'), recent: [P('b.png')], folders: {} });
  assert.deepEqual(Settings.load(dir), { projectsRoot: P('Docs', 'projects'), recent: [P('b.png')], folders: {}, comfyRoot: null, forgeRoot: null, outputRoot: null, charactersRoot: null });
});

test('a dialog opens where a file of its kind was last opened, or else in the first folder for it, when they are there', async () => {
  // Whether a folder is there is asked without waiting for it, since a folder on a network can take long to answer.
  const there = new Set([P('Music', 'SoundFonts'), P('Fonts')]), isDir = async (dir) => there.has(dir);
  assert.equal(await Settings.folderFor({}, 'soundfonts', P('Music', 'SoundFonts'), isDir), P('Music', 'SoundFonts'), 'the first time');
  const folders = Settings.withFolder({}, 'soundfonts', P('Fonts', 'GeneralUser.sf2'));
  assert.deepEqual(folders, { soundfonts: P('Fonts') });
  assert.equal(await Settings.folderFor(folders, 'soundfonts', P('Music', 'SoundFonts'), isDir), P('Fonts'), 'then where the last one was');
  assert.equal(await Settings.folderFor({ soundfonts: P('Gone') }, 'soundfonts', P('Music', 'SoundFonts'), isDir), P('Music', 'SoundFonts'), 'one that is gone is passed over');
  assert.equal(await Settings.folderFor({}, 'soundfonts', P('Nowhere'), isDir), undefined, 'and Windows chooses when neither is there');
});

test('the recent list has the newest first, once, and at most twelve', () => {
  let recent = [];
  for (let i = 0; i < 15; i++) recent = Settings.withRecent(recent, P('f' + i + '.png'));
  assert.equal(recent.length, Settings.MAX_RECENT);
  assert.equal(recent[0], P('f14.png'));
  recent = Settings.withRecent(recent, P('F10.PNG'));
  assert.equal(recent[0], P('F10.PNG'));
  assert.equal(recent.filter((p) => p.toLowerCase() === P('f10.png').toLowerCase()).length, 1);
});

test('the Settings window\'s folders: ComfyUI must be a ComfyUI install and Forge must have Forge\'s launch.py, and nothing else is a folder setting', () => {
  const Comfy = require('../main/comfy.js');
  const have = new Set([P('AI', 'ComfyUI', 'ComfyUI', 'main.py'), P('AI', 'ComfyUI', 'venv', 'Scripts', 'python.exe'), P('AI', 'ForgeNeo', 'launch.py')]);
  const ways = { exists: (p) => have.has(p), missing: (dir) => Comfy.missing(dir, (p) => have.has(p)) };
  assert.equal(Settings.check('comfyRoot', P('AI', 'ComfyUI'), ways), null);
  assert.match(Settings.check('comfyRoot', P('AI', 'ForgeNeo'), ways), /ComfyUI was not found in .*ForgeNeo/);
  assert.equal(Settings.check('forgeRoot', P('AI', 'ForgeNeo'), ways), null);
  assert.match(Settings.check('forgeRoot', P('AI', 'ComfyUI'), ways), /Forge was not found in .*: there is no launch\.py/);
  assert.match(Settings.check('forgeRoot', 'relative', ways), /whole path/);
  for (const key of ['recent', 'folders', '__proto__', 'constructor']) {
    assert.equal(Settings.isFolderKey(key), false, key);
    assert.match(Settings.check(key, P('x'), ways), /no folder setting/);
  }
  assert.deepEqual(Object.keys(Settings.FOLDERS), ['projectsRoot', 'outputRoot', 'charactersRoot', 'comfyRoot', 'forgeRoot']);
  // The projects and the pictures may be any folder; they count at once (docs/first-run.md), ComfyUI and Forge from the next start.
  for (const key of ['projectsRoot', 'outputRoot', 'charactersRoot']) {
    assert.equal(Settings.check(key, P('Anywhere'), ways), null, key);
    assert.match(Settings.check(key, 'relative', ways), /whole path/, key);
    assert.deepEqual([Settings.FOLDERS[key].now, Settings.FOLDERS[key].made], [true, true], key);
  }
  // Code review 2026-12-11 (first-run, 4): a folder Kajiba cannot write in was kept, and only a later Save said so; the pictures in
  // the projects' own folder made the day folders look like projects.
  const made = { writable: (dir) => !dir.includes('Locked'), folderOf: (key) => P('Home', { projectsRoot: 'projects', outputRoot: 'output', charactersRoot: 'characters' }[key]) };
  assert.match(Settings.check('charactersRoot', P('Home', 'projects'), { ...ways, ...made }), /is the Projects folder/);
  assert.match(Settings.check('outputRoot', P('Locked'), { ...ways, ...made }), /^Kajiba cannot write in .*Locked/);
  assert.match(Settings.check('outputRoot', P('HOME', 'Projects'), { ...ways, ...made }), /is the Projects folder/);
  assert.match(Settings.check('projectsRoot', P('Home', 'output'), { ...ways, ...made }), /is the Pictures folder/);
  assert.equal(Settings.check('outputRoot', P('Home', 'output'), { ...ways, ...made }), null, 'the one it has');
  assert.equal(Settings.check('forgeRoot', P('AI', 'ForgeNeo'), { ...ways, writable: () => false }), null, 'Forge\'s is only read');
  for (const key of ['comfyRoot', 'forgeRoot']) assert.equal(Settings.FOLDERS[key].now, undefined, key);
  // A ComfyUI on another computer is asked about first (John, 2026-12-11); this computer's folders and Forge's are not.
  // \\.\UNC\ too (security review 2026-12-11, first-run 1: a running ComfyUI's argv could give one, and it was not asked about).
  for (const dir of ['\\\\nas\\ai\\ComfyUI', '//nas/ai/ComfyUI', '\\\\?\\UNC\\nas\\ai\\ComfyUI', '\\\\.\\UNC\\nas\\ai\\ComfyUI', '//./UNC/nas/ai', '\\\\.\\GLOBALROOT\\x']) {
    assert.equal(Settings.onNetwork(dir), true, dir);
    assert.match(Settings.askFirst('comfyRoot', dir), /is on another computer.*Use it\?$/);
  }
  for (const dir of ['C:\\AI\\ComfyUI', '\\\\?\\C:\\AI\\ComfyUI', '\\\\.\\C:\\AI\\ComfyUI']) assert.equal(Settings.onNetwork(dir), false, dir);
  assert.equal(Settings.askFirst('comfyRoot', 'C:\\AI\\ComfyUI'), null);
  assert.equal(Settings.askFirst('forgeRoot', '\\\\nas\\ai\\ForgeNeo'), null, 'Forge\'s folder is only read');
});
