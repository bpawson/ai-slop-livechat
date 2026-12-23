// @ts-check
// Step 4's line list: the lines around the playhead (or every line a search finds), each with its time (plays from
// there), who said it, the line, and Edit / Earlier / Later / Pin / Delete. One line is "selected": the keys act on
// it, and up and down move the selection with the video following. Editing opens the text and the chatter in place.

import { h, mmssd } from '../ui.js';
import { pinOf, voices } from './ops.js';

/** @typedef {{ t: number, user: string, text: string, kind?: string }} Msg */

/**
 * @param {HTMLElement} list the [role=list] element
 * @param {{ chat: () => any, now: () => number, seek: (t: number) => void,
 *   act: (what: 'edit' | 'earlier' | 'later' | 'pin' | 'delete', m: Msg) => void, save: (m: Msg, text: string, user: string) => void }} o
 */
export function lineList(list, o) {
  /** @type {Msg | null} */ let sel = null;
  /** @type {Msg | null} */ let editing = null;
  /** @type {Msg[]} */ let shown = [];

  /** @param {Msg} m */
  function row(m) {
    const chat = o.chat(), pinned = !!pinOf(chat, m), mark = m.kind === 'real' ? ' ✅' : m.kind === 'creator' ? ' 🎥' : '';
    const li = h('div.mk-line', { role: 'listitem', tabindex: m === sel ? '0' : '-1', 'aria-current': m === sel ? 'true' : null, dataset: { kind: m.kind || 'ai', ...(pinned ? { pinned: '' } : {}) },
      'aria-label': `${mmssd(m.t)}, ${m.user}${m.kind === 'real' ? ', a real viewer' : m.kind === 'creator' ? ', you' : ''}${pinned ? ', pinned' : ''}: ${m.text}` });
    li.addEventListener('focus', () => { if (sel !== m) { sel = m; paintSel(); } });
    if (editing === m) {
      const who = h('select', { 'aria-label': 'Who says it' }, [m.user, ...voices(chat).filter((/** @type {string} */ u) => u !== m.user)].map((u) => h('option', { value: u }, u)));
      const text = h('input', { type: 'text', value: m.text, maxlength: 200, 'aria-label': `New words for ${m.user}'s line` });
      const done = () => { editing = null; o.save(m, text.value, who.value); };
      text.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
        if (e.key === 'Enter') { e.preventDefault(); done(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editing = null; render(); focusSel(); }
      });
      li.append(h('span.mk-t', null, mmssd(m.t)), who, text,
        h('span.mk-acts', null, h('button.mk-btn.sm.dark', { type: 'button', onclick: done }, 'Save'), h('button.mk-btn.sm', { type: 'button', onclick: () => { editing = null; render(); focusSel(); } }, 'Cancel')));
      queueMicrotask(() => { text.focus(); text.select(); });
      return li;
    }
    /** @param {string} label @param {'edit' | 'earlier' | 'later' | 'pin' | 'delete'} what @param {string} [keys] */
    const btn = (label, what, keys) => h('button.mk-btn.sm', { type: 'button', tabindex: '-1', 'aria-label': `${label}: ${m.user}, ${m.text}`, 'aria-keyshortcuts': keys || null,
      onclick: (/** @type {Event} */ e) => { e.stopPropagation(); sel = m; o.act(what, m); } }, label);
    li.append(h('button.mk-t', { type: 'button', tabindex: '-1', 'aria-label': `Play from ${mmssd(m.t)}`, onclick: () => { sel = m; o.seek(m.t); } }, mmssd(m.t)),
      h('b.mk-who', null, m.user, mark), h('span.mk-text', null, m.text),
      h('span.mk-acts', null, btn('Edit', 'edit', 'Enter'), btn('Earlier', 'earlier', '['), btn('Later', 'later', ']'), btn(pinned ? 'Unpin' : 'Pin', 'pin', 'P'), btn('Delete', 'delete', 'Delete')));
    li.addEventListener('click', () => { if (sel !== m) { sel = m; paintSel(); } });
    return li;
  }

  function paintSel() {
    for (const li of list.children) {
      const m = shown[[...list.children].indexOf(li)];
      li.setAttribute('tabindex', m === sel ? '0' : '-1');
      if (m === sel) li.setAttribute('aria-current', 'true'); else li.removeAttribute('aria-current');
    }
  }
  const selRow = () => /** @type {HTMLElement | undefined} */ (list.children[shown.indexOf(/** @type {Msg} */ (sel))]);
  /** Keeps the selected line in view inside the list only (never scrolls the step around it). */
  const reveal = () => {
    const li = selRow();
    if (!li || list.scrollHeight <= list.clientHeight) return;
    const a = li.getBoundingClientRect(), b = list.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) list.scrollTop += a.top - b.top - b.height / 3;
  };
  const focusSel = () => { selRow()?.focus({ preventScroll: true }); reveal(); };

  /** @param {Msg[]} [msgs] which lines to show (default: the last ones shown) */
  function render(msgs = shown) {
    shown = msgs;
    if (sel && !shown.includes(sel)) sel = shown[0] || null;
    if (!sel) sel = shown[0] || null;
    const had = list.contains(document.activeElement) && !editing;
    list.replaceChildren(...shown.map(row));
    if (had) focusSel(); else reveal();
  }

  list.addEventListener('keydown', (e) => {
    if (editing || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    const k = shown.indexOf(/** @type {Msg} */ (sel));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const next = shown[Math.max(0, Math.min(shown.length - 1, k + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) { sel = next; paintSel(); focusSel(); o.seek(next.t); }
    } else if (e.key === 'Enter' && sel && e.target === list.children[k]) { e.preventDefault(); o.act('edit', sel); }
  });

  return {
    render,
    get selected() { return sel; },
    /** @param {Msg | null} m */ select(m) { sel = m; paintSel(); },
    /** @param {Msg} m */ edit(m) { editing = m; sel = m; render(); },
    get editing() { return !!editing; },
    focus: focusSel,
  };
}
