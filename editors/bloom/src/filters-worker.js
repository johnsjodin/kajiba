// The filters and the background removal on a thread of their own, so that
// the page never freezes while they work (app.js, "the shown changes' own
// thread"). The page hands over the layer once ({ type: 'source', data, width,
// height }) and then asks for runs ({ type: 'run', job, kind, settings }); each
// answer is { job, data, extra } or { job, error }. A newer setting does not
// wait for a run under way: the page stops this worker and starts another.
/* global Work */
'use strict';
importScripts('adjust.js', 'filters.js', 'matte.js', 'work.js');

let source = null;

self.onmessage = (ev) => {
  const ask = ev.data;
  if (ask.type === 'source') {
    source = ask;
    return;
  }
  try {
    if (!source) throw new Error('the layer was not handed over');
    const out = new Uint8ClampedArray(source.data.length);
    const extra = Work.run(ask.kind, source.data, source.width, source.height, ask.settings, out);
    self.postMessage({ job: ask.job, data: out, extra }, [out.buffer]);
  } catch (err) {
    self.postMessage({ job: ask.job, error: String((err && err.message) || err) });
  }
};
