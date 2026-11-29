// What takes long, on a thread of its own, so that the page never freezes. For Render, the page (host.js)
// sends { song, options } and gets { progress } now and then, and last { left, right } or { error }. It is
// ended by stopping the worker. For a recorded sound that is to be made ready (recorded.js), the page sends
// { prepare: the sound } and gets { sound } or { error }.
/* global EngineFiles, EngineRender, EngineRecorded */
'use strict';
importScripts('files.js');
importScripts(...EngineFiles.CORE);

self.onmessage = ({ data: { prepare, song, options } }) => {
  try {
    if (prepare) {
      const sound = EngineRecorded.prepare(prepare);
      self.postMessage({ sound }, EngineRecorded.buffersOf(sound));
      return;
    }
    const { left, right } = EngineRender.render(song, { ...options, progress: (progress) => self.postMessage({ progress }) });
    self.postMessage({ left, right }, [left.buffer, right.buffer]);
  } catch (err) {
    self.postMessage({ error: String((err && err.message) || err) });
  }
};
