// Match clock anchored to the Web Audio sample clock. Every cue for a run is scheduled once
// against one ctx.currentTime anchor, so cue placement is sample-accurate and cannot drift.

import { CUE_FILES, SCHEDULE_LEAD, buildSchedule } from './cue-profile.js';

export const STATE = Object.freeze({
  IDLE: 'IDLE',
  ARMING: 'ARMING',
  COUNTDOWN: 'COUNTDOWN',
  RUNNING: 'RUNNING',
  PAUSED: 'PAUSED',
  ENDED: 'ENDED'
});

export class MatchClock {
  constructor({ onState, onEvent } = {}) {
    this.ctx = null;
    this.master = null;
    this.buffers = new Map();
    this.sources = [];
    this.state = STATE.IDLE;
    this.muted = false;

    this.t0 = null;          // ctx time at which elapsed === 0
    this.pausedElapsed = 0;
    this.schedule = [];
    this.mode = null;
    this.profile = null;
    this.runCount = 0;

    this.onState = onState ?? (() => {});
    this.onEvent = onEvent ?? (() => {});
  }

  /** Create the context on a user gesture so mobile autoplay policy is satisfied. */
  ensureContext() {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? window.webkitAudioContext;
    if (!Ctor) throw new Error('Web Audio is not available in this browser.');
    this.ctx = new Ctor({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.gain.value = 1;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  }

  async loadCues() {
    this.ensureContext();
    const entries = Object.entries(CUE_FILES);
    await Promise.all(entries.map(async ([key, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
      const bytes = await res.arrayBuffer();
      this.buffers.set(key, await this.ctx.decodeAudioData(bytes));
    }));
    return this.buffers;
  }

  get precision() {
    const ctx = this.ctx;
    if (!ctx) return null;
    return {
      sampleRate: ctx.sampleRate,
      resolutionUs: 1e6 / ctx.sampleRate,
      baseLatencyMs: Number.isFinite(ctx.baseLatency) ? ctx.baseLatency * 1000 : null,
      outputLatencyMs: Number.isFinite(ctx.outputLatency) ? ctx.outputLatency * 1000 : null
    };
  }

  elapsed() {
    if (this.state === STATE.PAUSED) return this.pausedElapsed;
    if (this.t0 == null || !this.ctx) return null;
    return this.ctx.currentTime - this.t0;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 1;
  }

  #setState(state) {
    this.state = state;
    this.onState(state);
  }

  #scheduleCue(cue, whenCtx) {
    const buffer = this.buffers.get(cue.key);
    if (!buffer) throw new Error(`Cue buffer missing: ${cue.key}`);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.master);

    // A negative `when` means the attack is already behind us; start now from the right
    // offset so the cue stays phase-correct rather than replaying from its beginning.
    if (whenCtx >= this.ctx.currentTime) {
      src.start(whenCtx);
    } else {
      const into = this.ctx.currentTime - whenCtx;
      if (into >= buffer.duration) return null;
      src.start(this.ctx.currentTime, into);
    }
    this.sources.push(src);
    return src;
  }

  async start(mode, profile) {
    if (this.state !== STATE.IDLE && this.state !== STATE.ENDED) return;
    this.ensureContext();
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (this.buffers.size === 0) await this.loadCues();

    this.mode = mode;
    this.profile = profile;
    this.schedule = buildSchedule(mode, profile);
    this.runCount += 1;

    const seq = this.schedule[0];
    const seqStartCtx = this.ctx.currentTime + SCHEDULE_LEAD;
    this.t0 = seqStartCtx - seq.at;
    this.pausedElapsed = 0;

    for (const cue of this.schedule) {
      cue.scheduledCtx = this.t0 + cue.at;
      this.#scheduleCue(cue, cue.scheduledCtx);
      cue.fired = false;
    }

    this.#setState(STATE.COUNTDOWN);
    this.onEvent({
      type: 'armed',
      run: this.runCount,
      mode: mode.id,
      profile: profile.id,
      t0: this.t0
    });
    return this.t0;
  }

  #stopSources() {
    for (const src of this.sources) {
      try { src.stop(); } catch { /* already stopped */ }
    }
    this.sources = [];
  }

  pause() {
    if (this.state !== STATE.RUNNING) return;
    this.pausedElapsed = this.ctx.currentTime - this.t0;
    this.#stopSources();
    this.#setState(STATE.PAUSED);
    this.onEvent({ type: 'paused', elapsed: this.pausedElapsed });
  }

  /** Re-anchor t0 and reschedule only the cues still ahead, keeping their spacing exact. */
  resume() {
    if (this.state !== STATE.PAUSED) return;
    this.t0 = this.ctx.currentTime - this.pausedElapsed;
    for (const cue of this.schedule) {
      const whenCtx = this.t0 + cue.at + cue.attack;
      if (whenCtx <= this.ctx.currentTime) continue;
      cue.scheduledCtx = this.t0 + cue.at;
      this.#scheduleCue(cue, cue.scheduledCtx);
    }
    this.#setState(STATE.RUNNING);
    this.onEvent({ type: 'resumed', elapsed: this.pausedElapsed });
  }

  reset() {
    this.#stopSources();
    this.t0 = null;
    this.pausedElapsed = 0;
    this.schedule = [];
    this.#setState(STATE.IDLE);
  }

  /** Called from the display loop; promotes COUNTDOWN to RUNNING and logs cue crossings. */
  poll() {
    const elapsed = this.elapsed();
    if (elapsed == null) return null;

    if (this.state === STATE.COUNTDOWN && elapsed >= 0) {
      this.#setState(STATE.RUNNING);
      this.onEvent({ type: 'match-start', run: this.runCount });
    }

    for (const cue of this.schedule) {
      if (cue.markedAt == null || cue.fired) continue;
      if (elapsed >= cue.markedAt) {
        cue.fired = true;
        this.onEvent({ type: 'cue', name: cue.name, markedAt: cue.markedAt, elapsed });
      }
    }

    if (this.state === STATE.RUNNING && elapsed >= this.mode.duration) {
      this.#setState(STATE.ENDED);
      this.onEvent({ type: 'match-end', run: this.runCount, elapsed });
    }
    return elapsed;
  }
}
