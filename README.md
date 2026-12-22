# VEX IQ Match Timer

One minute match timer with the start sequence, driver switch cues and end buzzer.
Live at https://goriparthi.github.io/vex/

Every cue is scheduled once on the Web Audio clock, so the sounds and the display share one
clock and cannot drift apart. Verify timing on the page measures where each cue lands.

## Run locally

ES modules need a real origin, so opening `index.html` from disk will not work.

    python3 -m http.server 8778 --bind 127.0.0.1

## Deploy

GitHub Pages serves the root of `main`, so a push to `main` goes live.
