// @ts-check
// Who's watching, as data: the chat settings you changed, laid over the picked crowd's own room. An untouched dial
// follows the crowd (switch crowds and it moves with them); only what the screen shows is sent (v1 app.js room).
// No DOM here, so it's unit-tested on its own (tests/unit/tool-room.test.js).

import { toServerSettings } from '../lib/settings.js';
import { EVENT_IDS } from './words.js';

/** Pace and "about you": not part of a crowd's room. */
export const CHAT_DEFAULTS = Object.freeze({ density: 1, filler: 1, reaction_delay: 1.4, typing_cps: 7, stream_delay: 0, spam_waves: true, streamer: '', pronouns: '', extra: '' });
/** The engine's room (slopchat/settings.py); a crowd's style "defaults" override the first five. */
const ROOM_DEFAULTS = Object.freeze({ audience: 'medium', regulars: 0.5, humor: 0.6, wordiness: 0.25, helpfulness: 0.3, callbacks: true, arcs: true, events: 'all', language: 'auto', safety: 'standard', names: 'anyone' });
const ROOM_KEYS = Object.freeze(Object.keys(ROOM_DEFAULTS));
const CROWD_KEYS = Object.freeze(['audience', 'regulars', 'humor', 'wordiness', 'helpfulness']);

/** @typedef {{ name: string, label?: string, defaults?: Record<string, any> }} Preset */

/** The crowd's own starting room. @param {Preset | undefined} preset */
export function crowdRoom(preset) {
  const d = preset?.defaults || {}, out = /** @type {Record<string, any>} */ ({ ...ROOM_DEFAULTS });
  for (const k of CROWD_KEYS) if (d[k] !== undefined && d[k] !== null) out[k] = d[k];
  return out;
}

/** The room as shown: yours where you changed it, the crowd's everywhere else. @param {Record<string, any>} cs @param {Preset | undefined} preset */
export function roomNow(cs, preset) {
  const base = crowdRoom(preset);
  return Object.fromEntries(ROOM_KEYS.map((k) => [k, k in cs ? cs[k] : base[k]]));
}

/** Sets one room value; one equal to the crowd's own goes back to following the crowd. Returns the new settings. @param {Record<string, any>} cs @param {Preset | undefined} preset @param {string} k @param {any} v */
export function setRoom(cs, preset, k, v) {
  const out = { ...cs };
  if (v === crowdRoom(preset)[k]) delete out[k]; else out[k] = v;
  return out;
}

/** Did you move any of the crowd's own dials? @param {Record<string, any>} cs */
export const roomChanged = (cs) => CROWD_KEYS.some((k) => k in cs);

/** Back to the crowd's room and the default pace; returns {settings, before} so it can be undone. @param {Record<string, any>} cs */
export function resetRoom(cs) {
  const out = /** @type {Record<string, any>} */ ({ ...CHAT_DEFAULTS });
  for (const [k, v] of Object.entries(cs)) if (!ROOM_KEYS.includes(k) && !(k in CHAT_DEFAULTS)) out[k] = v;
  return { settings: out, before: { ...cs } };
}

/**
 * What Make sends: the room exactly as shown, plus pace and about you, through the server's whitelist. A crowd key
 * the server's crowd list doesn't carry and you haven't touched is left out, so the server uses the crowd's own.
 * @param {Record<string, any>} cs @param {Preset | undefined} preset
 */
export function serverSettings(cs, preset) {
  const room = roomNow(cs, preset), d = preset?.defaults || {};
  for (const k of CROWD_KEYS) if (!(k in cs) && (d[k] === undefined || d[k] === null)) delete room[k];
  return toServerSettings({ ...CHAT_DEFAULTS, ...cs, ...room });
}

/** Like slopchat/generate.py parse_events: "all", "none", or a list where "-x" takes one away. @param {unknown} raw */
export function parseEvents(raw) {
  const on = new Set();
  for (const tok of String(raw ?? 'all').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean)) {
    if (tok === 'all') EVENT_IDS.forEach((e) => on.add(e));
    else if (tok === 'none') on.clear();
    else if (tok.startsWith('-')) on.delete(tok.slice(1));
    else if (EVENT_IDS.includes(tok)) on.add(tok);
  }
  return on;
}

/** The shortest string for a set of chat moments. @param {Set<string>} on */
export function eventsValue(on) {
  if (on.size === EVENT_IDS.length) return 'all';
  if (!on.size) return 'none';
  const off = EVENT_IDS.filter((e) => !on.has(e));
  return off.length <= on.size ? ['all', ...off.map((e) => `-${e}`)].join(',') : EVENT_IDS.filter((e) => on.has(e)).join(',');
}

/** An old saved "crowd size" (an absolute count) becomes the nearest audience, once. @param {Record<string, any>} saved @param {{ id: string, chatters: number }[]} audiences */
export function migrateCrowdSize(saved, audiences) {
  const out = { ...saved };
  if (!('crowd_size' in out)) return out;
  const n = +out.crowd_size;
  if (!('audience' in out) && Number.isFinite(n) && n !== 30) out.audience = audiences.reduce((a, b) => (Math.abs(b.chatters - n) < Math.abs(a.chatters - n) ? b : a)).id;
  delete out.crowd_size;
  return out;
}

/** Remembered between visits (per browser); every read and write survives blocked storage. */
export const saved = {
  /** @param {string} k */
  get(k) { try { return JSON.parse(localStorage.getItem(`slop_${k}`) || 'null'); } catch { return null; } },
  /** @param {string} k @param {unknown} v */
  set(k, v) { try { localStorage.setItem(`slop_${k}`, JSON.stringify(v)); } catch { /* storage blocked */ } },
};
