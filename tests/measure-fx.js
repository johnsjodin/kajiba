'use strict';
// Measures the effects with FFmpeg, a tool that shares no code with the app:
// test sounds are made by ffmpeg, run through fx.js, written as WAV and read
// back by ffmpeg (volumedetect, silencedetect, astats). Not part of `npm test`,
// since it needs ffmpeg on the path. Run: node tests/measure-fx.js
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const FX = require('../src/fx.js');
const WAV = require('../src/wav.js');

const TMP = path.join(__dirname, '..', 'tmp');
fs.mkdirSync(TMP, { recursive: true });
const SR = 44100;
const file = (name) => path.join(TMP, 'measure-' + name + '.wav');

function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stderr;
}

// A test sound made by ffmpeg from a lavfi expression.
function make(name, lavfi, channels) {
  ffmpeg(['-f', 'lavfi', '-i', lavfi, '-ac', String(channels || 1), '-ar', String(SR), '-c:a', 'pcm_s16le', file(name)]);
  return read(name);
}

// Reads the 16-bit WAV files this script and ffmpeg write.
function read(name) {
  const b = fs.readFileSync(file(name));
  let at = 12;
  let nch = 1;
  while (at < b.length) {
    const id = b.toString('ascii', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') nch = b.readUInt16LE(at + 10);
    if (id === 'data') {
      const n = Math.floor(Math.min(size, b.length - at - 8) / 2 / nch);
      const chs = Array.from({ length: nch }, () => new Float32Array(n));
      for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) chs[c][i] = b.readInt16LE(at + 8 + (i * nch + c) * 2) / 32768;
      return chs;
    }
    at += 8 + size + (size & 1);
  }
  throw new Error('no data in ' + name);
}

function write(name, chs) {
  fs.writeFileSync(file(name), Buffer.from(WAV.encodeWav(chs, SR)));
}

function probe(name) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=channels,sample_rate,duration', '-of', 'csv=p=0', file(name)], { encoding: 'utf8' });
  const [rate, channels, duration] = out.trim().split(',');
  return { rate: Number(rate), channels: Number(channels), duration: Number(duration) };
}

// Mean and peak level in dB, of the whole file or of a part of it.
function level(name, from, to) {
  const part = from === undefined ? [] : ['-ss', String(from), '-to', String(to)];
  const out = ffmpeg([...part, '-i', file(name), '-af', 'volumedetect', '-f', 'null', '-']);
  return { mean: Number(/mean_volume: (-?[\d.]+|-inf)/.exec(out)[1]), max: Number(/max_volume: (-?[\d.]+|-inf)/.exec(out)[1]) };
}

function silences(name) {
  const out = ffmpeg(['-i', file(name), '-af', 'silencedetect=noise=-50dB:d=0.05', '-f', 'null', '-']);
  const starts = [...out.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...out.matchAll(/silence_end: (-?[\d.]+)/g)].map((m) => Number(m[1]));
  return starts.map((s, i) => ({ s, e: ends[i] }));
}

const rows = [];
let failed = 0;
function check(what, got, ok) {
  rows.push((ok ? 'ok    ' : 'WRONG ') + what + ': ' + got);
  if (!ok) failed++;
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// ---------- 1. trim silence ----------
{
  const chs = make('pad-tone', 'aevalsrc=if(between(t\\,0.5\\,1.5)\\,0.5*sin(2*PI*440*t)\\,0):d=2');
  write('trim', FX.trimSilence(chs, -50));
  const d = probe('trim').duration;
  check('trim silence, 0.5 s + 1 s tone + 0.5 s', d.toFixed(4) + ' s (1.0 expected)', near(d, 1, 0.002));
  check('trim silence leaves no silence', silences('trim').length + ' silent stretches', silences('trim').length === 0);
}

// ---------- 2. insert silence ----------
{
  const chs = make('tone', 'sine=frequency=440:duration=1');
  write('insert', FX.insertSilence(chs, Math.round(0.4 * SR), Math.round(0.3 * SR)));
  const d = probe('insert').duration;
  const s = silences('insert');
  check('insert 0.3 s of silence at 0.4 s', d.toFixed(4) + ' s long, silence ' + (s[0] ? s[0].s.toFixed(3) + ' to ' + s[0].e.toFixed(3) : 'none'),
    near(d, 1.3, 0.001) && s.length === 1 && near(s[0].s, 0.4, 0.005) && near(s[0].e, 0.7, 0.005));
}

// ---------- 3. channels ----------
{
  const chs = make('stereo', 'aevalsrc=0.5*sin(2*PI*440*t)|0.1*sin(2*PI*880*t):d=1', 2);
  const chLevel = (name, c) => {
    const out = ffmpeg(['-i', file(name), '-af', 'pan=mono|c0=c' + c + ',volumedetect', '-f', 'null', '-']);
    return Number(/max_volume: (-?[\d.]+)/.exec(out)[1]);
  };
  write('swap', FX.swapChannels(chs));
  check('swap channels', 'left ' + chLevel('swap', 0) + ' dB, right ' + chLevel('swap', 1) + ' dB (was -6.0 and -20.0)',
    near(chLevel('swap', 0), -20, 0.2) && near(chLevel('swap', 1), -6, 0.2));
  write('mono', FX.toMono(chs));
  check('to mono', probe('mono').channels + ' channel, ' + probe('mono').duration + ' s', probe('mono').channels === 1 && near(probe('mono').duration, 1, 0.001));
  write('to-stereo', FX.toStereo(FX.toMono(chs)));
  check('to stereo', probe('to-stereo').channels + ' channels, left ' + chLevel('to-stereo', 0) + ' right ' + chLevel('to-stereo', 1),
    probe('to-stereo').channels === 2 && chLevel('to-stereo', 0) === chLevel('to-stereo', 1));
}

// ---------- 4. seamless loop ----------
{
  // A low hum with some noise, three seconds: looped as it is, the end and the start do not meet.
  const chs = make('ambience', 'aevalsrc=0.4*sin(2*PI*50.3*t)+0.02*(random(0)*2-1):d=3');
  const fade = Math.round(0.5 * SR);
  const out = FX.seamlessLoop(chs, fade);
  // The seam, played: the last half second followed by the first half second.
  const seam = (c) => [Float32Array.from([...c[0].subarray(c[0].length - SR / 2), ...c[0].subarray(0, SR / 2)])];
  write('loop-seam', seam(out));
  write('raw-seam', seam(chs));
  // The largest step from one sample to the next, measured by ffmpeg.
  const maxDiff = (name) => Number(/Max difference: ([\d.]+)/.exec(ffmpeg(['-i', file(name), '-af', 'astats', '-f', 'null', '-']))[1]);
  write('loop', out);
  const inside = maxDiff('loop');
  const atSeam = maxDiff('loop-seam');
  const before = maxDiff('raw-seam');
  check('seamless loop, largest step across the seam', atSeam.toFixed(5) + ' (inside the sound ' + inside.toFixed(5) + ', without the fade ' + before.toFixed(5) + ')',
    atSeam <= inside * 1.05 && before > inside * 2);
  check('seamless loop length', probe('loop').duration.toFixed(4) + ' s (3 s less the 0.5 s fade)', near(probe('loop').duration, 2.5, 0.001));
  const lv = level('loop', 0, 0.5).mean - level('loop', 1, 2).mean;
  check('seamless loop, level in the fade against the rest', lv.toFixed(1) + ' dB', Math.abs(lv) < 2.5);
}

// ---------- 5. filters ----------
{
  const tone = (hz) => make('tone-' + hz, 'sine=frequency=' + hz + ':duration=1');
  const through = (fx, cutoff, hz) => {
    const chs = tone(hz);
    write('filtered', fx(chs, cutoff, SR));
    return level('filtered', 0.5, 1).mean - level('tone-' + hz, 0.5, 1).mean;
  };
  const lp = [250, 1000, 2000, 4000].map((hz) => through(FX.lowpass, 1000, hz));
  check('cut treble at 1000 Hz: 250, 1000, 2000, 4000 Hz', lp.map((v) => v.toFixed(1)).join(', ') + ' dB (0, -3, -24, -48 expected)',
    near(lp[0], 0, 0.3) && near(lp[1], -3, 0.5) && near(lp[2], -24, 1.5) && near(lp[3], -48, 2.5));
  const hp = [4000, 1000, 500, 250].map((hz) => through(FX.highpass, 1000, hz));
  check('cut bass at 1000 Hz: 4000, 1000, 500, 250 Hz', hp.map((v) => v.toFixed(1)).join(', ') + ' dB (0, -3, -24, -48 expected)',
    near(hp[0], 0, 0.3) && near(hp[1], -3, 0.5) && near(hp[2], -24, 1.5) && near(hp[3], -48, 2.5));
}

// ---------- 6. bit crush ----------
{
  const chs = make('tone', 'sine=frequency=440:duration=1');
  write('crush', FX.crush(chs, 4, 1));
  const out = ffmpeg(['-i', file('crush'), '-af', 'astats', '-f', 'null', '-']);
  const depth = /Bit depth: (\d+)\/(\d+)/.exec(out);
  check('crush to 4 bits, bit depth as ffmpeg sees it', depth ? depth[0] : 'not reported', !!depth && Number(depth[1]) <= 4);
  // Held samples: at a quarter of the rate, three steps in four are zero.
  write('hold', FX.crush(chs, 16, 0.25));
  const held = read('hold')[0];
  let same = 0;
  for (let i = 1; i < held.length; i++) if (held[i] === held[i - 1]) same++;
  check('crush to a quarter of the rate', (100 * same / held.length).toFixed(1) + ' % of the samples repeat the one before (75 expected)', near(same / held.length, 0.75, 0.01));
}

// ---------- 7. echo ----------
{
  // A beep of 50 ms, then silence: the echoes should come 0.25 s apart, 6 dB down each time.
  const chs = make('beep', 'aevalsrc=if(lt(t\\,0.05)\\,0.5*sin(2*PI*1000*t)\\,0):d=0.2');
  const delay = Math.round(0.25 * SR);
  write('echo', FX.echo(chs, delay, 0.5, 1, FX.echoTail(delay, 0.5, SR)));
  const lv = [0, 0.25, 0.5, 0.75, 1].map((t) => level('echo', t, t + 0.05).max);
  const steps = lv.slice(2).map((v, i) => v - lv[i + 1]);
  check('echo, peaks at 0, 0.25, 0.5, 0.75, 1 s', lv.map((v) => v.toFixed(1)).join(', ') + ' dB',
    near(lv[1], lv[0], 0.2) && steps.every((s) => near(s, -6.02, 0.3)));
  check('echo, silent between the repeats', level('echo', 0.1, 0.24).max + ' dB', level('echo', 0.1, 0.24).max < -80);
  check('echo length with the tail', probe('echo').duration.toFixed(3) + ' s (0.2 + 2.5 expected)', near(probe('echo').duration, 2.7, 0.001));
}

// ---------- 10. generator ----------
{
  write('gen-sine', [FX.generate(SR, { wave: 'sine', freq: 1000, seconds: 1, level: 0.5 })]);
  const lv = level('gen-sine', 0.1, 0.9);
  check('generated sine at half level', 'peak ' + lv.max + ' dB, mean ' + lv.mean + ' dB (-6.0 and -9.0 expected)', near(lv.max, -6.02, 0.1) && near(lv.mean, -9.03, 0.1));
  // Which frequency: a narrow band-pass around 1000 Hz keeps it, one around 3000 Hz does not.
  const band = (name, hz) => {
    const out = ffmpeg(['-ss', '0.1', '-to', '0.9', '-i', file(name), '-af', 'bandpass=f=' + hz + ':width_type=h:w=50,volumedetect', '-f', 'null', '-']);
    return Number(/mean_volume: (-?[\d.]+)/.exec(out)[1]);
  };
  check('generated sine is at 1000 Hz', 'in the band at 1000 Hz ' + band('gen-sine', 1000) + ' dB, at 3000 Hz ' + band('gen-sine', 3000) + ' dB',
    band('gen-sine', 1000) > -11 && band('gen-sine', 3000) < -40);
  write('gen-sweep', [FX.generate(SR, { wave: 'sine', freq: 200, freqEnd: 3200, seconds: 2, level: 0.5 })]);
  const part = (hz, from, to) => {
    const out = ffmpeg(['-ss', String(from), '-to', String(to), '-i', file('gen-sweep'), '-af', 'bandpass=f=' + hz + ':width_type=h:w=100,volumedetect', '-f', 'null', '-']);
    return Number(/max_volume: (-?[\d.]+)/.exec(out)[1]);
  };
  check('sweep 200 to 3200 Hz passes 800 Hz in the middle', '800 Hz band: ' + part(800, 0.9, 1.1) + ' dB in the middle, ' + part(800, 0, 0.3) + ' dB at the start, ' + part(800, 1.7, 2) + ' dB at the end',
    part(800, 0.9, 1.1) > -10 && part(800, 0, 0.3) < -25 && part(800, 1.7, 2) < -25);
  write('gen-noise', [FX.generate(SR, { wave: 'noise', seconds: 1, level: 0.5, seed: 3 })]);
  check('generated noise', 'peak ' + level('gen-noise').max + ' dB, mean ' + level('gen-noise').mean + ' dB (-6.0 and -10.8 expected)',
    near(level('gen-noise').max, -6.02, 0.1) && near(level('gen-noise').mean, -10.79, 0.3));
  check('generated length', probe('gen-noise').duration + ' s', near(probe('gen-noise').duration, 1, 0.0001));
}

// ---------- 11. reverb ----------
{
  const chs = make('burst', 'aevalsrc=if(lt(t\\,0.1)\\,0.5*(random(0)*2-1)\\,0):d=0.3');
  write('reverb', FX.reverb(chs, SR, { decay: 1, mix: 1, damp: 0, tail: SR * 2 }));
  const a = level('reverb', 0.4, 0.5).mean;
  const b = level('reverb', 0.9, 1.0).mean;
  check('room, decay 1 s: fall over half a second', (b - a).toFixed(1) + ' dB (-30 expected)', near(b - a, -30, 6));
  write('reverb-dry', FX.reverb(chs, SR, { mix: 0, tail: 0 }));
  check('room at mix 0 is the dry sound', level('reverb-dry').mean + ' dB against ' + level('burst').mean + ' dB', level('reverb-dry').mean === level('burst').mean);
}

// ---------- 8. mix in ----------
{
  const a = make('tone-440', 'sine=frequency=440:duration=2');
  const b = make('tone-2000', 'sine=frequency=2000:duration=0.5');
  write('mix', FX.mixIn(a, Math.round(1 * SR), b, 1));
  const band = (from, to) => {
    const out = ffmpeg(['-ss', String(from), '-to', String(to), '-i', file('mix'), '-af', 'bandpass=f=2000:width_type=h:w=100,volumedetect', '-f', 'null', '-']);
    return Number(/mean_volume: (-?[\d.]+)/.exec(out)[1]);
  };
  check('mix in a 2000 Hz tone at 1 s for 0.5 s', '2000 Hz band: ' + band(0.2, 0.9) + ' dB before, ' + band(1.1, 1.4) + ' dB during, ' + band(1.6, 2) + ' dB after',
    band(0.2, 0.9) < -50 && band(1.1, 1.4) > -25 && band(1.6, 2) < -50);
  check('mix keeps the length', probe('mix').duration + ' s', near(probe('mix').duration, 2, 0.001));
}

// ---------- 9. split at silence ----------
{
  const chs = make('beeps', 'aevalsrc=if(lt(mod(t\\,0.6)\\,0.2)\\,0.5*sin(2*PI*880*t)\\,0):d=1.8');
  const pieces = FX.findSounds(chs, { thresholdDb: -50, minSilence: 0.1 * SR });
  const theirs = silences('beeps');
  check('split at silence, three beeps', pieces.map((p) => (p.s / SR).toFixed(3) + ' to ' + (p.e / SR).toFixed(3)).join(', ')
    + ' (ffmpeg hears silence ' + theirs.map((s) => s.s.toFixed(3) + ' to ' + (s.e === undefined ? 'end' : s.e.toFixed(3))).join(', ') + ')',
  pieces.length === 3 && pieces.every((p, i) => near(p.s / SR, i * 0.6, 0.003) && near(p.e / SR, i * 0.6 + 0.2, 0.003)));
}

console.log(rows.join('\n'));
console.log(failed ? failed + ' WRONG' : 'All as expected');
for (const f of fs.readdirSync(TMP)) if (f.startsWith('measure-')) fs.unlinkSync(path.join(TMP, f));
process.exitCode = failed ? 1 : 0;
