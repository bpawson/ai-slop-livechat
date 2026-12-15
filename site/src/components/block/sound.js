// @ts-check
// The grind is on unless the visitor mutes it. Browsers only allow sound after the visitor does something, so it
// starts with their first click, tap or key on the page (never on load), and a turn before that is silent. The
// bar's Sound button is the mute, remembered in this browser (the memefx switch's own key: '0' is muted).

import { sound } from '../../effects/memefx/audio.js';

const KEY = 'memefx.sound';
/** On unless they muted it. */
export const wanted = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };

/** @param {HTMLButtonElement | null} btn  the bar's Sound button */
export function soundSwitch(btn) {
  const state = btn?.querySelector('[data-sound-state]');
  const show = (/** @type {boolean} */ on) => {
    if (!btn) return;
    if (state) state.textContent = on ? ': on' : ': off';
    btn.setAttribute('aria-pressed', String(on));
  };
  // the first thing they do unlocks the sound (capture: before the click that turns the block)
  const first = (/** @type {Event} */ e) => {
    // a modifier or Escape on its own doesn't count as the visitor doing something (the browser keeps sound locked)
    if (e instanceof KeyboardEvent && (/^(Control|Shift|Alt|Meta|Escape|CapsLock|Tab)$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey)) return;
    removeEventListener('pointerdown', first, true);
    removeEventListener('keydown', first, true);
    if (wanted() && !sound.on) sound.set(true);
  };
  addEventListener('pointerdown', first, { capture: true, passive: true });
  addEventListener('keydown', first, { capture: true, passive: true });
  btn?.addEventListener('click', () => sound.set(!wanted()));
  sound.onChange(show);
  show(wanted());
}
