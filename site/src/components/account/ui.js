// @ts-check
// Small DOM pieces the signed-in faces and the viewers' pages share: an element builder, a screen-reader
// announcer, a confirm box, a copy button, a status line with an Undo, dates and minutes. (Saving a file is Make's
// download(), in tool/ui.js.) Anything a person or a
// viewer typed only ever reaches the page as text (h() and textContent), never as markup.

/**
 * h('p', { class: 'small', onclick: fn }, 'text', child) -> the element. Attributes that are null, undefined or
 * false are left off; true sets an empty attribute; `dataset` and `style` take objects.
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {...any} kids  nodes, strings, numbers, arrays of them; null and false are skipped
 * @returns {HTMLElement}
 */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string' && k !== 'list') /** @type {any} */ (el)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

/** el.replaceChildren(...kids), skipping null and false (as h() does). @param {Element} el @param {...any} kids */
export const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

/**
 * Scrolls the face's panel (only the panel: the page itself never moves under the block) so `el` is at its top,
 * or just into view with `nearest`. @param {Element} el @param {{ nearest?: boolean }} [o]
 */
export function scrollPanel(el, { nearest = false } = {}) {
  const panel = el.closest('[data-panel]');
  if (!panel) return;
  const p = panel.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (!nearest) { panel.scrollTop += r.top - p.top - 12; return; }
  if (r.top < p.top + 60) panel.scrollTop += r.top - p.top - 60;
  else if (r.bottom > p.bottom - 50) panel.scrollTop += r.bottom - p.bottom + 50;
}

/** @param {ParentNode} root @param {string} sel */
export const $ = (root, sel) => /** @type {HTMLElement} */ (root.querySelector(sel));
/** @param {ParentNode} root @param {string} sel */
export const $$ = (root, sel) => /** @type {HTMLElement[]} */ ([...root.querySelectorAll(sel)]);

/** @type {Record<string, HTMLElement>} */
const regions = {};
/** Says `msg` to screen readers without moving focus. @param {string} msg @param {'polite' | 'assertive'} [how] */
export function announce(msg, how = 'polite') {
  let r = regions[how];
  if (!r || !r.isConnected) {
    r = regions[how] = h('div', { class: 'vh', 'aria-live': how, role: how === 'assertive' ? 'alert' : 'status' });
    document.body.append(r);
  }
  r.textContent = '';
  requestAnimationFrame(() => { r.textContent = msg; });
}

/**
 * A yes / no question in a modal dialog. Destructive ones start on the safe answer. Resolves true for yes.
 * @param {{ title: string, body: string, yes?: string, no?: string, danger?: boolean }} o
 * @returns {Promise<boolean>}
 */
export function confirmBox({ title, body, yes = 'OK', no = 'Cancel', danger = true }) {
  return new Promise((resolve) => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const keep = h('button', { type: 'button', class: 'pick', value: 'no' }, no);
    const go = h('button', { type: 'button', class: danger ? 'go danger' : 'go', value: 'yes' }, yes);
    const dlg = /** @type {HTMLDialogElement} */ (h('dialog', { class: 'kit box', 'aria-labelledby': 'box-h' },
      h('h2', { id: 'box-h' }, title), h('p', {}, body), h('div', { class: 'row' }, danger ? [keep, go] : [go, keep])));
    let answer = false;
    keep.addEventListener('click', () => dlg.close());
    go.addEventListener('click', () => { answer = true; dlg.close(); });
    dlg.addEventListener('close', () => { dlg.remove(); back?.focus(); resolve(answer); });
    document.body.append(dlg);
    dlg.showModal();
    (danger ? keep : go).focus();
  });
}

/**
 * A button that copies a value and says so (on the button and to screen readers). If the clipboard is blocked it
 * selects `field` instead and says how to copy.
 * @param {() => string} value @param {{ label?: string, field?: HTMLInputElement | HTMLTextAreaElement | null, what?: string, cls?: string }} [o]
 */
export function copyButton(value, { label = 'Copy', field = null, what = 'link', cls = 'pick' } = {}) {
  const b = h('button', { type: 'button', class: cls }, label);
  let t = 0;
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(value());
      b.textContent = 'Copied'; announce(`${what[0].toUpperCase()}${what.slice(1)} copied.`);
      clearTimeout(t); t = window.setTimeout(() => { b.textContent = label; }, 2000);
    } catch {
      field?.focus(); field?.select();
      announce(field ? 'Couldn’t copy by itself: it’s selected, press Ctrl+C (or Cmd+C).' : `Couldn’t copy. The ${what} is ${value()}`, 'assertive');
    }
  });
  return b;
}

/** A read-only field holding a link, with its copy button. @param {string} value @param {string} label @param {string} [what] */
export function copyRow(value, label, what = 'link') {
  const field = /** @type {HTMLInputElement} */ (h('input', { type: 'text', readOnly: true, value, 'aria-label': label, onfocus: (/** @type {Event} */ e) => /** @type {HTMLInputElement} */ (e.target).select() }));
  return h('div', { class: 'copyrow' }, field, copyButton(() => value, { field, what }));
}

/**
 * The pinned comment for YouTube (src/lib/shoutout.js) in a field to read, with its copy button, and a line under it.
 * @param {string} text @param {{ id: string, label: string, note: string }} o
 */
export function shoutField(text, { id, label, note }) {
  const field = /** @type {HTMLTextAreaElement} */ (h('textarea', { id, readOnly: true, spellcheck: 'false', rows: Math.min(8, text.split('\n').length), 'aria-describedby': `${id}-n` }));
  field.value = text;
  return h('div', { class: 'field shout' }, h('label', { for: id }, label), field,
    h('div', { class: 'row' }, copyButton(() => text, { label: 'Copy the comment', field, what: 'comment' })),
    h('p', { class: 'small', id: `${id}-n` }, note));
}

/**
 * The face's one status line: a message, optionally with an Undo button, gone after `ms` (held while it's hovered or
 * focused; Escape or the X dismisses it). One at a time; a new one replaces the last (and runs its `onGone`, so a
 * held decision is committed).
 * @param {HTMLElement} host  where it lives (an element with role=status already, or it gets one)
 * @param {string} msg @param {{ kind?: 'ok' | 'bad', ms?: number, undo?: () => void, onGone?: () => void }} [o]
 */
export function say(host, msg, { kind = 'ok', ms = 6000, undo, onGone } = {}) {
  /** @type {any} */ const h0 = host;
  h0._gone?.();
  clearTimeout(h0._t);
  host.dataset.kind = kind;
  host.hidden = false;
  const done = () => { clearTimeout(h0._t); h0._gone = h0._done = null; host.hidden = true; host.replaceChildren(); onGone?.(); };
  h0._gone = () => { clearTimeout(h0._t); h0._gone = h0._done = null; onGone?.(); };
  h0._done = done;
  fill(host, h('span', {}, msg), undo ? h('button', { type: 'button', class: 'pick', onclick: () => { h0._gone = h0._done = null; clearTimeout(h0._t); host.hidden = true; undo(); } }, 'Undo') : null,
    h('button', { type: 'button', class: 'x', 'aria-label': 'Dismiss', onclick: done }, '\u00d7'));
  // it stays while it's being read (hover) or used (focus); Escape on it dismisses it
  const run = (/** @type {number} */ left) => { clearTimeout(h0._t); h0._left = left; h0._at = Date.now(); h0._t = setTimeout(() => h0._done?.(), left); };
  if (!h0._wired) {
    h0._wired = true;
    const hold = () => { if (!h0._done || h0._held) return; h0._held = true; clearTimeout(h0._t); h0._left = Math.max(1500, h0._left - (Date.now() - h0._at)); };
    const go = () => { if (!h0._held || host.matches(':hover') || host.contains(document.activeElement)) return; h0._held = false; if (h0._done) run(h0._left); };
    host.addEventListener('mouseenter', hold); host.addEventListener('focusin', hold);
    host.addEventListener('mouseleave', go); host.addEventListener('focusout', () => setTimeout(go));
    host.addEventListener('keydown', (e) => { if (e.key === 'Escape' && h0._done) { e.stopPropagation(); h0._done(); } });
  }
  h0._held = false;
  run(ms);
  if (!undo) announce(msg, kind === 'bad' ? 'assertive' : 'polite');
}

/** A message fit for a person, whatever was thrown. @param {unknown} e */
export const why = (e) => (e && typeof e === 'object' && 'friendly' in e ? String(/** @type {any} */ (e).friendly) : String(/** @type {any} */ (e)?.message || e));

/** Shows `btn` busy while `fn` runs. @template T @param {HTMLButtonElement} btn @param {string} label @param {() => Promise<T>} fn */
export async function busy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = label; btn.setAttribute('aria-busy', 'true');
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; btn.removeAttribute('aria-busy'); }
}

// ---- time and minutes
const RTF = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const DTF = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const DF = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
/** "3 hours ago". @param {number} ts unix seconds */
export function ago(ts) {
  const s = ts - Date.now() / 1000, a = Math.abs(s);
  if (a < 45) return 'just now';
  for (const [unit, sec] of /** @type {[Intl.RelativeTimeFormatUnit, number][]} */ ([['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]])) {
    if (a >= sec) return RTF.format(Math.round(s / sec), unit);
  }
  return 'just now';
}
/** @param {number | null | undefined} ts */
export const day = (ts) => (ts ? DF.format(new Date(ts * 1000)) : '');
/** @param {number | null | undefined} ts */
export const when = (ts) => (ts ? DTF.format(new Date(ts * 1000)) : '');
/** A <time>: relative on screen, the full date in its title and for screen readers. @param {number | null | undefined} ts @param {{ date?: boolean }} [o] */
export function timeEl(ts, { date = false } = {}) {
  if (!ts) return h('span', {}, '–');
  const d = new Date(ts * 1000), full = date ? DF.format(d) : DTF.format(d);
  return h('time', { datetime: d.toISOString(), title: full }, date ? full : ago(ts), date ? null : h('span', { class: 'vh' }, ` (${full})`));
}
/** 12.5 -> "12.5", 12 -> "12". @param {number | null | undefined} m */
export const mins = (m) => { const v = Math.round((Number(m) || 0) * 10) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); };
/** 75 -> "1:15". @param {number | null | undefined} s */
export const clock = (s) => { const v = Math.max(0, Math.floor(Number(s) || 0)); const hh = Math.floor(v / 3600), mm = Math.floor((v % 3600) / 60), ss = String(v % 60).padStart(2, '0'); return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`; };
/** "1 comment" / "3 comments". @param {number} n @param {string} one @param {string} [many] */
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
