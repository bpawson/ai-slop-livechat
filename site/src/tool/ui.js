// @ts-check
// Make's small DOM kit: build elements, sliders with a live value and a plain-words line, the one notice line at
// the top of the face (with Undo when a change can be taken back), a polite screen-reader line, and confirm.
// Everything people type is set with textContent, never as HTML.

/**
 * h('button.go.yellow', { type: 'button', onclick }, 'Write the chat')
 * @param {string} tag  name plus .classes
 * @param {Record<string, any> | null} [attrs]
 * @param {...any} kids strings, nodes, arrays, null
 * @returns {any}
 */
export function h(tag, attrs, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'selected') /** @type {any} */ (el)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids.flat(3)) if (k !== null && k !== undefined && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}

/** @param {string} s @param {ParentNode} [root] @returns {any} */
export const $ = (s, root = document) => root.querySelector(s);
/** @param {string} s @param {ParentNode} [root] @returns {any[]} */
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

/** 75 -> "1:15" @param {number} t */
export const mmss = (t) => { t = Math.max(0, t || 0); return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`; };
/** 75.42 -> "1:15.4" @param {number} t */
export const mmssd = (t) => `${mmss(t)}.${Math.floor(((t || 0) % 1) * 10)}`;
/** 125 -> "about 2 min" @param {number} s */
export const roughly = (s) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`);
/** 1536000 -> "1.5 MB" @param {number} n */
export const bytes = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
export { reduced } from '../components/block/still.js'; // the bar's Motion switch (it starts from the system's setting)
let seq = 0;
/** A unique id for label/for pairs. @param {string} base */
export const uid = (base) => `mk-${base}-${++seq}`;

// Radio groups belong to one face: while the block turns, the face going and the face coming are both in the page,
// and same-named radios outside a form are one group across the document. Each mount names its groups apart.
let face = 0;
/** This face's name for a radio group. @param {string} name */
export const group = (name) => `${name}-f${face}`;
/** A new face: its markup's radio groups get this face's names. @param {ParentNode} root */
export function nameGroups(root) {
  face++;
  for (const r of /** @type {NodeListOf<HTMLInputElement>} */ (root.querySelectorAll('input[type="radio"]'))) if (!r.form) r.name = group(r.name.replace(/-f\d+$/, '')); // a form keeps its own group
}

/**
 * A labelled range with its value beside it and, optionally, a line saying what that value does.
 * @param {{ label: string, min: number, max: number, step: number, value: number, fmt?: (v: number) => string,
 *   effect?: (v: number) => string, ends?: [string, string], onInput: (v: number) => void }} o
 */
export function slider({ label, min, max, step, value, fmt = String, effect, ends, onInput }) {
  const id = uid('sl'), out = h('output.mk-out', { for: id }, fmt(value));
  const help = effect ? h('p.mk-eff', { id: `${id}-e` }, effect(value)) : null;
  const input = h('input', { type: 'range', id, min, max, step, value: String(value), 'aria-describedby': help ? `${id}-e` : null, 'aria-valuetext': fmt(value) });
  const show = (/** @type {number} */ v) => { out.textContent = fmt(v); input.setAttribute('aria-valuetext', fmt(v)); if (help && effect) help.textContent = effect(v); };
  input.addEventListener('input', () => { show(+input.value); onInput(+input.value); });
  const wrap = h('div.mk-slider', null, h('div.mk-sl-head', null, h('label', { for: id }, label), out), input,
    ends ? h('div.mk-ends', { 'aria-hidden': 'true' }, h('span', null, ends[0]), h('span', null, ends[1])) : null, help);
  return { wrap, input, set: (/** @type {number} */ v) => { input.value = String(v); show(v); } };
}

/**
 * Native radios in a fieldset, laid out as a row of buttons.
 * @param {{ legend: string, name: string, options: [string, string][], value: string, onPick: (v: string) => void, hint?: string }} o
 */
export function choice({ legend, name, options, value, onPick, hint }) {
  const hintId = hint ? uid('hint') : null;
  const box = h('fieldset.mk-seg', { 'aria-describedby': hintId }, h('legend', null, legend),
    options.map(([v, text]) => h('label', null, h('input', { type: 'radio', name: group(name), value: v, checked: v === value, onchange: () => onPick(v) }), h('span', null, text))),
    hint ? h('p.mk-eff', { id: hintId }, hint) : null);
  return {
    wrap: box,
    /** @param {string} v @param {string} [hintText] */
    set(v, hintText) { $$('input', box).forEach((r) => { r.checked = r.value === v; }); if (hintText !== undefined && hintId) $(`#${hintId}`, box).textContent = hintText; },
  };
}

// ---- telling people what happened
let live = /** @type {HTMLElement | null} */ (null);
let noteEl = /** @type {HTMLElement | null} */ (null);
let noteTimer = 0;
/** @param {HTMLElement} root the face */
export function bindNotices(root) { live = $('[data-live]', root); noteEl = $('[data-note]', root); }

/** One polite line for screen readers. @param {string} text */
export function say(text) { if (!live) return; live.textContent = ''; setTimeout(() => { if (live) live.textContent = text; }, 30); }

/**
 * The notice line at the top of the face. With undo it gets an Undo button and stays longer.
 * @param {string} text @param {{ undo?: () => void, kind?: 'ok' | 'warn' | 'bad' }} [o]
 */
export function note(text, { undo, kind = 'ok' } = {}) {
  if (!noteEl) return;
  clearTimeout(noteTimer);
  noteEl.hidden = false; noteEl.dataset.kind = kind;
  noteEl.replaceChildren(h('span', null, text), ...(undo ? [h('button.mk-btn.sm', { type: 'button', onclick: () => { hideNote(); undo(); say('Undone.'); } }, 'Undo')] : []),
    h('button.mk-x', { type: 'button', 'aria-label': 'Close this notice', onclick: hideNote }, '×'));
  say(text);
  noteTimer = window.setTimeout(hideNote, undo ? 12000 : 6000);
}
function hideNote() { if (noteEl) { noteEl.hidden = true; noteEl.replaceChildren(); } }

/** The readable part of any error. @param {any} e */
export const errText = (e) => e?.friendly || e?.message || String(e);

/**
 * A yes/no question in the face's own dialog. Resolves true for yes.
 * @param {string} title @param {string} body @param {string} yes
 */
export function confirmIt(title, body, yes) {
  const dlg = /** @type {HTMLDialogElement} */ ($('[data-confirm]'));
  $('h2', dlg).textContent = title; $('p', dlg).textContent = body; $('[value=yes]', dlg).textContent = yes;
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'yes'), { once: true }));
}

/** Saves a Blob as a download. @param {Blob} blob @param {string} name */
export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
