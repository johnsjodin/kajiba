// The engine on the audio thread. The page (host.js) sends what has changed and what to do, and gets back
// where the engine is and how loud it is. Loaded after the engine's files (files.js).
/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentFrame, EngineCore, EngineRender */
'use strict';

const REPORT = 8; // blocks between reports: about 23 ms

class WaveEngine extends AudioWorkletProcessor {
  constructor() {
    super();
    this.L = new Float64Array(EngineCore.BLOCK);
    this.R = new Float64Array(EngineCore.BLOCK);
    this.blocks = 0;
    this.tap = null; // what is played, kept for the test that compares it with Render
    EngineRender.warmUp(sampleRate);
    this.engine = new EngineCore.Engine(sampleRate);
    this.port.onmessage = ({ data }) => this.take(data);
    this.port.postMessage({ type: 'ready' });
  }

  take(message) {
    const { engine } = this;
    switch (message.type) {
      case 'song': engine.setSong(message.song); break;
      case 'score': engine.setScore(message.score); break;
      case 'play':
        if (message.tap) this.tap = { left: new Float32Array(message.tap), right: new Float32Array(message.tap), at: 0 };
        engine.play(message.from, message.loop);
        break;
      case 'stop': engine.stop(); break;
      case 'on': engine.liveOn(message.track, message.id, message.key, message.strength); break;
      case 'off': engine.liveOff(message.track, message.id); break;
      default: throw new Error('no such message: ' + message.type);
    }
  }

  process(inputs, [[left, right]]) {
    const { engine, L, R } = this, tapping = this.tap && engine.playing && !engine.waiting;
    engine.render(L, R);
    left.set(L);
    right.set(R);
    if (tapping) this.keep(left, right);
    if (++this.blocks % REPORT === 0) this.report();
    return true;
  }

  // `frame` is the context's time (in samples) at which `tick` is played.
  report() {
    const { engine } = this, { tracks, returns, master } = engine, strips = [...tracks, returns.reverb, returns.delay, master];
    const peaks = new Float32Array(strips.length);
    strips.forEach((strip, i) => { peaks[i] = strip.peak; strip.peak = 0; });
    this.port.postMessage({ type: 'at', playing: engine.playing, tick: engine.tick, frame: currentFrame + EngineCore.BLOCK, peaks }, [peaks.buffer]);
  }

  keep(left, right) {
    const { tap } = this, n = Math.min(left.length, tap.left.length - tap.at);
    tap.left.set(left.subarray(0, n), tap.at);
    tap.right.set(right.subarray(0, n), tap.at);
    tap.at += n;
    if (tap.at < tap.left.length) return;
    this.tap = null;
    this.port.postMessage({ type: 'tap', left: tap.left, right: tap.right }, [tap.left.buffer, tap.right.buffer]);
  }
}

registerProcessor('wave-engine', WaveEngine);
