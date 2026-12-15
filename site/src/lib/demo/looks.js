// @ts-check
// Demo routes for your saved looks (server/app/looks.py): the demo account's looks, kept in the demo state, with the
// server's rules: known look settings only, #rrggbb colours, the label's colours only on a plan that may restyle the
// label, one look per name (case aside), at most 12, and an import that never keeps the same look twice.

import { ApiError } from '../http.js';
import { DEMO_PLANS } from '../plans.js';
import { DEFAULT_OVERLAY, SKINS } from '../../components/chat/skins.js';

/** @typedef {import('./context.js').DemoContext} DemoContext */
/** @typedef {import('../looks.js').AccountLook} AccountLook */

export const MAX_LOOKS = 12;
const NAME_MAX = 30;
const HEX = /^#[0-9a-f]{6}$/i;
const NOT_A_LOOK = new Set(['label', 'label_scale', 'fps']);
const LABEL = ['label_color', 'label_ink'];
const COLOURS = new Set(['panel_color', 'text_color', 'bubble_color', 'outline_color', ...LABEL]);
const CHOICES = /** @type {Record<string, string[]>} */ ({ skin: Object.keys(SKINS), layout: ['auto', 'landscape', 'portrait'], side: ['left', 'right'],
  font: ['noto', 'inter', 'nunito', 'mono', 'pixel', 'comic'], anim: ['scroll', 'fade'] });
const D = /** @type {Record<string, any>} */ (DEFAULT_OVERLAY);

/** The look settings the account may keep (the server also clamps the numbers). @param {unknown} raw @param {boolean} labelColours */
export function cleanLook(raw, labelColours) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 80) throw new ApiError(422, 'overlay must be an object of look settings.');
  /** @type {Record<string, any>} */ const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in D) || NOT_A_LOOK.has(k) || (!labelColours && LABEL.includes(k)) || typeof v !== typeof D[k]) continue;
    if (typeof v === 'number' ? Number.isFinite(v) : true) {
      if (COLOURS.has(k)) { if (HEX.test(v)) out[k] = v.toLowerCase(); }
      else if (k === 'name_colors') { if (v === 'role' || v === 'vivid' || HEX.test(v)) out[k] = v.toLowerCase(); }
      else if (k in CHOICES) { if (CHOICES[k].includes(v)) out[k] = v; }
      else out[k] = typeof v === 'string' ? v.trim().slice(0, 40) : v;
    }
  }
  return out;
}

/** @param {unknown} raw */
function cleanName(raw) {
  const n = String(typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
  if (!n) throw new ApiError(422, 'Give the look a name.');
  return n;
}
/** A look's settings as one comparable string. @param {Record<string, any>} o */
const same = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));

/** @param {DemoContext} ctx */
export function demoLookRoutes(ctx) {
  const { store, now, sleep } = ctx;
  const labelColours = () => !!DEMO_PLANS[ctx.plan()].label_restyle;
  /** @returns {AccountLook[]} */
  const kept = () => { const st = store.get(); st.looks ||= []; return st.looks; };
  /** Newest first. @param {AccountLook[]} list */
  const sorted = (list) => [...list].sort((a, b) => b.at - a.at);
  const listing = () => ({ looks: sorted(kept()).map((l) => ({ name: l.name, o: labelColours() ? { ...l.o } : cleanLook(l.o, false), at: l.at })), max: MAX_LOOKS });
  /** @param {unknown} at */
  const clock = (at) => (Number.isInteger(at) ? Math.max(0, Math.min(now(), /** @type {number} */ (at))) : now());

  return {
    async looks() { await sleep(120); return listing(); },
    /** @param {string} name @param {Record<string, any>} o @param {number} [at] */
    async putLook(name, o, at) {
      await sleep(150);
      const n = cleanName(name), look = cleanLook(o, labelColours()), st = store.get();
      const had = kept().find((l) => l.name.toLowerCase() === n.toLowerCase());
      let dropped = null;
      if (had) Object.assign(had, { name: n, o: look, at: clock(at) });
      else {
        const list = sorted([{ name: n, o: look, at: clock(at) }, ...kept()]);
        dropped = list.length > MAX_LOOKS ? /** @type {AccountLook} */ (list[MAX_LOOKS]).name : null;
        st.looks = list.slice(0, MAX_LOOKS);
      }
      store.save();
      return { ...listing(), saved: n, replaced: !!had, dropped };
    },
    /** @param {string} name */
    async deleteLook(name) {
      await sleep(120);
      const key = String(name).replace(/\s+/g, ' ').trim().toLowerCase(), st = store.get(), before = kept().length;
      st.looks = kept().filter((l) => l.name.toLowerCase() !== key);
      if (st.looks.length === before) throw new ApiError(404, "That look isn't on your account.");
      store.save();
      return listing();
    },
    /** @param {AccountLook[]} looks */
    async importLooks(looks) {
      await sleep(200);
      if (!Array.isArray(looks) || looks.length > MAX_LOOKS) throw new ApiError(422, 'Invalid request - looks: at most 12.');
      const list = kept(), have = new Set(list.map((l) => same(l.o))), taken = new Set(list.map((l) => l.name.toLowerCase()));
      /** @type {string[]} */ const added = [], results = [];
      for (const raw of looks) {
        if (!raw || typeof raw !== 'object') throw new ApiError(422, 'Each look needs a name and its settings.');
        let n = cleanName(raw.name);
        const o = cleanLook(raw.o ?? {}, labelColours()), s = same(o);
        if (have.has(s) || taken.size >= MAX_LOOKS) { results.push(have.has(s) ? 'same' : 'no_room'); continue; }
        for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${cleanName(raw.name).slice(0, NAME_MAX - String(i).length - 1).trim()} ${i}`;
        list.push({ name: n, o, at: clock(raw.at) });
        have.add(s); taken.add(n.toLowerCase()); added.push(n); results.push('added');
      }
      store.save();
      return { ...listing(), added, results };
    },
  };
}
