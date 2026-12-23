// @ts-check
// Choices that travel from face to face: the crowd and how many are watching (picked on Home, Crowds or Make), the
// chat's look (picked on Home's clip), the clip's time when Try it free turns to Make, a video dropped on Pricing. The block swaps faces inside one document,
// so the File stays in memory across the turn; the plain fields are kept in this tab's sessionStorage
// ('slop.carry') and ride on the URL (?crowd= ?viewers= ?skin= ?t=), which wins, so they arrive after a real load
// too. The crowd and the viewers stay chosen for the tab; the look, the time and the file are handed over once.
//
//   import { carry, carryLinks } from '../../lib/carry.js';
//   carry.put({ crowd: 'brainrot', viewers: 1200 });  carryLinks(document);   // a sender
//   carry.get().crowd                                                          // what's chosen so far
//   const got = carry.take();                                                  // Make, on mount

const KEY = 'slop.carry';

/** @typedef {{ crowd?: string, viewers?: number, skin?: string, t?: number, file?: File }} Carried */

/** @type {File | undefined} */
let file;

const session = () => { try { return globalThis.sessionStorage; } catch { return undefined; } };
/** @param {Storage | undefined} s @returns {Record<string, unknown>} */
function readStore(s) { try { return JSON.parse(s?.getItem(KEY) || '{}') || {}; } catch { return {}; } }
/** @param {Storage | undefined} s @param {Carried} v */
function writeStore(s, v) {
  const { file: _f, ...plain } = v;
  try { if (Object.keys(plain).length) s?.setItem(KEY, JSON.stringify(plain)); else s?.removeItem(KEY); } catch { /* storage blocked: links and memory still carry it */ }
}

/** A plain number as people and links write it (12, 3.5), never "0x10", "1e9", " 7 " or Infinity. @param {unknown} x */
function num(x) {
  if (typeof x === 'number') return Number.isFinite(x) ? x : NaN;
  return typeof x === 'string' && /^\d{1,9}(\.\d{1,6})?$/.test(x) ? +x : NaN;
}
/** The longest time carried: a day of video, in seconds. */
const MAX_T = 86_400;

/** Only what's valid: a short crowd name, a viewer count (1 to 9,999,999, as the engine takes), a look's id, a time, a
 * File. @param {any} x @returns {Carried} */
export function clean(x) {
  /** @type {Carried} */ const out = {};
  if (typeof x?.crowd === 'string' && /^[a-z0-9_-]{1,40}$/i.test(x.crowd)) out.crowd = x.crowd.toLowerCase();
  const v = Math.round(num(x?.viewers));
  if (v >= 1 && v <= 9_999_999) out.viewers = v;
  if (typeof x?.skin === 'string' && /^[a-z]{1,20}$/.test(x.skin)) out.skin = x.skin;
  const t = num(x?.t);
  if (t >= 0 && t <= MAX_T) out.t = Math.round(t * 100) / 100;
  if (typeof File !== 'undefined' && x?.file instanceof File) out.file = x.file;
  return out;
}
/** The URL's fields. @param {string} search */
const fromUrl = (search) => { const q = new URLSearchParams(search); return clean({ crowd: q.get('crowd') ?? undefined, viewers: q.get('viewers') ?? undefined, skin: q.get('skin') ?? undefined, t: q.get('t') ?? undefined }); };

export const carry = {
  /** A sender: add to what's carried. @param {Carried} v @param {Storage} [store] */
  put(v, store = session()) {
    const c = clean(v);
    if (c.file) file = c.file;
    writeStore(store, { ...clean(readStore(store)), ...c });
  },
  /** What's chosen so far, without handing anything over (the URL wins). @param {string} [search] @param {Storage} [store] @returns {Carried} */
  get(search = globalThis.location?.search || '', store = session()) {
    return { ...clean(readStore(store)), ...fromUrl(search), ...(file ? { file } : {}) };
  },
  /** The receiver: everything, then the one-off parts (the look, the time, the file) are spent. @param {string} [search] @param {Storage} [store] @returns {Carried} */
  take(search = globalThis.location?.search || '', store = session()) {
    const out = carry.get(search, store);
    file = undefined;
    const { t: _t, skin: _s, ...keep } = clean(readStore(store));
    writeStore(store, { ...keep, ...(out.crowd ? { crowd: out.crowd } : {}), ...(out.viewers ? { viewers: out.viewers } : {}) });
    return out;
  },
};

/**
 * Puts the chosen crowd, viewers and look on every a[data-carry] in root (Try it free, Use this crowd...), keeping
 * each link's own address and anything it already says.
 * @param {ParentNode} [root] @param {Storage} [store]
 */
export function carryLinks(root = document, store = session()) {
  const { crowd, viewers, skin } = clean(readStore(store));
  for (const a of /** @type {NodeListOf<HTMLAnchorElement>} */ (root.querySelectorAll('a[data-carry]'))) {
    a.dataset.carryBase ||= a.getAttribute('href') || '/make/';
    const u = new URL(a.dataset.carryBase, globalThis.location?.href || 'http://x/');
    if (crowd && !u.searchParams.has('crowd')) u.searchParams.set('crowd', crowd);
    if (viewers && !u.searchParams.has('viewers')) u.searchParams.set('viewers', String(viewers));
    if (skin && !u.searchParams.has('skin')) u.searchParams.set('skin', skin);
    a.setAttribute('href', u.pathname + u.search + u.hash);
  }
}
