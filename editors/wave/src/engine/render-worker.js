// Render on a thread of its own, so that the page never freezes. The page (host.js) sends { song, options }
// and gets { progress } now and then, and last { left, right } or { error }. Ended by stopping the worker.
/* global EngineFiles, EngineRender */
'use strict';
importScripts('files.js');
importScripts(...EngineFiles.CORE);

self.onmessage = ({ data: { song, options } }) => {
  try {
    const { left, right } = EngineRender.render(song, { ...options, progress: (progress) => self.postMessage({ progress }) });
    self.postMessage({ left, right }, [left.buffer, right.buffer]);
  } catch (err) {
    self.postMessage({ error: String((err && err.message) || err) });
  }
};
