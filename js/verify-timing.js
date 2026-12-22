// Timing self-test. Renders the real cue schedule offline and measures where each attack
// actually landed, so the precision claim is verified rather than asserted.

import { PROFILES, VIDEO_REFERENCE, buildSchedule } from './cue-profile.js';

const ORIGIN = 3.4;          // offline seconds reserved ahead of t0 for the start sequence
const TAIL = 3.0;            // offline seconds after the end buzzer
const GATE_DB = -45;
const HOP_MS = 1;
const WIN_MS = 5;
const MERGE_MS = 12;
const MIN_SEG_MS = 25;

function offlineContext(seconds, sampleRate) {
  const Ctor = window.OfflineAudioContext ?? window.webkitOfflineAudioContext;
  if (!Ctor) throw new Error('OfflineAudioContext is not available in this browser.');
  return new Ctor(1, Math.ceil(seconds * sampleRate), sampleRate);
}

/** Sample-exact test: one impulse per cue attack, so deviation is pure scheduler error. */
export async function verifyScheduler(mode, profile, sampleRate) {
  const schedule = buildSchedule(mode, profile);
  const total = ORIGIN + profile.endBuzzer + TAIL;
  const ctx = offlineContext(total, sampleRate);

  const impulse = ctx.createBuffer(1, 1, sampleRate);
  impulse.getChannelData(0)[0] = 1;

  const expected = schedule.map((cue) => {
    const when = ORIGIN + cue.at + cue.attack;
    const src = ctx.createBufferSource();
    src.buffer = impulse;
    src.connect(ctx.destination);
    src.start(when);
    return { name: cue.name, when, elapsed: cue.at + cue.attack };
  });

  const data = (await ctx.startRendering()).getChannelData(0);
  const hits = [];
  for (let i = 0; i < data.length; i += 1) {
    if (data[i] !== 0) {
      hits.push(i);
      i += 1; // one impulse is one sample; skip any shoulder from resampling
    }
  }

  return expected.map((e, i) => {
    const sample = hits[i];
    const measured = sample == null ? null : sample / sampleRate;
    const errorUs = measured == null ? null : (measured - e.when) * 1e6;
    return {
      name: e.name,
      expectedElapsed: e.elapsed,
      measuredElapsed: measured == null ? null : measured - ORIGIN,
      expectedSample: Math.round(e.when * sampleRate),
      measuredSample: sample ?? null,
      errorUs
    };
  });
}

function rmsEnvelope(data, sampleRate) {
  const hop = Math.max(1, Math.round(sampleRate * HOP_MS / 1000));
  const win = Math.max(1, Math.round(sampleRate * WIN_MS / 1000));
  const env = [];
  let acc = 0;
  for (let i = 0; i < Math.min(win, data.length); i += 1) acc += data[i] * data[i];
  for (let pos = 0; pos + win <= data.length; pos += hop) {
    env.push([pos, Math.sqrt(acc / win)]);
    for (let i = pos; i < pos + hop; i += 1) {
      acc -= data[i] * data[i];
      const j = i + win;
      if (j < data.length) acc += data[j] * data[j];
    }
  }
  return env;
}

function detectOnsets(data, sampleRate) {
  const env = rmsEnvelope(data, sampleRate);
  const peak = env.reduce((m, [, v]) => (v > m ? v : m), 0) || 1;
  const gate = peak * 10 ** (GATE_DB / 20);

  const segs = [];
  let start = null;
  for (const [pos, v] of env) {
    if (v >= gate && start === null) start = pos;
    else if (v < gate && start !== null) { segs.push([start, pos]); start = null; }
  }
  if (start !== null) segs.push([start, data.length]);

  const mergeGap = sampleRate * MERGE_MS / 1000;
  const merged = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && s[0] - last[1] < mergeGap) last[1] = s[1];
    else merged.push([...s]);
  }

  const minLen = sampleRate * MIN_SEG_MS / 1000;
  const thresh = Math.max(gate * 0.1, 1e-4);
  return merged
    .filter((s) => s[1] - s[0] >= minLen)
    .map(([a]) => {
      // Walk back to where the attack actually leaves the noise floor.
      const lo = Math.max(0, a - Math.round(sampleRate * 0.03));
      let i = a;
      while (i > lo && Math.abs(data[i]) > thresh) i -= 1;
      while (i < a && Math.abs(data[i]) <= thresh) i += 1;
      return i / sampleRate;
    });
}

/** Renders the real MP3 cues and reports each measured onset against the video reference. */
export async function verifyRender(buffers, mode, profile, sampleRate) {
  const schedule = buildSchedule(mode, profile);
  const total = ORIGIN + profile.endBuzzer + TAIL;
  const ctx = offlineContext(total, sampleRate);

  for (const cue of schedule) {
    const buffer = buffers.get(cue.key);
    if (!buffer) continue;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start(ORIGIN + cue.at);
  }

  const rendered = await ctx.startRendering();
  const onsets = detectOnsets(rendered.getChannelData(0), sampleRate);
  const reference = profile.id === PROFILES.video.id && mode.driverSwitch ? VIDEO_REFERENCE : null;

  return onsets.map((t, i) => {
    const elapsed = t - ORIGIN;
    const ref = reference?.[i] ?? null;
    return {
      index: i + 1,
      name: ref?.name ?? `Onset ${i + 1}`,
      measuredElapsed: elapsed,
      referenceElapsed: ref?.elapsed ?? null,
      deltaMs: ref ? (elapsed - ref.elapsed) * 1000 : null
    };
  });
}
