// How Cut opens a file: which files are videos and which are projects, when a
// video goes through FFmpeg (kajiba.media) before it is read, what the frame
// count is taken from, and the sentences about it. No browser APIs, so it runs
// in node tests.
(function (root) {
  'use strict';

  const VIDEOS = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'ogv'];

  // The filters of the Open file dialog.
  const FILTERS = [
    { name: 'Videos and Cut projects', extensions: VIDEOS.concat('json') },
    { name: 'Videos', extensions: VIDEOS },
    { name: 'Cut projects', extensions: ['json'] },
  ];

  const isProjectFile = (name) => /\.json$/i.test(String(name));

  // How a video is read: 'read' as it is, or 'convert' (FFmpeg makes an MP4 of
  // it first). `mp4` is whether Cut's own reader understood the file's header
  // (MP4.info), `ffmpeg` whether FFmpeg is there, `path` whether the file is on
  // disk (FFmpeg reads it from there). Any other kind of file goes through
  // FFmpeg when it can: Chromium plays some of them (WebM) but not others
  // (AVI, most MKV), and its frame count would only be a guess.
  function plan({ mp4, ffmpeg, path }) {
    return !mp4 && ffmpeg && path ? 'convert' : 'read';
  }

  // After the browser engine could not play a file read as it was: whether to
  // try again through FFmpeg (an MP4 in a codec Chromium does not play).
  const retry = ({ converted, ffmpeg, path }) => !converted && !!ffmpeg && !!path;

  // The header Seq.readPlan believes, from what FFmpeg's probe counted: exact
  // frames and rate, or null when it counted nothing.
  function header(probe) {
    if (!probe || !Number.isInteger(probe.frames) || probe.frames < 1 || !(probe.fps > 0)) return null;
    return { frames: probe.frames, fps: probe.fps };
  }

  // Why a file could not be read, with what would have helped.
  function failure(message, { ffmpeg, converted }) {
    return !ffmpeg && !converted ? message + '. FFmpeg is not there to turn it into an MP4' : message;
  }

  // The note on a file whose frame count is worked out from its length.
  const guessNote = (name, ffmpeg) => name + ': frame count worked out from the frame rate box'
    + (ffmpeg ? '' : ' (FFmpeg is not there to count the frames)');

  // A path in `dir`, with the separator the folder already uses.
  const join = (dir, name) => String(dir).replace(/[\\/]+$/, '') + (String(dir).includes('\\') ? '\\' : '/') + name;

  // The project a project.json opened as a file belongs to, when it is Cut's
  // project in the projects folder (`root`/<name>/video/project.json); else null.
  function projectOf(file, rootDir) {
    if (!file || !rootDir) return null;
    const parts = String(file).split(/[\\/]+/).filter(Boolean);
    const base = String(rootDir).split(/[\\/]+/).filter(Boolean);
    if (parts.length !== base.length + 3) return null;
    const same = (a, b) => a.toLowerCase() === b.toLowerCase(); // Windows: one folder, any case
    if (!base.every((part, i) => same(part, parts[i]))) return null;
    const [name, folder, project] = parts.slice(base.length);
    return name && same(folder, 'video') && same(project, 'project.json') ? name : null;
  }

  const api = { VIDEOS, FILTERS, isProjectFile, plan, retry, header, failure, guessNote, join, projectOf };
  root.Opening = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
