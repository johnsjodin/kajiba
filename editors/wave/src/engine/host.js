// What the page uses to play and render songs: starts the engine's AudioWorklet (live) and Worker (Render)
// and talks to them. The sound itself is all in the engine's files. Not loaded in node.
/* global EngineFiles, EngineScore, AudioContext, AudioWorkletNode */
(function (root) {
  'use strict';

  const RATE = 44100; // songs always have this, live and rendered (docs/wave-compose.md)
  const HERE = new URL('.', document.currentScript.src).href;

  // The engine, live. `onAt` is given what the worklet reports (see report() there), `out` is an audio node
  // to play through (the speakers when it is left out). Call open() from a click or a key, or the browser
  // keeps it silent.
  class Live {
    constructor({ onAt = () => {} } = {}) {
      this.onAt = onAt;
      this.opening = null;
      this.context = null;
      this.node = null;
      this.volume = null;
    }

    open() {
      if (!this.opening) {
        this.opening = this.start().catch((err) => {
          this.opening = null; // it can be tried again
          this.close();
          throw err;
        });
      }
      return this.opening;
    }

    async start() {
      this.context = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      const { audioWorklet } = this.context;
      for (const file of [...EngineFiles.CORE, 'worklet.js']) await audioWorklet.addModule(HERE + file);
      this.node = new AudioWorkletNode(this.context, 'wave-engine', { numberOfInputs: 0, outputChannelCount: [2] });
      this.volume = new GainNode(this.context);
      const ready = new Promise((resolve, reject) => {
        this.node.port.onmessage = ({ data }) => {
          if (data.type === 'ready') resolve();
          else if (data.type === 'at') this.onAt(data);
          else if (data.type === 'tap' && this.onTap) this.onTap(data);
        };
        this.node.onprocessorerror = () => reject(new Error('The sound engine stopped.'));
      });
      await ready; // it has warmed up, and nothing has been heard
      this.node.connect(this.volume).connect(this.context.destination);
      await this.context.resume();
    }

    async close() {
      const { context } = this;
      this.context = this.node = this.volume = this.opening = null;
      if (context) await context.close();
    }

    // How long after it is worked out the sound is heard, as far as the browser knows (seconds).
    get latency() { return this.context ? this.context.outputLatency || this.context.baseLatency || 0 : 0; }

    send(message, transfer = []) { this.node.port.postMessage(message, transfer); }

    setSong(song) { this.send({ type: 'song', song }); }

    setScore(song, order) {
      const score = EngineScore.scoreOf(song, order);
      this.send({ type: 'score', score }, [score.rows.buffer]);
    }

    play(from = 0, loop = null) { this.send({ type: 'play', from, loop }); }
    stop() { this.send({ type: 'stop' }); }
    noteOn(track, id, key, strength) { this.send({ type: 'on', track, id, key, strength }); }
    noteOff(track, id) { this.send({ type: 'off', track, id }); }
  }

  // Renders on a thread of its own (the options are in render.js). Gives { done, stop }: `done` is a promise
  // of { left, right }, and stop() ends it, after which `done` fails with an AbortError.
  function render(song, options = {}, onProgress = () => {}) {
    const worker = new Worker(HERE + 'render-worker.js');
    let stop;
    const done = new Promise((resolve, reject) => {
      const end = (fn, value) => { worker.terminate(); fn(value); };
      stop = () => end(reject, new DOMException('Rendering was stopped.', 'AbortError'));
      worker.onerror = (ev) => end(reject, new Error(ev.message || 'Rendering failed.'));
      worker.onmessage = ({ data }) => {
        if (data.error) end(reject, new Error(data.error));
        else if (data.left) end(resolve, data);
        else onProgress(data.progress);
      };
    });
    worker.postMessage({ song, options });
    return { done, stop };
  }

  root.EngineHost = { Live, render, RATE };
})(globalThis);
