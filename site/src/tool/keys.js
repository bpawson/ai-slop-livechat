// @ts-check
// Make's keys, the same everywhere on the face: Space or K play and pause, J and L jump 5 s, E goes to step 4, N
// adds a line at the playhead, P pins the selected line, Delete deletes it, [ and ] move it half a second, ? lists
// these, Ctrl+S saves the edits, Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) undo and redo, 1 to 5 jump to a step.
// Typing in a field keeps its own keys.

import { S } from './store.js';
import { $ } from './ui.js';

/** @param {EventTarget | null} t */
const typing = (t) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && !(t instanceof HTMLInputElement && /^(checkbox|radio|range|button)$/.test(t.type));

/**
 * @param {HTMLElement} root
 * @param {{ p: import('./player.js').Player, go: (n: number) => void, ed: import('./edit/editor.js').Editor }} o
 */
export function keys(root, { p, go, ed }) {
  const help = /** @type {HTMLDialogElement} */ ($('[data-shortcuts]', root));
  $('[data-keys-open]', root).addEventListener('click', () => help.showModal());

  /** @param {KeyboardEvent} e */
  function onKey(e) {
    if (!root.isConnected || e.defaultPrevented || e.altKey || document.querySelector('dialog[open]')) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key;
    if (mod) {
      if (k.toLowerCase() === 's') { e.preventDefault(); ed.save(false); return; }
      if (typing(e.target)) return;
      if (k.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); ed.undo(); }
      else if ((k.toLowerCase() === 'z' && e.shiftKey) || k.toLowerCase() === 'y') { e.preventDefault(); ed.redo(); }
      return;
    }
    if (typing(e.target)) return;
    const onButton = e.target instanceof Element && !!e.target.closest('button, a, video, input, label, summary, [role="slider"]');
    const act = /** @type {Record<string, () => void>} */ ({
      k: () => p.toggle(), j: () => p.seek(p.now() - 5), l: () => p.seek(p.now() + 5),
      e: () => go(4), n: () => ed.newLine(), '?': () => help.showModal(),
      p: () => { if (S.step === 4) ed.pin(); }, '[': () => { if (S.step === 4) ed.nudge(-0.5); }, ']': () => { if (S.step === 4) ed.nudge(0.5); },
    })[k.toLowerCase()] || (k === ' ' && !onButton ? () => p.toggle() : null)
      || ((k === 'Delete' || k === 'Backspace') && S.step === 4 && ed.inList ? () => ed.del() : null)
      || (/^[1-5]$/.test(k) ? () => go(+k) : null);
    if (!act) return;
    e.preventDefault();
    act();
  }
  document.addEventListener('keydown', onKey);
  return { stop: () => document.removeEventListener('keydown', onKey) };
}
