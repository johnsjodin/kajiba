// What the page uses to play and render songs: starts the engine's AudioWorklet (live) and Worker (Render, and
// Edit's long changes) and talks to them. The sound itself is all in the engine's files. Not loaded in node.
/* global EngineFiles, EngineScore, EngineSong, EngineRecorded, AudioContext, AudioWorkletNode */
(function (root) {
  'use strict';

  const RATE = 44100; // songs always have this, live and rendered (docs/wave-compose.md)
  const HERE = new URL('.', document.currentScript.src).href;

  // Makes recorded sounds ready, one at a time, on a thread that stays for the next one. Gives a promise of
  // what engine.setSound() takes, or of null when it is not `wanted()` any more at its turn.
  const preparing = { worker: null, last: Promise.resolve() };
  function prepare({ sr, chs }, wanted) {
    const job = preparing.last.then(() => new Promise((resolve, reject) => {
      if (!wanted()) {
        resolve(null);
        return;
      }
      preparing.worker = preparing.worker || new Worker(HERE + 'render-worker.js');
      const { worker } = preparing;
      const fail = (message) => {
        worker.terminate();
        preparing.worker = null;
        reject(new Error(message || 'The sound could not be made ready.'));
      };
      worker.onerror = (ev) => fail(ev.message);
      worker.onmessageerror = () => fail();
      worker.onmessage = ({ data }) => (data.sound ? resolve(data.sound) : fail(data.error));
      worker.postMessage({ prepare: { sr, chs: chs.slice(0, 2) } });
    }));
    preparing.last = job.catch(() => {});
    return job;
  }

  // The engine, live. `onAt` is given what the worklet reports (see report() there) about the last play, `onError` a sentence
  // when it refuses something (a song it cannot play) or stops, and `onWarning` one when it goes on, but not all is heard. Call open() from a click or a key, or the
  // browser keeps it silent. After it has stopped, open() starts a new one, which needs the song again.
  class Live {
    constructor({ onAt = () => {}, onError = () => {}, onWarning = () => {} } = {}) {
      this.onAt = onAt;
      this.onError = onError;
      this.onWarning = onWarning;
      this.opening = null;
      this.context = null;
      this.node = null;
      this.volume = null;
      this.loudness = 1; // how much it is turned down, from 0 to 1 (setVolume)
      this.turn = 0; // how many times play has been sent
      this.given = new Map(); // the recorded sounds it has, or is being given: each one's id to its { doc, sent (a promise) }
      this.full = false; // whether there was no room for all of them
      this.watched = null; // the effect whose work it reports (watch)
    }

    open() {
      if (!this.opening) {
        const opening = this.start().catch((err) => {
          if (this.opening === opening) this.close(); // it can be tried again
          throw err;
        });
        this.opening = opening;
      }
      return this.opening;
    }

    // Everything here works on its own context, so that a start that is closed while it waits does
    // not take part in the next one.
    async start() {
      const context = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      this.context = context;
      const stillThis = () => { if (this.context !== context) throw new DOMException('The sound engine was closed.', 'AbortError'); };
      for (const file of [...EngineFiles.CORE, 'worklet.js']) {
        await context.audioWorklet.addModule(HERE + file);
        stillThis();
      }
      const node = new AudioWorkletNode(context, 'wave-engine', { numberOfInputs: 0, outputChannelCount: [2] });
      const volume = new GainNode(context, { gain: this.loudness });
      await new Promise((resolve, reject) => {
        node.port.onmessage = ({ data }) => {
          if (data.type === 'ready') resolve();
          else if (data.type === 'at') { if (data.turn === this.turn) this.onAt(data); }
          else if (data.type === 'error') this.onError(data.message);
          else if (data.type === 'tap' && this.onTap) this.onTap(data);
        };
        node.onprocessorerror = () => {
          const message = 'The sound engine stopped.';
          reject(new Error(message));
          if (this.context !== context || !this.node) return; // not ready yet: open() tells
          this.close();
          this.onError(message);
        };
      });
      stillThis();
      this.node = node; // it has warmed up, and nothing has been heard
      if (this.watched) this.send(this.watched);
      this.volume = volume;
      node.connect(volume).connect(context.destination);
      await context.resume();
    }

    async close() {
      const { context } = this;
      this.context = this.node = this.volume = this.opening = null;
      this.given.clear();
      if (context && context.state !== 'closed') await context.close();
    }

    // How loud the engine is heard. It comes after its limit (worklet.js), so it turns down whatever there is.
    setVolume(loudness) {
      this.loudness = loudness;
      if (this.volume) this.volume.gain.setTargetAtTime(loudness, this.context.currentTime, 0.015);
    }

    // How long after it is worked out the sound is heard, as far as the browser knows (seconds).
    get latency() { return this.context ? this.context.outputLatency || this.context.baseLatency || 0 : 0; }

    send(message, transfer = []) { if (this.node) this.node.port.postMessage(message, transfer); }

    // Only what the sound is made of is sent: a song's notes would take the audio thread long to unpack.
    setSong(song) { return this.tell(() => this.send({ type: 'song', song: EngineSong.soundOf(song) })); }

    // The recorded sounds the song plays, as [{ id, doc }], where a doc ({ sr, chs }) is never changed in place.
    // Those that are new or others than before are made ready and sent, and the rest are taken away. A note
    // that plays one before it has come is silent. Gives a promise that all of them have been sent, also those
    // an earlier call began with.
    setSounds(all) {
      const { node, given } = this;
      if (!node) return Promise.resolve();
      const sounds = EngineSong.soundsWithRoom(all.map(({ id, doc }) => ({ id, doc, chs: doc.chs })));
      const full = sounds.length < all.length;
      if (full && !this.full) this.onWarning(EngineSong.NO_ROOM); // once, not at each change
      this.full = full;
      const ids = new Set(sounds.map(({ id }) => id));
      for (const id of [...given.keys()]) {
        if (ids.has(id)) continue;
        given.delete(id);
        this.send({ type: 'sound', id, sound: null });
      }
      for (const { id, doc } of sounds) {
        if (given.has(id) && given.get(id).doc === doc) continue;
        const mine = { doc, sent: null };
        given.set(id, mine);
        // It may be changed again, or taken away, meanwhile.
        const wanted = () => this.node === node && given.get(id) === mine;
        mine.sent = prepare(doc, wanted).then((sound) => {
          if (sound && wanted()) this.send({ type: 'sound', id, sound }, EngineRecorded.buffersOf(sound));
        }, (err) => {
          if (!wanted()) return;
          given.delete(id); // it can be tried again
          this.onWarning('A sound could not be made ready: ' + err.message);
        });
      }
      return Promise.all([...given.values()].map(({ sent }) => sent));
    }

    setScore(song, order) {
      return this.tell(() => {
        const score = EngineScore.scoreOf(song, order);
        this.send({ type: 'score', score }, [score.rows.buffer, ...score.curves.map(({ rows }) => rows.buffer)]);
      });
    }

    // A song that is refused is said in the same way wherever it is refused. Gives whether it was not.
    tell(job) {
      try {
        job();
        return true;
      } catch (err) {
        this.onError(err.message);
        return false;
      }
    }

    // What was reported before this comes to the engine is not about it, so it is not passed on.
    play(from = 0, loop = null, options = {}, more = {}) { this.send({ type: 'play', turn: ++this.turn, from, loop, options, ...more }); }
    stop() { this.send({ type: 'stop' }); }
    silence() { this.send({ type: 'silence' }); }
    clicks(on) { this.send({ type: 'clicks', on }); } // the metronome, also while it plays
    // Which effect it reports the work of: its strip's place (the tracks, the returns and Master), and its id, or 'limiter'.
    watch(place, id) {
      // What was reported before this comes to the engine is about another one (`choice` says which).
      if (this.watched && this.watched.place === place && this.watched.id === id) return;
      this.watched = { type: 'watch', place, id, choice: (this.watched ? this.watched.choice : 0) + 1 };
      this.send(this.watched);
    }
    noteOn(track, id, key, strength) { this.send({ type: 'on', track, id, key, strength }); }
    noteOff(track, id) { this.send({ type: 'off', track, id }); }
  }

  // Renders on a thread of its own (the options are in render.js). Gives { done, stop }: `done` is a promise
  // of { left, right, loopStart (a loop's) }, and stop() ends it, after which `done` fails with an AbortError.
  // What is too large is refused before anything is copied, and no more channels are than the engine uses.
  function render(song, { sounds = [], ...options } = {}, onProgress = () => {}) {
    if (EngineSong.soundsWithRoom(sounds).length < sounds.length) return { done: Promise.reject(new Error(EngineSong.NO_ROOM)), stop: () => {} };
    const worker = new Worker(HERE + 'render-worker.js');
    let stop;
    const done = new Promise((resolve, reject) => {
      const end = (fn, value) => { worker.terminate(); fn(value); };
      stop = () => end(reject, new DOMException('Rendering was stopped.', 'AbortError'));
      worker.onerror = (ev) => end(reject, new Error(ev.message || 'Rendering failed.'));
      worker.onmessageerror = () => end(reject, new Error('Rendering failed.'));
      worker.onmessage = ({ data }) => {
        if (data.error) end(reject, new Error(data.error));
        else if (data.left) end(resolve, data);
        else onProgress(data.progress);
      };
    });
    worker.postMessage({ song, options: { ...options, sounds: sounds.map(({ id, sr, chs }) => ({ id, sr, chs: chs.slice(0, 2) })) } });
    return { done, stop };
  }

  // One of Edit's long changes (Pitch and Length: a function of dsp.js, which render-worker.js names) on the same thread
  // as Render, so that the page does not stand still. `args` are all it takes before its progress, and the channels in
  // them are handed over (they cannot be used here afterwards). Gives { done, stop }, as render() does: `done` is a
  // promise of the channels.
  function change(name, args, onProgress = () => {}) {
    const worker = new Worker(HERE + 'render-worker.js');
    let stop;
    const done = new Promise((resolve, reject) => {
      const end = (fn, value) => { worker.terminate(); fn(value); };
      stop = () => end(reject, new DOMException('It was stopped.', 'AbortError'));
      worker.onerror = (ev) => end(reject, new Error(ev.message || 'It failed.'));
      worker.onmessageerror = () => end(reject, new Error('It failed.'));
      worker.onmessage = ({ data }) => {
        if (data.error) end(reject, new Error(data.error));
        else if (data.chs) end(resolve, data.chs);
        else onProgress(data.progress);
      };
    });
    const given = new Set(args.flatMap((arg) => (Array.isArray(arg) ? arg.map((ch) => ch.buffer) : [])));
    try {
      worker.postMessage({ change: { name, args } }, [...given]);
    } catch (err) {
      worker.terminate();
      throw err;
    }
    return { done, stop };
  }

  root.EngineHost = { Live, render, change, RATE };
})(globalThis);
