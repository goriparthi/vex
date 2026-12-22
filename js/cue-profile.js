// Timing constants measured from the reference video and the repo's own MP3s.
// They were measured, not guessed; do not adjust them without redoing the measurement.

// Where each file's audible attack sits inside the file, in seconds. Scheduling subtracts
// these so the attack lands on the mark instead of the file's first sample.
export const ATTACK = Object.freeze({
  countdownFirstBeep: 0.159,
  startTone: 3.157,
  driverSwitch: 0.071,
  endBuzzer: 0.060
});

// Countdown beep attacks inside start-sequence-cue.mp3, used to drive the on-screen badge.
export const SEQUENCE_BEEPS = Object.freeze([0.159, 1.160, 2.160]);

export const CUE_FILES = Object.freeze({
  startSequence: './start-sequence-cue.mp3',
  driverSwitch: './driver-switch-cue.mp3',
  endBuzzer: './end-buzzer-cue.mp3'
});

// Three timing profiles. `video` reproduces the reference recording including its ~127 ms
// start-tone lag; `exact` snaps every mark to a whole second.
// End buzzer re-measured 2026-08-22: 63.413708 - t0 3.408 = 60.006, not 59.994.
export const PROFILES = Object.freeze({
  video: Object.freeze({
    id: 'video',
    label: 'Video faithful',
    note: 'Reproduces the reference recording, start tone 127 ms after the clock.',
    startToneLag: 0.127,
    driverCues: Object.freeze([25.006, 34.981]),
    endBuzzer: 60.006
  }),
  // Measured 2026-08-22 from a screen recording of the official VEX timer app. Its clock
  // runs 1007.94 ms per displayed second, so a "60 second" match actually lasts 60.6 s.
  // Faithful to the app, deliberately not the default.
  vexapp: Object.freeze({
    id: 'vexapp',
    label: 'VEX app',
    note: 'Matches the official app recording, including its 0.8% slow clock.',
    startToneLag: 0.100,
    driverCues: Object.freeze([25.337, 35.385]),
    endBuzzer: 60.605
  }),
  exact: Object.freeze({
    id: 'exact',
    label: 'Exact marks',
    note: 'Start tone on the clock, cues on whole seconds.',
    startToneLag: 0,
    driverCues: Object.freeze([25, 35]),
    endBuzzer: 60
  })
});

// All VEX IQ match formats run 60 s. Only Teamwork carries the driver switch window.
export const MODES = Object.freeze({
  teamwork: Object.freeze({
    id: 'teamwork',
    label: 'Teamwork Challenge',
    short: 'Teamwork',
    duration: 60,
    driverSwitch: true
  }),
  driving: Object.freeze({
    id: 'driving',
    label: 'Driving Skills',
    short: 'Driving',
    duration: 60,
    driverSwitch: false
  }),
  autonomous: Object.freeze({
    id: 'autonomous',
    label: 'Autonomous Coding Skills',
    short: 'Auton',
    duration: 60,
    driverSwitch: false
  })
});

// Lead time between the START gesture and the first scheduled sample. Covers decode-free
// node setup only; the clock anchor is derived from it, so it never affects cue spacing.
export const SCHEDULE_LEAD = 0.15;

// Reference onsets from the video, relative to its fitted clock t0. Used by the self-test.
export const VIDEO_REFERENCE = Object.freeze([
  Object.freeze({ name: 'Countdown 3', elapsed: -2.868 }),
  Object.freeze({ name: 'Countdown 2', elapsed: -1.869 }),
  Object.freeze({ name: 'Countdown 1', elapsed: -0.867 }),
  Object.freeze({ name: 'Start tone', elapsed: 0.127 }),
  Object.freeze({ name: 'Switch open', elapsed: 25.006 }),
  Object.freeze({ name: 'Switch close', elapsed: 34.981 }),
  Object.freeze({ name: 'End buzzer', elapsed: 60.006 })
]);

/** Cue schedule for one run, as offsets in seconds from the match clock's t0. */
export function buildSchedule(mode, profile) {
  const cues = [{
    key: 'startSequence',
    name: 'Start sequence',
    // The sequence begins before t0; its start tone is what defines t0.
    at: -(ATTACK.startTone - profile.startToneLag),
    attack: 0,
    markedAt: null
  }];

  if (mode.driverSwitch) {
    const names = ['Switch window open', 'Switch window close'];
    profile.driverCues.forEach((elapsed, i) => {
      if (elapsed >= mode.duration) return;
      cues.push({
        key: 'driverSwitch',
        name: names[i] ?? `Driver cue ${i + 1}`,
        at: elapsed - ATTACK.driverSwitch,
        attack: ATTACK.driverSwitch,
        markedAt: elapsed
      });
    });
  }

  const endAt = mode.duration === 60 ? profile.endBuzzer : mode.duration;
  cues.push({
    key: 'endBuzzer',
    name: 'End buzzer',
    at: endAt - ATTACK.endBuzzer,
    attack: ATTACK.endBuzzer,
    markedAt: endAt
  });

  return cues;
}
