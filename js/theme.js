// Theme choice. Default is system, so nothing is stamped on the root until someone picks.

import { el } from './dom.js';
import { icon } from './icons.js';

const KEY = 'vex-timer-theme';
const ORDER = ['system', 'light', 'dark'];
const LABEL = { system: 'System theme', light: 'Light theme', dark: 'Dark theme' };
const ICO = { system: 'auto', light: 'sun', dark: 'moon' };

function read() {
  try {
    const v = localStorage.getItem(KEY);
    return ORDER.includes(v) ? v : 'system';
  } catch {
    return 'system';          // private mode, or storage blocked
  }
}

function write(value) {
  try { localStorage.setItem(KEY, value); } catch { /* nothing to do */ }
}

function apply(value) {
  const root = document.documentElement;
  if (value === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', value);
}

/** Call before first paint so a dark viewer never sees a white flash. */
export function initTheme() {
  apply(read());
}

export function themeButton() {
  const btn = el('button', { class: 'themeBtn', type: 'button' });
  const paint = () => {
    const v = read();
    btn.replaceChildren(icon(ICO[v], 18));
    btn.setAttribute('aria-label', `${LABEL[v]}, tap to change`);
    btn.setAttribute('title', LABEL[v]);
  };
  btn.addEventListener('click', () => {
    const next = ORDER[(ORDER.indexOf(read()) + 1) % ORDER.length];
    write(next);
    apply(next);
    paint();
  });
  paint();
  return btn;
}
