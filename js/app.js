// The page. The engine lives in match-clock.js; this builds the markup and wires it.

import { ATTACK, MODES, PROFILES, SEQUENCE_BEEPS } from './cue-profile.js';
import { MatchClock, STATE } from './match-clock.js';
import { verifyRender, verifyScheduler } from './verify-timing.js';
import { dialog, el, mount, toast } from './dom.js';
import { icon } from './icons.js';
import { initTheme, themeButton } from './theme.js';

let clock = null;
let mode = MODES.teamwork;
let profile = PROFILES.video;
let muted = false;
let wakeLock = null;
let rafId = null;
let starting = false;    // the first start waits on the sounds, so a second tap must not stack
let ui = {};

const STATUS = {
  [STATE.IDLE]: { label: 'Ready', color: '#22c55e', hint: 'Tap START or press Space', phase: 'Pre match' },
  [STATE.COUNTDOWN]: { label: 'Starting', color: '#a855f7', hint: 'Start sequence running', phase: 'Start sequence' },
  [STATE.RUNNING]: { label: 'Running', color: '#3b82f6', hint: 'Tap PAUSE, R to reset', phase: 'Match' },
  [STATE.PAUSED]: { label: 'Paused', color: '#f59e0b', hint: 'Tap RESUME, R to reset', phase: 'Paused' },
  [STATE.ENDED]: { label: 'Ended', color: '#ef4444', hint: 'Tap RESET for another run', phase: 'Match end' }
};

const fmtClock = (s) => {
  const t = Math.max(0, Math.ceil(s - 1e-6));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/** Draws the time with the colon in its own span, so CSS can tighten it. */
function paintClock(text) {
  if (ui.clockText.textContent === text) return;
  const [min, sec] = text.split(':');
  mount(ui.clockText, min, el('span', { class: 'clockColon', text: ':' }), sec);
  ui.clockText.classList.toggle('final', ['0:03', '0:02', '0:01'].includes(text));
}

function log(msg) {
  if (!ui.log) return;
  const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  ui.log.prepend(el('div', { class: 'logItem', text: `[${stamp}] ${msg}` }));
  while (ui.log.childElementCount > 80) ui.log.lastElementChild.remove();
}

/** An info button that opens a short explanation. */
function infoButton(title, paragraphs) {
  return el('button', {
    class: 'infoBtn', 'aria-label': `About ${title.toLowerCase()}`,
    title: `About ${title.toLowerCase()}`,
    onClick: () => {
      // `close` is assigned before any click can fire, so the closure resolves fine.
      let close;
      close = dialog(title,
        paragraphs.map((p) => (Array.isArray(p)
          ? el('p', { class: 'dlgLede' }, el('strong', { text: `${p[0]} ` }), p[1])
          : el('p', { class: 'muted', text: p }))),
        [el('button', { class: 'btn primary', onClick: () => close() }, 'Got it')],
        { icon: icon('info', 18) });
    }
  }, icon('info', 15));
}

/** A heading with an info button that opens a short explanation. */
function headingWithInfo(text, title, paragraphs) {
  return el('div', { class: 'h2Row' }, el('h2', { text }), infoButton(title, paragraphs));
}

const PROFILE_HELP = [
  'Where each cue sits, measured rather than guessed. All three run a 60 second match; they '
  + 'differ in exactly when the tone and the cues fire.',
  ['Video faithful', 'reproduces the YouTube recording this timer was first measured '
    + 'against, including its 127 ms start tone lag. Cues at 25.006, 34.981 and 60.006 s.'],
  ['VEX app', 'reproduces the official app recording, including its clock running 0.8% '
    + 'slow, so a minute really takes 60.6 s. Cues at 25.337, 35.385 and 60.605 s.'],
  ['Exact marks', 'the tone on the clock and cues on whole seconds, 25, 35 and 60. This is '
    + 'the one to practise against if you want true seconds.']
];

const SELFTEST_HELP = [
  'A precision claim is worth nothing if nobody checks it, so the timer measures itself.',
  ['The scheduler check', 'renders one impulse per cue through an offline audio context and '
    + 'reports where each landed. Error is in microseconds, because nothing is played, only '
    + 'scheduled.'],
  ['The render check', 'does it again with the real MP3s and runs onset detection on the '
    + 'result, so it measures the audible attack rather than the file start.'],
  'Cues are scheduled once against a single audio clock anchor, so placement is sample '
  + 'accurate and cannot drift across the match.'
];

function badgeFor(elapsed) {
  const seqAt = -(ATTACK.startTone - profile.startToneLag);
  const marks = SEQUENCE_BEEPS.map((b) => seqAt + b);
  if (elapsed >= 0) return null;
  for (let i = marks.length - 1; i >= 0; i -= 1) {
    if (elapsed >= marks[i]) return String(marks.length - i);
  }
  return null;
}

function paint() {
  const s = STATUS[clock.state] ?? STATUS[STATE.IDLE];
  ui.statusText.textContent = s.label;
  ui.dot.style.background = s.color;
  ui.hint.textContent = s.hint;
  ui.phase.textContent = s.phase;
  ui.runBadge.textContent = `Run ${clock.runCount}`;

  const busy = clock.state === STATE.COUNTDOWN || clock.state === STATE.RUNNING
    || clock.state === STATE.PAUSED;
  ui.startBtn.disabled = busy;
  ui.pauseBtn.disabled = !(clock.state === STATE.RUNNING || clock.state === STATE.PAUSED);
  ui.pauseBtn.textContent = clock.state === STATE.PAUSED ? 'Resume' : 'Pause';
  ui.verifyBtn.disabled = busy;
  for (const b of ui.modeRow.children) b.disabled = busy;
  for (const b of ui.profileRow.children) b.disabled = busy;
  frame();
}

function frame() {
  cancelAnimationFrame(rafId);
  const elapsed = clock.poll();
  if (elapsed == null) {
    paintClock(fmtClock(mode.duration));
    ui.badge.textContent = '';
    ui.badge.classList.remove('show');
    ui.nextCue.textContent = 'none';
  } else {
    paintClock(fmtClock(Math.max(0, mode.duration - Math.max(0, elapsed))));
    const b = badgeFor(elapsed);
    ui.badge.textContent = b ?? '';
    ui.badge.classList.toggle('show', b != null);
    const pending = clock.schedule
      .filter((c) => c.markedAt != null && c.markedAt > elapsed)
      .sort((a, b2) => a.markedAt - b2.markedAt);
    ui.nextCue.textContent = pending.length
      ? `${pending[0].name} at ${pending[0].markedAt.toFixed(3)} s` : 'none';
  }
  if (clock.state === STATE.COUNTDOWN || clock.state === STATE.RUNNING) {
    rafId = requestAnimationFrame(frame);
  }
}

function paintPrecision() {
  const p = clock.precision;
  if (!p) { mount(ui.precision, el('div', { class: 'kv' },
    el('span', { text: 'Audio clock' }), el('strong', { text: 'not started' }))); return; }
  const rows = [
    ['Sample rate', `${p.sampleRate.toLocaleString()} Hz`],
    ['Resolution', `${p.resolutionUs.toFixed(2)} us`],
    ['Output latency', p.outputLatencyMs == null ? 'unreported' : `${p.outputLatencyMs.toFixed(2)} ms`]
  ];
  mount(ui.precision, ...rows.map(([k, v]) =>
    el('div', { class: 'kv' }, el('span', { text: k }), el('strong', { text: v }))));
}

async function requestWakeLock() {
  try {
    if (!('wakeLock' in navigator)) return;
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { /* blocked, fine */ }
}

async function releaseWakeLock() {
  try { await wakeLock?.release(); } catch { /* gone */ }
  wakeLock = null;
}

async function start() {
  if (starting) return;
  starting = true;
  try {
    await clock.start(mode, profile);
    paintPrecision();
    await requestWakeLock();
    frame();
  } catch (err) {
    toast(`Could not start: ${err.message}`, 'warn');
  } finally {
    starting = false;
  }
}

async function runVerify() {
  ui.verifyBtn.disabled = true;
  mount(ui.verifyOut, el('p', { class: 'muted', text: 'Rendering offline, one moment.' }));
  try {
    clock.ensureContext();
    if (clock.buffers.size === 0) await clock.loadCues();
    const rate = clock.ctx.sampleRate;
    const sched = await verifyScheduler(mode, profile, rate);
    const rend = await verifyRender(clock.buffers, mode, profile, rate);
    const worst = sched.reduce((m, r) => Math.max(m, Math.abs(r.errorUs ?? 0)), 0);

    const table = (head, rows) => el('div', { class: 'tableScroll' },
      el('table', {},
        el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { text: h })))),
        el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', { text: c })))))));

    mount(ui.verifyOut,
      el('h3', { class: 'minorHead', text: `Scheduler placement at ${rate.toLocaleString()} Hz` }),
      table(['Cue', 'Target', 'Sample', 'Error'], sched.map((r) => [
        r.name, `${r.expectedElapsed.toFixed(6)} s`, String(r.measuredSample ?? 'missing'),
        r.errorUs == null ? 'n/a' : `${r.errorUs.toFixed(2)} us`])),
      el('p', { class: 'muted',
        text: `Worst error ${worst.toFixed(2)} us. One sample is ${(1e6 / rate).toFixed(2)} us.` }),
      el('h3', { class: 'minorHead', text: 'Rendered audio onsets' }),
      table(['Onset', 'Measured', 'Video reference', 'Delta'], rend.map((r) => [
        r.name, `${r.measuredElapsed.toFixed(4)} s`,
        r.referenceElapsed == null ? 'n/a' : `${r.referenceElapsed.toFixed(3)} s`,
        r.deltaMs == null ? 'n/a' : `${r.deltaMs.toFixed(1)} ms`])));
    log(`Verify complete, worst error ${worst.toFixed(2)} us.`);
    paintPrecision();
  } catch (err) {
    mount(ui.verifyOut, el('p', { class: 'muted', text: `Verify failed: ${err.message}` }));
  } finally {
    ui.verifyBtn.disabled = false;
  }
}

async function toggleFullscreen() {
  // Just the timer card. Filling the screen with the nav and the cards below it is not
  // what anyone wants from across a room.
  const target = ui.timerCard ?? document.documentElement;
  try {
    if (!document.fullscreenElement) await target.requestFullscreen();
    else await document.exitFullscreen();
  } catch { toast('Fullscreen is not available here', 'warn'); }
}

function toggles(row, items, current, pick) {
  mount(row, ...items.map((item) => el('button', {
    class: `seg${item.id === current.id ? ' on' : ''}`,
    title: item.label, 'aria-pressed': String(item.id === current.id),
    onClick: () => pick(item)
  }, item.short ?? item.label)));
}

function render(root) {
  clock = new MatchClock({
    onState: () => { if (ui.statusText) paint(); },
    onEvent: (e) => {
      if (e.type === 'armed') log(`Run ${e.run} armed: ${mode.label}, ${profile.label}.`);
      else if (e.type === 'match-start') log('Match clock started.');
      else if (e.type === 'cue') log(`${e.name} at ${e.markedAt.toFixed(3)} s.`);
      else if (e.type === 'match-end') {
        log(`Match ended at ${e.elapsed.toFixed(3)} s.`);
        void releaseWakeLock();
      }
      else if (e.type === 'paused') log(`Paused at ${e.elapsed.toFixed(3)} s.`);
      else if (e.type === 'resumed') log(`Resumed at ${e.elapsed.toFixed(3)} s.`);
    }
  });

  ui = {
    clockText: el('div', { class: 'bigClock', id: 'clock' }),
    badge: el('div', { class: 'countBadge' }),
    phase: el('span', { class: 'phase' }, 'Pre match'),
    statusText: el('span', {}, 'Ready'),
    dot: el('span', { class: 'dot' }),
    hint: el('span', { class: 'muted' }, 'Tap START or press Space'),
    startBtn: el('button', { class: 'bigBtn go', onClick: () => void start() }, 'Start'),
    pauseBtn: el('button', { class: 'bigBtn hold', disabled: true }, 'Pause'),
    resetBtn: el('button', { class: 'bigBtn stop' }, 'Reset'),
    modeRow: el('div', { class: 'segRow', role: 'group', 'aria-label': 'Match format' }),
    profileRow: el('div', { class: 'segRow', role: 'group', 'aria-label': 'Timing profile' }),
    profileNote: el('p', { class: 'muted' }),
    nextCue: el('strong', { text: 'none' }),
    runBadge: el('span', { class: 'chip cool', text: 'Run 0' }),
    log: el('div', { class: 'log' }),
    precision: el('div', {}),
    verifyOut: el('div', {}),
    verifyBtn: el('button', { class: 'btn', onClick: () => void runVerify() }, 'Verify timing'),
    fsBtn: el('button', { class: 'btn', onClick: () => void toggleFullscreen() }, 'Fullscreen'),
    muteBtn: el('button', { class: 'btn' }, 'Mute')
  };

  ui.pauseBtn.addEventListener('click', () => {
    if (clock.state === STATE.RUNNING) clock.pause();
    else if (clock.state === STATE.PAUSED) { clock.resume(); frame(); }
  });
  ui.resetBtn.addEventListener('click', () => { clock.reset(); void releaseWakeLock(); log('Reset.'); });
  ui.muteBtn.addEventListener('click', () => {
    muted = !muted;
    clock.setMuted(muted);
    ui.muteBtn.textContent = muted ? 'Unmute' : 'Mute';
  });

  const pickMode = (next) => {
    mode = next; clock.reset();
    toggles(ui.modeRow, Object.values(MODES), mode, pickMode);
    paint();
  };
  const pickProfile = (next) => {
    profile = next; clock.reset();
    toggles(ui.profileRow, Object.values(PROFILES), profile, pickProfile);
    ui.profileNote.textContent = profile.note;
    paint();
  };

  mount(root,
    el('div', { class: 'viewHead' },
      el('div', {},
        el('h1', { text: 'VEX IQ match timer' }),
        el('p', { class: 'muted', text: 'Official VEX IQ cues, scheduled on the audio clock.' })),
      el('div', { class: 'btnRow' }, ui.verifyBtn, ui.fsBtn, ui.muteBtn, themeButton())),

    ui.timerCard = el('section', { class: 'card timerCard' },
      el('div', { class: 'timerMain' },
        el('div', { class: 'statusLine' },
          ui.dot, ui.statusText, el('span', { class: 'sep' }), ui.hint, ui.runBadge),
        el('div', { class: 'clockWrap' }, ui.clockText, ui.badge),
        el('p', { class: 'phaseLine' }, ui.phase),
        el('div', { class: 'bigBtnRow' }, ui.startBtn, ui.pauseBtn, ui.resetBtn),
        el('p', { class: 'muted keys' },
          'Space start or pause  ·  R reset  ·  M mute  ·  F fullscreen  ·  V verify'))),

    el('div', { class: 'grid2' },
      el('section', { class: 'card' },
        el('h2', { text: 'Match format' }),
        ui.modeRow,
        headingWithInfo('Timing profile', 'Timing profiles', PROFILE_HELP),
        ui.profileRow,
        ui.profileNote,
        el('div', { class: 'kv' }, el('span', { text: 'Next cue' }), ui.nextCue)),
      el('section', { class: 'card' },
        el('h2', { text: 'Audio clock' }),
        ui.precision,
        el('h2', { text: 'Event log' }),
        ui.log)),

    el('section', { class: 'card' },
      headingWithInfo('Timing self test', 'The timing self test', SELFTEST_HELP),
      el('p', { class: 'muted', text: 'Renders the same schedule offline and measures where every cue actually landed.' }),
      ui.verifyOut));

  pickMode(mode);
  pickProfile(profile);
  paintPrecision();
  paint();

  document.addEventListener('keydown', onKey);
  // The browser drops the wake lock whenever the tab is hidden, so take it back on return.
  document.addEventListener('visibilitychange', () => {
    const live = clock.state === STATE.COUNTDOWN || clock.state === STATE.RUNNING;
    if (document.visibilityState === 'visible' && live && !wakeLock) void requestWakeLock();
  });
}

function onKey(e) {
  // Cmd+R is a reload, and Space in an open dialog belongs to its button.
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (k === ' ') {
    e.preventDefault();
    if (e.repeat) return;
    if (clock.state === STATE.IDLE || clock.state === STATE.ENDED) void start();
    else if (clock.state === STATE.RUNNING) clock.pause();
    else if (clock.state === STATE.PAUSED) { clock.resume(); frame(); }
  } else if (k === 'r') { clock.reset(); void releaseWakeLock(); }
  else if (k === 'm') ui.muteBtn.click();
  else if (k === 'f') void toggleFullscreen();
  else if (k === 'v' && !ui.verifyBtn.disabled) void runVerify();
}

initTheme();
render(document.getElementById('view'));
