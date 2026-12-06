'use strict';
// FFmpeg's part: the pure readers always, the real program when it is installed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const FF = require('../main/ffmpeg.js');

const tools = FF.locate(null);
const FIXTURE = path.join(__dirname, '..', 'editors', 'cut', 'tests', 'fixtures', 'testsrc-12f-16fps.mp4');

test('a frame rate is read from ffprobe text', () => {
  assert.equal(FF.rate('16/1'), 16);
  assert.equal(FF.rate('30000/1001'), 30000 / 1001);
  assert.equal(FF.rate('24'), 24);
  for (const bad of ['0/0', '16/0', '', null, 'abc', '-5/1', '1/-1']) assert.equal(FF.rate(bad), null, String(bad));
});

test('a run past its time is stopped and says so', async () => {
  // node itself, waiting for ever, stands in for a FFmpeg stuck on an endless stream.
  await assert.rejects(FF.run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 300), /took longer than 0 minutes and was stopped/);
});

test('a Theora export whose FFmpeg cannot run says so in its own words, with no unhandled rejection', async () => {
  const unhandled = [];
  const seen = (e) => unhandled.push(String(e));
  process.on('unhandledRejection', seen);
  const enc = FF.theora({ ffmpeg: path.join(os.tmpdir(), 'no-such-ffmpeg.exe') }, { width: 4, height: 2, fps: 8 });
  await new Promise((r) => setTimeout(r, 200));
  await assert.rejects(enc.frame(new Uint8Array(4 * 2 * 4)), /ENOENT/);
  await assert.rejects(enc.finish(), /ENOENT/);
  await new Promise((r) => setTimeout(r, 50));
  process.off('unhandledRejection', seen);
  assert.deepEqual(unhandled, []);
});

test('temp folders of exports cut short are swept, new ones are left', () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-ogv-'));
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-ff-'));
  const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
  fs.utimesSync(old, past, past);
  assert.ok(FF.sweepTemp() >= 1);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(fresh), true);
  fs.rmSync(fresh, { recursive: true, force: true });
});

test('plain: FFmpeg\'s lines without the path, and the common ones in plain words', () => {
  const file = 'C:\\Users\\x\\forge\\notavideo.mp4';
  assert.equal(FF.plain(new Error(file + ': Invalid data found when processing input'), file).message, 'it is not a video or sound file FFmpeg can read');
  assert.equal(FF.plain(new Error('Error opening input files: Invalid data found when processing input'), file).message, 'it is not a video or sound file FFmpeg can read');
  assert.equal(FF.plain(new Error(file + ': Permission denied'), file).message, 'Windows does not let FFmpeg read it');
  assert.equal(FF.plain(new Error('Something about ' + file + ' went wrong'), file).message, 'Something about notavideo.mp4 went wrong', 'an unknown line keeps its words, not the path');
  assert.equal(FF.plain(new Error(file + ': odd'), file).message, 'odd');
});

test('describe takes the first video stream and says if there is sound', () => {
  const json = { streams: [
    { codec_type: 'audio' },
    { codec_type: 'video', nb_read_frames: '81', avg_frame_rate: '16/1', r_frame_rate: '16/1', width: 832, height: 480 },
  ], format: { duration: '5.062500' } };
  assert.deepEqual(FF.describe(json), { frames: 81, fps: 16, width: 832, height: 480, seconds: 5.0625, audio: true });
  assert.deepEqual(FF.describe({ streams: [{ codec_type: 'audio' }], format: { duration: '2' } }), { frames: null, fps: null, width: null, height: null, seconds: 2, audio: true });
  assert.deepEqual(FF.describe(null), { frames: null, fps: null, width: null, height: null, seconds: null, audio: false });
  assert.equal(FF.describe({ streams: [{ codec_type: 'video', nb_read_frames: 'N/A', avg_frame_rate: '0/0', r_frame_rate: '25/1' }] }).fps, 25, 'r_frame_rate when the average is unknown');
});

test('with FFmpeg: probe, MP4, WAV and Theora', { skip: !tools && 'FFmpeg is not installed' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-fftest-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  await t.test('probe counts the frames', async () => {
    const info = await FF.probe(tools, FIXTURE);
    assert.deepEqual([info.frames, info.fps, info.audio], [12, 16, false]);
  });

  await t.test('a WebM becomes an MP4 with every frame', async () => {
    const webm = path.join(dir, 'a.webm');
    await FF.run(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=10', '-frames:v', '7', '-c:v', 'libvpx-vp9', webm]);
    const mp4 = path.join(dir, 'a.mp4');
    fs.writeFileSync(mp4, await FF.toMp4(tools, webm));
    const info = await FF.probe(tools, mp4);
    assert.deepEqual([info.frames, info.fps, info.width, info.height], [7, 10, 64, 48]);
  });

  await t.test('the sound of a file comes out as WAV', async () => {
    const withSound = path.join(dir, 's.mp4');
    await FF.run(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=22050:duration=0.5', '-c:a', 'aac', withSound]);
    const wav = await FF.toWav(tools, withSound);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(24), 22050, 'its own sample rate');
    await assert.rejects(FF.toWav(tools, FIXTURE), /^Error: There is no sound in testsrc-12f-16fps\.mp4$/, 'a file with no sound says so');
  });

  await t.test('a file FFmpeg cannot read, or with no picture, says so plainly and without its path', async () => {
    const text = path.join(dir, 'notavideo.mp4');
    fs.writeFileSync(text, 'just some words, not a video');
    await assert.rejects(FF.probe(tools, text), (err) => err.message === 'it is not a video or sound file FFmpeg can read');
    await assert.rejects(FF.toMp4(tools, text), (err) => err.message === 'it is not a video or sound file FFmpeg can read');
    const sound = path.join(dir, 'tone.m4a');
    await FF.run(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=22050:duration=0.3', '-c:a', 'aac', sound]);
    await assert.rejects(FF.toMp4(tools, sound), (err) => err.message === 'there is no picture in it, only sound' && !err.message.includes(dir));
  });

  await t.test('a file that points at other files is not followed', async () => {
    // A DASH manifest named .mp4 whose BaseURL is a file the page was never given.
    const secret = path.join(dir, 'secret.mp4');
    fs.copyFileSync(FIXTURE, secret);
    const dash = path.join(dir, 'dash.mp4');
    fs.writeFileSync(dash, '<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT0.75S"'
      + ' profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="video/mp4">'
      + '<Representation id="1" bandwidth="1000" width="64" height="48"><BaseURL>file:' + secret.replace(/\\/g, '/')
      + '</BaseURL></Representation></AdaptationSet></Period></MPD>\n');
    await assert.rejects(FF.probe(tools, dash));
    await assert.rejects(FF.toMp4(tools, dash));
    // An ffconcat list named .mp4 that names a file beside it.
    const list = path.join(dir, 'list.mp4');
    fs.writeFileSync(list, 'ffconcat version 1.0\nfile secret.mp4\n');
    await assert.rejects(FF.probe(tools, list));
    // A real MP4 still opens.
    assert.equal((await FF.probe(tools, secret)).frames, 12);
  });

  await t.test('a WAV becomes Ogg Vorbis that says it has every sample, and nothing else is read', async () => {
    const WAV = require('../editors/wave/src/wav.js');
    // The last page's granule position is how many samples the file has. (FFmpeg's own decoder drops up to 256 at the end
    // of some lengths, measured 2026-12-06 with both FFmpegs here, so what it decodes is not the measure.)
    const granule = (buf) => { const at = buf.lastIndexOf('OggS', buf.length, 'latin1'); return buf.readUInt32LE(at + 10) * 4294967296 + buf.readUInt32LE(at + 6); };
    for (const [rate, channels, samples] of [[44100, 2, 44100], [22050, 1, 12345], [48000, 2, 4801]]) {
      const chs = Array.from({ length: channels }, (_, c) => Float32Array.from({ length: samples }, (_, i) => 0.5 * Math.sin((i * (440 + 110 * c) * 2 * Math.PI) / rate)));
      const ogg = await FF.toOgg(tools, Buffer.from(WAV.encodeWav(chs, rate)), 4);
      assert.equal(ogg.toString('latin1', 0, 4), 'OggS');
      assert.equal(granule(ogg), samples, 'every sample, so a loop has no gap');
      const file = path.join(dir, 'a.ogg');
      fs.writeFileSync(file, ogg);
      const back = await FF.toWav(tools, file);
      assert.deepEqual([back.readUInt32LE(24), back.readUInt16LE(22)], [rate, channels], 'its rate and channels');
    }
    const small = await FF.toOgg(tools, Buffer.from(WAV.encodeWav([new Float32Array(44100)], 44100)), 0);
    const large = await FF.toOgg(tools, Buffer.from(WAV.encodeWav([Float32Array.from({ length: 44100 }, () => Math.random() - 0.5)], 44100)), 10);
    assert.ok(large.length > small.length * 4, 'quality 10 of noise is larger than quality 0 of silence');
    // What is not a WAV never reaches FFmpeg as anything else: a playlist or a concat list that names other files.
    const secret = path.join(dir, 'secret.wav');
    fs.writeFileSync(secret, Buffer.from(WAV.encodeWav([new Float32Array(100)], 8000)));
    for (const bad of [Buffer.from('ffconcat version 1.0\nfile ' + secret.replace(/\\/g, '/') + '\n'), Buffer.from('#EXTM3U\n' + secret + '\n'), Buffer.alloc(10), 'RIFF....WAVE', null, undefined, {}]) {
      await assert.rejects(FF.toOgg(tools, bad, 5), /only a WAV can be made Ogg Vorbis/);
    }
    // A header that says WAV with nothing sound after it is FFmpeg's to refuse, in its own words.
    const broken = Buffer.from(WAV.encodeWav([new Float32Array(100)], 8000)).subarray(0, 44);
    broken.write('junk', 36, 'latin1');
    await assert.rejects(FF.toOgg(tools, broken, 5));
    for (const q of [NaN, -3, 99, '7', undefined]) assert.equal((await FF.toOgg(tools, Buffer.from(WAV.encodeWav([new Float32Array(800)], 8000)), q)).toString('latin1', 0, 4), 'OggS', String(q));
  });

  await t.test('raw frames become Ogg Theora with the same count and rate', async () => {
    const enc = FF.theora(tools, { width: 32, height: 16, fps: 16 });
    const warnings = [];
    const warn = (w) => warnings.push(w.name);
    process.on('warning', warn);
    // Different frames each time: Theora writes a repeated frame as an empty packet, which ffprobe does not count.
    for (let i = 0; i < 9; i++) await enc.frame(new Uint8Array(32 * 16 * 4).fill(i * 20));
    for (let i = 0; i < 12; i++) await enc.frame(new Uint8Array(32 * 16 * 4).fill(200 - i * 7)); // over ten: no listener piles up
    await new Promise((r) => setImmediate(r));
    process.off('warning', warn);
    assert.deepEqual(warnings, [], 'no MaxListenersExceeded');
    const ogv = path.join(dir, 'a.ogv');
    fs.writeFileSync(ogv, await enc.finish());
    const info = await FF.probe(tools, ogv);
    assert.deepEqual([info.frames, info.fps, info.width, info.height], [21, 16, 32, 16]);
    assert.throws(() => FF.theora(tools, { width: 31, height: 16, fps: 16 }), /even sides/);
    assert.throws(() => FF.theora(tools, { width: 32, height: 16, fps: 0 }), /frame rate/);
    const bad = FF.theora(tools, { width: 32, height: 16, fps: 16 });
    await assert.rejects(bad.frame(new Uint8Array(5)), /must be 2048 bytes/);
    bad.cancel();
  });
});
