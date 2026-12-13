// What Bloom's copy of unsaved work holds (shared/recover.js says when one is due): the picture as its project would have it, with a
// PNG for each layer. A step's pixels never change (src/undo.js), so a layer is made a PNG once, and a copy after a stroke writes
// that layer only. The PNGs are made on a thread of their own (src/copies-worker.js): on the page a 4096 x 4096 layer held
// everything up for 0.66 s (measured 2026-12-13).
/* global BloomProject, createImageBitmap, Worker */
(function (root) {
  'use strict';

  // encode(canvas): the PNG's bytes, of the canvas as it is when this is called.
  function encoder() {
    const waiting = new Map();
    let thread = null, next = 1;
    function start() {
      thread = new Worker('src/copies-worker.js');
      thread.onmessage = ({ data }) => {
        const { resolve, reject } = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.error) reject(new Error(data.error));
        else resolve(data.bytes);
      };
      thread.onerror = () => {
        for (const { reject } of waiting.values()) reject(new Error('the pictures could not be written'));
        waiting.clear();
        thread.terminate();
        thread = null;
      };
    }
    return async (canvas) => {
      const bitmap = await createImageBitmap(canvas);
      if (!thread) start();
      return new Promise((resolve, reject) => {
        const id = next++;
        waiting.set(id, { resolve, reject });
        thread.postMessage({ id, bitmap }, [bitmap]);
      });
    };
  }

  function create({ recovery, fingerprint, encode = encoder() }) {
    const run = Date.now().toString(36); // names no copy opened here has
    let files = new WeakMap(), made = 0; // a step's pixels to the file that has them

    // `state`: a step's { doc, snaps, name, source } (src/app.js). fresh: there is no copy, so none of its files either.
    async function write({ doc, snaps, name, source }, project, fresh) {
      if (fresh) files = new WeakMap();
      const layers = doc.layers.map((layer) => snaps.get(layer.id));
      for (const snap of layers) {
        if (files.has(snap)) continue;
        // A step that has fallen out of the history gives its pixels up (src/app.js, record): the next copy is of what came after.
        if (!snap.canvas.width) return false;
        const bytes = await encode(snap.canvas), file = BloomProject.FOLDER + '/' + run + '-' + ++made + '.png';
        await recovery.write('bloom', file, bytes);
        files.set(snap, { name: file, ...(await fingerprint(bytes)) });
      }
      const prints = layers.map((snap) => files.get(snap));
      await recovery.save('bloom', { label: name, project, files: prints.map((p) => p.name), data: JSON.stringify(BloomProject.build(doc, prints, name, source)) });
      // The files it does not use are gone now (main/recovery.js).
      files = new WeakMap(layers.map((snap, i) => [snap, prints[i]]));
      return true;
    }
    return { write };
  }

  root.BloomCopies = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.BloomCopies;
})(typeof globalThis !== 'undefined' ? globalThis : this);
