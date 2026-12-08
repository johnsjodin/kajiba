// What takes long, on a thread of its own, so that the page never freezes. For Render, the page (host.js)
// sends { song, options } and gets { progress } now and then, and last { left, right, loopStart } or { error }. It is
// ended by stopping the worker. For a recorded sound that is to be made ready (recorded.js), the page sends
// { prepare: the sound } and gets { sound } or { error }. For one of Edit's long changes (Pitch and Length), it sends
// { change: { name, args } }, where name is one of CHANGES below, a function of ../dsp.js, and args are all of what it takes
// before its progress. It gets { progress } and last { chs } or { error }.
/* global EngineFiles, EngineRender, EngineRecorded, DSP */
'use strict';
importScripts('files.js');
importScripts(...EngineFiles.CORE);

const CHANGES = ['resample', 'stretch', 'pitchShift'];

self.onmessage = ({ data: { prepare, change, song, options } }) => {
  try {
    if (change) {
      if (!CHANGES.includes(change.name)) throw new Error('There is no change called ' + change.name + '.');
      if (!self.DSP) importScripts('../dsp.js');
      let said = -1; // whole percents, not each time
      const chs = DSP[change.name](...change.args, (done) => {
        const now = Math.floor(done * 100);
        if (now !== said) self.postMessage({ progress: (said = now) / 100 });
      });
      self.postMessage({ chs }, chs.map((ch) => ch.buffer));
      return;
    }
    if (prepare) {
      const sound = EngineRecorded.prepare(prepare);
      self.postMessage({ sound }, EngineRecorded.buffersOf(sound));
      return;
    }
    const { left, right, loopStart } = EngineRender.render(song, { ...options, progress: (progress) => self.postMessage({ progress }) });
    self.postMessage({ left, right, loopStart }, [left.buffer, right.buffer]);
  } catch (err) {
    self.postMessage({ error: String((err && err.message) || err) });
  }
};
