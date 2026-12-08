// The engine: plays a song's score through its tracks, the two returns and Master, 128 samples at a time. The
// same code runs in an AudioWorklet (live), in a Worker (Render) and in node (tests), and has no other way
// to know the time than to count its samples. That is why Render gives what was heard.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { BLOCK } = need('EngineFilters', './filters.js');
  const { Strip, TrackStrip } = need('EngineStrip', './strip.js');
  const { create } = need('EngineEffects', './effects.js');
  const { Click } = need('EngineClick', './click.js');
  const { soundOf, number, MOST, RANGES } = need('EngineSong', './song.js');
  const { PPQ, ROW, START, END, TRACK, KEY, STRENGTH, SLIDE, WRITTEN } = need('EngineScore', './score.js');

  const RETURNS = ['reverb', 'delay'];
  const NOWHERE = Infinity;
  const GIVE_UP = 8, CALM = 0.02; // it gives up when it has had to start over this often, less this much for each good block
  const TOO_LOUD = 1e6; // a sample above this, or one that is no number, means that something has gone wrong

  class Engine {
    constructor(rate) {
      this.rate = rate;
      this.sounds = new Map(); // the recorded ones, made ready (recorded.js), by their ids. The strips have it too
      this.tracks = [];
      this.returns = { reverb: new Strip(rate), delay: new Strip(rate) };
      this.master = new Strip(rate);
      this.limiter = create('limiter', rate);
      this.outL = this.outR = 0; // the highest on each side, after the limiter, since the meter last read them
      this.limiting = true;
      this.click = new Click(rate);
      this.beatsPerBar = 4;
      this.clickL = new Float64Array(BLOCK);
      this.clickR = new Float64Array(BLOCK);
      this.clickAt = 0; // how far into the block it has been drawn
      this.rows = new Float64Array(0);
      this.curves = [];
      this.length = 0; // of the score, in ticks
      this.perTick = rate / (2 * PPQ); // samples
      this.failures = 0; // how many times it has had to start over (see recover()), and how often of late
      this.strain = 0;
      this.broken = false; // too often: silent until the song is changed or played again
      this.reset();
    }

    // The song's sound: everything but its notes. Also while it plays. It is checked and copied (song.js)
    // before anything changes, so a song that is refused leaves everything as it was.
    setSong(given) {
      const song = soundOf(given), old = this.tracks, { tempo } = song;
      this.mend();
      const solo = song.tracks.some((t) => t.mix.solo);
      this.tracks = song.tracks.map((track, place) => {
        const strip = old.find((s) => s.id === track.id && s.kind === track.kind) || new TrackStrip(this.rate, track, this.sounds);
        strip.set(track, song.seed, tempo, !track.mix.mute && (!solo || track.mix.solo));
        strip.bind(this.curvesOn(place));
        if (!old.includes(strip)) strip.reset();
        return strip;
      });
      for (const name of RETURNS) {
        this.returns[name].setEffects(song.returns[name].effects, tempo);
        this.returns[name].setMix(song.returns[name].mix, !song.returns[name].mix.mute);
      }
      this.master.setEffects(song.master.effects, tempo);
      this.master.setMix(song.master.mix, true);
      this.limiting = song.master.limiter.on;
      this.limiter.set({ ceiling: song.master.limiter.ceiling });
      this.beatsPerBar = song.beatsPerBar;
      this.setTempo(tempo);
    }

    // The curves of the track at a place in the song.
    curvesOn(place) { return this.curves.filter(({ track }) => track === place); }

    // A recorded sound that has been made ready, or null to take it away. What plays it goes on with the old one.
    setSound(id, sound) {
      if (sound) this.sounds.set(id, sound);
      else this.sounds.delete(id);
    }

    setTempo(tempo) {
      const perTick = (this.rate * 60) / (number(tempo, 120, RANGES.song.tempo) * PPQ);
      if (perTick === this.perTick) return;
      // What has been played stays where it is, and the rest goes on from here in the new tempo.
      if (this.playing) {
        this.anchorTick = this.tick;
        this.anchor = this.frame;
      }
      this.perTick = perTick;
    }

    // The notes and the automation (score.js). A new score while it plays goes on from where it is.
    setScore({ rows, length, curves = [] }) {
      this.rows = rows;
      this.length = length;
      this.curves = curves;
      this.tracks.forEach((strip, place) => strip.bind(this.curvesOn(place)));
      if (this.playing) this.next = this.firstAt(this.tickOf(this.frame - 0.5)); // as playNotes rounds
    }

    // Plays from a tick. With `loop` ([from, to] in ticks) it goes back to its start each time it gets to
    // its end. A note that began earlier and has not ended is played for what is left of it. `clicks` is
    // the metronome, and `countIn` how many ticks it counts before the song starts (also when it is off).
    // It always starts from nothing, or what moves by itself (a chorus, a reverb) would be somewhere else
    // each time, and Render could not give what was heard. If anything may be sounding, that fades out
    // over a block first.
    play(from = 0, loop = null, { clicks = false, countIn = 0 } = {}) {
      this.mend();
      const isTime = (x) => Number.isFinite(x) && x >= 0;
      this.waiting = true;
      this.startNext = true;
      this.from = isTime(from) ? from : 0;
      this.clicksNext = clicks === true;
      this.countIn = isTime(countIn) ? Math.min(countIn, 16 * PPQ) : 0;
      // A loop is at least a block long, or one block could have to go round it without end.
      this.loopNext = loop && isTime(loop[0]) && isTime(loop[1]) && (loop[1] - loop[0]) * this.perTick >= BLOCK ? loop : null;
      if (this.frame === 0) this.begin();
    }

    // The metronome turned on or off while it plays, and so for the next play too. Turned on, it knocks from the next beat;
    // a count-in knocks to its end either way.
    setClicks(on) {
      this.clicksNext = on === true;
      if (!this.playing || this.waiting) return; // begin() takes it
      if (!this.clicksNext) {
        this.clicksEnd = Math.max(Math.round(this.countIn * this.perTick), this.frame);
      } else if (this.clicksEnd !== NOWHERE) {
        if (this.frame >= this.clicksEnd) this.beat = Math.ceil(this.tickOf(this.frame) / PPQ - 1e-9); // not followed since
        this.clicksEnd = NOWHERE;
      }
    }

    // Silent within a block, whatever is ringing: everything fades out and starts over. What comes after
    // it before that block cannot take it back: play starts after it, and stop leaves it as it is.
    silence() {
      this.waiting = true;
      this.silencing = true;
      this.startNext = false;
    }

    mend() {
      this.strain = 0;
      this.broken = false;
    }

    begin() {
      if (!this.startNext) {
        this.reset();
        return;
      }
      const loop = this.loopNext, from = loop && this.from >= loop[1] ? loop[0] : this.from;
      this.reset();
      this.playing = true;
      this.loop = loop;
      this.clicksEnd = this.clicksNext ? NOWHERE : Math.round(this.countIn * this.perTick);
      this.place = Math.round((from - this.countIn) * this.perTick);
      this.anchorTick = from - this.countIn;
      this.beat = Math.ceil(this.anchorTick / PPQ - 1e-9);
      this.next = this.firstAt(from);
      if (this.countIn) return;
      // The latest first, and no more than a track's voices could play.
      for (let t = 0; t < this.tracks.length; t++) this.tracks[t].chased = 0;
      for (let i = this.next - 1; i >= 0; i--) {
        const strip = this.tracks[this.rows[i * ROW + TRACK]];
        if (strip && this.rows[i * ROW + END] > from && strip.chased < MOST.together) {
          strip.chased++;
          this.start(i, from);
        }
      }
    }

    // Lets every note go, the ones played by hand too, and what is ringing rings out. (silence() ends that.)
    stop() {
      this.ended = false;
      this.startNext = false;
      this.waiting = this.silencing;
      this.playing = false;
      for (let t = 0; t < this.tracks.length; t++) this.tracks[t].releaseAll();
    }

    // Silent at once, with nothing left of what has been played: the next play sounds like the first.
    reset() {
      this.frame = 0; // samples since the reset
      this.playing = false;
      this.ended = false; // it has played to the end, and what rings rings out
      this.waiting = false; // to play, when the block that fades out is done
      this.place = 0; // samples into the song, for the LFOs; it goes on through a loop and while stopped
      this.anchor = 0; // the tick `anchorTick` is at this sample (not always a whole one), and the rest are
      this.anchorTick = 0; // counted from there, so that no rounding adds up
      this.loop = null;
      this.startNext = false;
      this.silencing = false;
      this.clicksEnd = 0; // the metronome knocks before this sample
      this.beat = 0; // the next one the metronome knocks on, from the song's start
      this.click.reset();
      this.round = false; // whether it has gone round its loop
      this.next = 0; // the first row that has not been played
      this.forget();
    }

    // Render with Loop: each time round a loop of `samples`, what sways by itself in the effects (the reverb) is where it was, so
    // that two times round are the same. For the song's effects as they are now: a render does not change them.
    fitSway(samples) {
      for (const strip of [...this.tracks, ...RETURNS.map((name) => this.returns[name]), this.master]) strip.fitSway(samples);
    }

    // Takes away everything that is sounding or ringing, but not where it is in the song.
    forget() {
      for (let t = 0; t < this.tracks.length; t++) this.tracks[t].reset();
      for (let r = 0; r < RETURNS.length; r++) this.returns[RETURNS[r]].reset();
      this.master.reset();
      this.limiter.reset();
    }

    // Knocks on the beats that come before a sample. It is drawn into a block of its own, since what is in it
    // lies after Master.
    knockTo(sample) {
      if (this.frame >= this.clicksEnd) return; // the beats have not been followed, so they may lie before this
      for (;;) {
        const at = Math.round(this.frameOf(this.beat * PPQ));
        if (at >= sample || at >= this.clicksEnd) return;
        this.drawClick(Math.max(this.clickAt, at - this.frame));
        this.click.strike(((this.beat % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar === 0);
        this.beat++;
      }
    }

    drawClick(to) {
      this.click.render(this.clickL, this.clickR, this.clickAt, to);
      this.clickAt = to;
    }

    // Master's block must be sound: finite, and not louder than any sound is. Otherwise something
    // has gone wrong in an effect or a voice, and it would go round in there for ever. So the block is
    // silent, everything is forgotten, and the song goes on with its next note. A song that does it
    // again and again would hardly be heard, and forgetting so much each time takes too long, so it stops.
    recover() {
      const { L, R } = this.master;
      for (let i = 0; i < BLOCK; i++) {
        if (Math.abs(L[i]) < TOO_LOUD && Math.abs(R[i]) < TOO_LOUD) continue;
        this.failures++;
        this.strain++;
        if (this.strain >= GIVE_UP) {
          this.broken = true;
          this.playing = false;
        }
        this.forget();
        this.master.clear();
        return;
      }
      this.strain = Math.max(0, this.strain - CALM);
    }

    // How many samples the limiter holds everything back.
    get latency() { return this.limiting ? this.limiter.latency : 0; }

    // Where it is in the song's automation. When it has come to the end, that stays where it was. Nowhere (-1) when it
    // does not play.
    get curveTick() { return this.playing ? this.tick : this.ended ? this.length - 1 : -1; }

    // Where it is in the song, in ticks.
    get tick() { return this.tickOf(this.frame); }

    tickOf(frame) { return this.anchorTick + (frame - this.anchor) / this.perTick; }

    frameOf(tick) { return this.anchor + (tick - this.anchorTick) * this.perTick; }

    // The first row that starts at `tick` or later.
    firstAt(tick) {
      let low = 0, high = this.rows.length / ROW;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (this.rows[middle * ROW + START] < tick) low = middle + 1; else high = middle;
      }
      return low;
    }

    // Starts the note in row `i`, for what is left of it from `tick`.
    start(i, tick) {
      const { rows } = this, at = i * ROW, strip = this.tracks[rows[at + TRACK]];
      if (!strip) return;
      const played = Math.round((tick - rows[at + START]) * this.perTick);
      const length = Math.max(1, Math.round((rows[at + END] - tick) * this.perTick)) + played;
      strip.noteOn(rows[at + KEY], rows[at + STRENGTH], length, rows[at + SLIDE], rows[at + WRITTEN], played);
    }

    // Starts what begins in this block. Each track is played up to each of its own notes first, so what
    // one track plays never changes how another one is worked out.
    playNotes() {
      const { rows } = this, end = this.frame + BLOCK;
      for (;;) {
        const loopAt = this.loop ? this.frameOf(this.loop[1]) : NOWHERE;
        const noteAt = this.next * ROW < rows.length ? this.frameOf(rows[this.next * ROW + START]) : NOWHERE;
        const endAt = this.loop ? NOWHERE : this.frameOf(this.length);
        if (this.loop && loopAt <= noteAt) {
          if (Math.round(loopAt) >= end) return;
          this.round = true;
          this.knockTo(Math.round(loopAt));
          this.anchor = loopAt;
          this.anchorTick = this.loop[0];
          this.beat = Math.ceil(this.loop[0] / PPQ - 1e-9);
          this.next = this.firstAt(this.loop[0]);
        } else if (noteAt < endAt) {
          const sample = Math.round(noteAt);
          if (sample >= end) return;
          const strip = this.tracks[rows[this.next * ROW + TRACK]];
          if (strip) {
            strip.playTo(sample - this.frame);
            this.start(this.next, rows[this.next * ROW + START]);
          }
          this.next++;
        } else {
          if (Math.round(endAt) < end) { // its last notes ring out by themselves
            this.playing = false;
            this.ended = true;
          }
          return;
        }
      }
    }

    // A note played by hand on a track (by its id), until liveOff is given the same `id`.
    liveOn(track, id, key, strength) {
      for (let t = 0; t < this.tracks.length; t++) if (this.tracks[t].id === track) this.tracks[t].liveOn(id, key, strength);
    }

    liveOff(track, id) {
      for (let t = 0; t < this.tracks.length; t++) if (this.tracks[t].id === track) this.tracks[t].live.noteOff(id);
    }

    // The next block, in two arrays of 128.
    render(outL, outR) {
      const { tracks, returns, master } = this;
      if (this.broken) {
        outL.fill(0);
        outR.fill(0);
        this.frame += BLOCK;
        return;
      }
      this.place += BLOCK;
      const tick = this.curveTick;
      for (let t = 0; t < tracks.length; t++) {
        tracks[t].automate(tick);
        tracks[t].begin(this.place);
      }
      this.clickL.fill(0);
      this.clickR.fill(0);
      this.clickAt = 0;
      if (this.playing) {
        this.playNotes();
        if (this.playing) this.knockTo(this.frame + BLOCK);
      }
      this.drawClick(BLOCK);
      master.clear();
      for (let r = 0; r < RETURNS.length; r++) returns[RETURNS[r]].clear();
      for (let t = 0; t < tracks.length; t++) {
        const strip = tracks[t];
        strip.end();
        this.add(strip);
        for (let r = 0; r < RETURNS.length; r++) strip.send(RETURNS[r], returns[RETURNS[r]]);
      }
      for (let r = 0; r < RETURNS.length; r++) {
        returns[RETURNS[r]].finish();
        this.add(returns[RETURNS[r]]);
      }
      master.finish();
      this.recover();
      if (this.limiting) this.limiter.process(master.L, master.R, 0, BLOCK);
      let mostL = this.outL, mostR = this.outR;
      for (let i = 0; i < BLOCK; i++) {
        const l = master.L[i], r = master.R[i], a = Math.abs(l), b = Math.abs(r);
        if (a > mostL) mostL = a;
        if (b > mostR) mostR = b;
        outL[i] = l + this.clickL[i];
        outR[i] = r + this.clickR[i];
      }
      this.outL = mostL;
      this.outR = mostR;
      this.frame += BLOCK;
      if (!this.waiting) return;
      for (let i = 0; i < BLOCK; i++) {
        outL[i] *= 1 - (i + 1) / BLOCK;
        outR[i] *= 1 - (i + 1) / BLOCK;
      }
      this.begin();
    }

    add(strip) {
      const { L, R } = this.master;
      for (let i = 0; i < BLOCK; i++) {
        L[i] += strip.L[i];
        R[i] += strip.R[i];
      }
    }
  }

  const api = { Engine, BLOCK, RETURNS };
  root.EngineCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
