// The engine on the audio thread. The page (host.js) sends what has changed and what to do, and gets back
// where the engine is and how loud it is. Loaded after the engine's files (files.js).
/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentFrame, EngineCore, EngineRender */
'use strict';

const REPORT = 8; // blocks between reports: about 23 ms

// What may reach the speakers, whatever a song says: never above full scale, and silence for what is not a
// number. The page's volume comes after this, so it always turns down the loudest there can be. Render does
// not have it: the two differ only where a song without its limiter goes above full scale.
const safe = (x) => (x > 1 ? 1 : x < -1 ? -1 : x === x ? x : 0);

// What is reported of how loud something is. A number too large for the message would become endless, and a meter never
// comes down from there.
const known = (x) => (x < 1e6 ? x : 1e6);

const BROKEN = { type: 'error', message: 'The song is far too loud to play, so it has stopped. Turn something down.' };

class WaveEngine extends AudioWorkletProcessor {
  constructor() {
    super();
    this.L = new Float64Array(EngineCore.BLOCK);
    this.R = new Float64Array(EngineCore.BLOCK);
    this.blocks = 0;
    this.toldBroken = false;
    this.turn = 0; // which play message what it reports is about
    this.watched = { place: -1, id: 0, choice: 0 }; // the effect whose work is reported: its strip's place, its id, and which message said so
    this.tap = null; // what is played, kept for the test that compares it with Render
    EngineRender.warmUp(sampleRate);
    this.engine = new EngineCore.Engine(sampleRate);
    this.listStrips();
    this.port.onmessage = ({ data }) => {
      try {
        this.take(data);
      } catch (err) {
        this.port.postMessage({ type: 'error', message: String((err && err.message) || err) });
      }
    };
    this.port.postMessage({ type: 'ready' });
  }

  take(message) {
    const { engine } = this;
    switch (message.type) {
      case 'song': engine.setSong(message.song); this.listStrips(); break;
      case 'score': engine.setScore(message.score); break;
      case 'sound': engine.setSound(message.id, message.sound); break;
      case 'play':
        this.turn = message.turn;
        if (message.tap) this.tap = { left: new Float32Array(message.tap), right: new Float32Array(message.tap), at: 0 };
        engine.play(message.from, message.loop, message.options);
        break;
      case 'clicks': engine.setClicks(message.on); break;
      case 'stop': engine.stop(); break;
      case 'silence': engine.silence(); break;
      case 'on': engine.liveOn(message.track, message.id, message.key, message.strength); break;
      case 'off': engine.liveOff(message.track, message.id); break;
      case 'watch': this.watched = { place: message.place, id: message.id, choice: message.choice }; break;
      default: throw new Error('no such message: ' + message.type);
    }
  }

  // What report() needs, made here so that nothing is made while it plays.
  listStrips() {
    const { tracks, returns, master } = this.engine;
    this.strips = [...tracks, returns.reverb, returns.delay, master];
    this.at = { type: 'at', playing: false, turn: 0, round: false, tick: 0, frame: 0, failures: 0, peaks: new Float32Array(this.strips.length), sides: new Float32Array(2 * this.strips.length), down: 0, choice: 0 };
  }

  process(inputs, outputs) {
    const { engine, L, R } = this, left = outputs[0][0], right = outputs[0][1];
    const tapping = this.tap && engine.playing && !engine.waiting;
    engine.render(L, R);
    for (let i = 0; i < left.length; i++) {
      left[i] = safe(L[i]);
      right[i] = safe(R[i]);
    }
    if (engine.broken !== this.toldBroken) {
      this.toldBroken = engine.broken;
      if (engine.broken) this.port.postMessage(BROKEN);
    }
    if (tapping) this.keep(left, right);
    // Not while it waits to start: where it is would be where it was before.
    if (++this.blocks >= REPORT && !engine.waiting) this.report();
    return true;
  }

  // `frame` is the context's time (in samples) at which `tick` is played. `peaks` are the strips' highest, and `sides` those of the
  // left and the right, after each other. For Master, which is last, those are after the limiter. `down` is how many dB the
  // effect that is watched turns down, and `choice` which watch message that is about. (The browser copies the message.)
  report() {
    const { engine, strips, at } = this;
    this.blocks = 0;
    for (let i = 0; i < strips.length; i++) {
      const strip = strips[i];
      at.peaks[i] = known(strip.peak);
      at.sides[2 * i] = known(strip.peakL);
      at.sides[2 * i + 1] = known(strip.peakR);
      strip.peakL = strip.peakR = 0;
    }
    at.sides[2 * strips.length - 2] = engine.outL;
    at.sides[2 * strips.length - 1] = engine.outR;
    engine.outL = engine.outR = 0;
    const { place, id, choice } = this.watched;
    at.choice = choice;
    at.down = id === 'limiter' ? (engine.limiting ? engine.limiter.reduction : 0) : place >= 0 && place < strips.length ? strips[place].downOf(id) : 0;
    at.playing = engine.playing;
    at.turn = this.turn;
    at.round = engine.round;
    at.tick = engine.tick;
    at.frame = currentFrame + EngineCore.BLOCK;
    at.failures = engine.failures;
    this.port.postMessage(at);
  }

  keep(left, right) {
    const { tap } = this;
    for (let i = 0; i < left.length && tap.at < tap.left.length; i++, tap.at++) {
      tap.left[tap.at] = left[i];
      tap.right[tap.at] = right[i];
    }
    if (tap.at < tap.left.length) return;
    this.tap = null;
    this.port.postMessage({ type: 'tap', left: tap.left, right: tap.right }, [tap.left.buffer, tap.right.buffer]);
  }
}

registerProcessor('wave-engine', WaveEngine);
