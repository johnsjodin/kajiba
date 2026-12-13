// FFmpeg for what the browser engine cannot do (design: stage 5): read the
// exact frame count of any video, turn a video Chromium cannot play into an MP4
// it can, take the sound out of any file as WAV, and write Ogg Theora (.ogv),
// which Redot plays, and Ogg Vorbis (.ogg) from a WAV. Node only (child_process),
// tested in node when FFmpeg is there.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const EXE = process.platform === 'win32' ? '.exe' : '';

// Where ffmpeg and ffprobe are: KAJIBA_FFMPEG (a folder) first, then the copy
// that ships with the packaged app (`resources`), then the PATH. Null when none.
function locate(resources) {
  const folders = [];
  if (process.env.KAJIBA_FFMPEG) folders.push(process.env.KAJIBA_FFMPEG);
  if (resources) folders.push(path.join(resources, 'ffmpeg'));
  for (const dir of folders) {
    const ffmpeg = path.join(dir, 'ffmpeg' + EXE);
    const ffprobe = path.join(dir, 'ffprobe' + EXE);
    if (fs.existsSync(ffmpeg) && fs.existsSync(ffprobe)) return { ffmpeg, ffprobe };
  }
  const where = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8' });
  if (where.status === 0) {
    const ffmpeg = where.stdout.split(/\r?\n/)[0].trim();
    const ffprobe = path.join(path.dirname(ffmpeg), 'ffprobe' + EXE);
    if (ffmpeg && fs.existsSync(ffprobe)) return { ffmpeg, ffprobe };
  }
  return null;
}

// How long one run may take: a crafted file (an endless stream, a huge
// claimed size) must not keep FFmpeg busy for ever (security review 2026-11-22).
const TIMEOUT = 10 * 60 * 1000;

// Runs a program and gives { stdout (Buffer), stderr (text) }; throws with the
// last line FFmpeg wrote when it fails, or when it ran past `timeout` ms.
// `input` (bytes) is what it reads from its stdin.
function run(program, args, timeout = TIMEOUT, input = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { windowsHide: true });
    // A program that stops before it has read all of it breaks the pipe: its own last line says why.
    child.stdin.on('error', () => {});
    const out = [];
    const err = [];
    let late = false;
    const timer = setTimeout(() => { late = true; child.kill(); }, timeout);
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const stderr = Buffer.concat(err).toString('utf8');
      if (late) reject(new Error(path.basename(program) + ' took longer than ' + Math.round(timeout / 60000) + ' minutes and was stopped'));
      else if (code === 0) resolve({ stdout: Buffer.concat(out), stderr });
      else reject(new Error(lastLine(stderr) || path.basename(program) + ' stopped with code ' + code));
    });
    child.stdin.end(input || undefined);
  });
}

// The largest file a conversion may write: what an editor can hold anyway
// (a page reads at most 2 GB). FFmpeg stops there instead of filling the disk.
const MAX_OUTPUT = String(2 * 1024 * 1024 * 1024);

// The temp folders FFmpeg's work uses, by their names' start.
const TEMP_PREFIXES = ['kajiba-ff-', 'kajiba-ogv-'];

// Removes temp folders of earlier runs that were cut short (the app closed or
// crashed mid-export) and are older than `age` ms; started with the app.
function sweepTemp(age = 60 * 60 * 1000) {
  const now = Date.now();
  let removed = 0;
  for (const entry of fs.readdirSync(os.tmpdir(), { withFileTypes: true })) {
    if (!entry.isDirectory() || !TEMP_PREFIXES.some((p) => entry.name.startsWith(p))) continue;
    const dir = path.join(os.tmpdir(), entry.name);
    try {
      if (now - fs.statSync(dir).mtimeMs < age) continue;
      fs.rmSync(dir, { recursive: true, force: true });
      removed++;
    } catch (err) {
      // in use or gone: left for next time
    }
  }
  return removed;
}

const lastLine = (text) => text.trim().split(/\r?\n/).filter(Boolean).pop() || '';

// "16/1" or "30000/1001" as a number of frames per second; null when it is not one.
function rate(text) {
  const m = /^(\d+)(?:\/(\d+))?$/.exec(String(text || '').trim());
  if (!m) return null;
  const den = m[2] === undefined ? 1 : Number(m[2]);
  const value = Number(m[1]) / den;
  return den > 0 && value > 0 && Number.isFinite(value) ? value : null;
}

// What ffprobe says about a file's first video stream, read from its JSON:
// { frames, fps, width, height, seconds, audio } (frames from counting them,
// so exact; audio: whether there is a sound stream). Null fields when unknown.
function describe(json) {
  const streams = (json && Array.isArray(json.streams)) ? json.streams : [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.some((s) => s.codec_type === 'audio');
  const given = json && json.format ? json.format.duration : undefined;
  const seconds = given === undefined || given === null || given === '' ? NaN : Number(given);
  if (!video) return { frames: null, fps: null, width: null, height: null, seconds: Number.isFinite(seconds) ? seconds : null, audio };
  const frames = Number(video.nb_read_frames);
  return {
    frames: Number.isInteger(frames) && frames > 0 ? frames : null,
    fps: rate(video.avg_frame_rate) || rate(video.r_frame_rate),
    width: Number(video.width) || null,
    height: Number(video.height) || null,
    seconds: Number.isFinite(seconds) ? seconds : null,
    audio,
  };
}

// What FFmpeg may read a file as: the containers the editors open, from a
// local file only. Without it a file named .mp4 that is a DASH manifest, an
// HLS or an ffconcat list makes FFmpeg read other files (any local path, or a
// URL) past Kajiba's access rules (security review 2026-11-22).
const FORMATS = [
  'mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2', 'matroska', 'webm', 'avi', 'ogg', 'wav', 'w64', 'mp3', 'flac', 'aac',
  'aiff', 'caf', 'au', 'asf', 'mpeg', 'mpegts', 'flv',
].join(',');
const safeInput = (file) => ['-format_whitelist', FORMATS, '-protocol_whitelist', 'file', '-i', file];

// FFmpeg's own last lines, said plainly (UX review 2026-11-22: the status line
// showed "C:\...\x.mp4: Invalid data found when processing input").
const PLAIN = [
  [/Invalid data found when processing input/i, 'it is not a video or sound file FFmpeg can read'],
  [/No such file or directory/i, 'the file is not there any more'],
  [/Permission denied/i, 'Windows does not let FFmpeg read it'],
];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// An error from a run on `file` in words for the status line: the path left out
// (the editor names the file itself), and the common lines said plainly.
function plain(err, file) {
  const base = path.basename(file);
  const text = String((err && err.message) || err).split(file).join(base).replace(new RegExp('^' + escapeRe(base) + ':\\s*'), '');
  const known = PLAIN.find(([re]) => re.test(text));
  return new Error(known ? known[1] : text);
}

async function probe(tools, file) {
  let stdout;
  try {
    ({ stdout } = await run(tools.ffprobe, [
      '-v', 'error', '-count_frames', '-show_entries',
      'stream=codec_type,nb_read_frames,avg_frame_rate,r_frame_rate,width,height:format=duration',
      '-of', 'json', ...safeInput(file),
    ]));
  } catch (err) {
    throw plain(err, file);
  }
  return describe(JSON.parse(stdout.toString('utf8')));
}

// A temp file that is removed after `fn` has used it.
async function withTemp(ext, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-ff-'));
  try {
    return await fn(path.join(dir, 'out' + ext));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// The video as an MP4 (H.264, every frame kept, nearly lossless) that the
// editor's own reader understands; no sound.
// A file with no picture in it says so, instead of FFmpeg's "Error opening output files".
function toMp4(tools, file) {
  return withTemp('.mp4', async (out) => {
    try {
      await run(tools.ffmpeg, ['-v', 'error', '-y', ...safeInput(file), '-map', '0:v:0', '-an', '-c:v', 'libx264', '-crf', '12', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough', '-fs', MAX_OUTPUT, out]);
    } catch (err) {
      const info = await probe(tools, file).catch(() => null);
      if (info && !info.width) throw new Error('there is no picture in it' + (info.audio ? ', only sound' : ''));
      throw plain(err, file);
    }
    return fs.readFileSync(out);
  });
}

// The first sound stream as a 16-bit WAV at its own rate and channel count.
// A file with no sound in it says so, instead of FFmpeg's "Error opening output files".
function toWav(tools, file) {
  return withTemp('.wav', async (out) => {
    try {
      await run(tools.ffmpeg, ['-v', 'error', '-y', ...safeInput(file), '-map', '0:a:0', '-vn', '-c:a', 'pcm_s16le', '-fs', MAX_OUTPUT, out]);
    } catch (err) {
      const info = await probe(tools, file).catch(() => null);
      if (info && !info.audio) throw new Error('There is no sound in ' + path.basename(file));
      throw plain(err, file);
    }
    return fs.readFileSync(out);
  });
}

// The frames of a clip from Cut's Create (PNGs, in order) as one MP4 that says how it was made (`text`, which Cut reads back as the
// file's comment). Nearly lossless, since the clip is cut and exported again. The colours are written in video's own range and named,
// as Cut's exports are, so that the frames look the same in Cut as they did when they were made.
function fromFrames(tools, frames, { fps, text }) {
  return withTemp('.mp4', async (out) => {
    await run(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-framerate', String(fps), '-protocol_whitelist', 'pipe', '-i', 'pipe:0',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
      '-c:v', 'libx264', '-crf', '10', '-preset', 'fast', '-metadata', 'comment=' + String(text).replace(/\0/g, ''), '-movflags', '+faststart', out], TIMEOUT, Buffer.concat(frames));
    return fs.readFileSync(out);
  });
}

// A WAV as Ogg Vorbis, the format Godot and Redot want for music: a small file that loops with no gap. `quality` is
// Vorbis's own, 0 to 10 (OGG_QUALITY when it is not a number). The bytes come from a page, so FFmpeg reads them as a WAV
// and nothing else (`-f wav`, from the pipe only), and what is not one is refused before FFmpeg starts.
const OGG_QUALITY = 5;
const isWav = (bytes) => bytes.length >= 44 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE';
function toOgg(tools, wav, quality) {
  const bytes = Buffer.isBuffer(wav) ? wav : wav instanceof Uint8Array ? Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength) : null;
  if (!bytes || !isWav(bytes)) return Promise.reject(new Error('only a WAV can be made Ogg Vorbis'));
  const given = Number(quality), q = Math.min(10, Math.max(0, Math.round(Number.isFinite(given) ? given : OGG_QUALITY)));
  return withTemp('.ogg', async (out) => {
    await run(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'wav', '-protocol_whitelist', 'pipe', '-i', 'pipe:0', '-map', '0:a:0',
      '-c:a', 'libvorbis', '-q:a', String(q), '-fs', MAX_OUTPUT, out], TIMEOUT, bytes);
    return fs.readFileSync(out);
  });
}

// Ogg Theora from raw RGBA frames, fed one at a time:
//   const t = theora(tools, { width, height, fps }); t.frame(rgba) ...; const bytes = await t.finish();
// `quality` is Theora's 0 to 10 (default 8).
function theora(tools, { width, height, fps, quality }) {
  if (!(width > 0 && height > 0 && width % 2 === 0 && height % 2 === 0)) throw new Error('Theora needs even sides, not ' + width + ' x ' + height);
  if (!(fps > 0 && fps <= 120)) throw new Error('Theora needs a frame rate from 1 to 120, not ' + fps);
  const q = Math.min(10, Math.max(0, Math.round(quality === undefined ? 8 : quality)));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-ogv-'));
  const out = path.join(dir, 'out.ogv');
  const child = spawn(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', width + 'x' + height,
    '-r', String(fps), '-i', '-', '-c:v', 'libtheora', '-q:v', String(q), '-pix_fmt', 'yuv420p', out], { windowsHide: true });
  const err = [];
  child.stderr.on('data', (chunk) => err.push(chunk));
  // A broken pipe reaches the writes' callbacks; the stream's own error event
  // would otherwise be thrown in the main process.
  child.stdin.on('error', () => {});
  let failure = null;
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(lastLine(Buffer.concat(err).toString('utf8')) || 'ffmpeg stopped with code ' + code))));
  });
  // Seen at once, so a FFmpeg that dies is never an unhandled rejection, and
  // the next frame gets FFmpeg's own words, not "write EPIPE" (code review 2026-11-22).
  done.catch((e) => { failure = e; });
  const size = width * height * 4;
  let frames = 0;
  return {
    // Resolves when FFmpeg has taken the frame (so memory does not pile up).
    frame(rgba) {
      if (!rgba || rgba.length !== size) return Promise.reject(new Error('A frame must be ' + size + ' bytes of RGBA, not ' + (rgba ? rgba.length : 0)));
      if (failure) return Promise.reject(failure);
      frames++;
      // The write's own callback says when FFmpeg has taken the frame, or that
      // it could not: no listener is left behind per frame (one per frame made
      // Node warn after ten, the Cut agent found).
      return new Promise((resolve, reject) => {
        child.stdin.write(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.length), (e) => {
          if (!e) resolve();
          else done.then(() => reject(e), reject); // FFmpeg stopped: its own last line says why
        });
      });
    },
    async finish() {
      child.stdin.end();
      try {
        await done;
        if (!frames) throw new Error('No frames to write');
        return fs.readFileSync(out);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    cancel() {
      child.kill();
      done.catch(() => {}).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
    },
  };
}

module.exports = { locate, run, rate, describe, plain, probe, toMp4, fromFrames, toWav, toOgg, OGG_QUALITY, theora, sweepTemp, TEMP_PREFIXES };
