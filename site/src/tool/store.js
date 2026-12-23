// @ts-check
// Everything the five steps agree on, in one object, and a tiny event bus so a step can say "the chat changed"
// without knowing who listens. Each step module reads S and calls emit(); none of them reach into another's DOM.

import { DEFAULT_OVERLAY } from '../components/chat/skins.js';
import { CHAT_DEFAULTS, migrateCrowdSize, saved } from './room.js';
import { AUDIENCES } from './words.js';
import { PUBLIC_PLANS } from '../lib/plans.js';

/**
 * me: signed in or out · styles: the crowd list · style: the picked crowd · room: who's watching changed ·
 * video: a different video · chat: the chat on screen (or its lines) changed · overlay: the look changed ·
 * job: the server job moved · busy: a run started or stopped · step: moved to another step · edits: unsaved state
 * @typedef {'me' | 'styles' | 'style' | 'room' | 'video' | 'chat' | 'overlay' | 'job' | 'busy' | 'step' | 'edits'} Topic
 */

export const S = {
  /** @type {any} */ api: null,
  demo: false,
  /** /api/me, or null when signed out @type {any} */ me: null,
  /** /api/styles @type {{ presets: any[], custom: any[], can_create_custom: boolean, custom_limit?: any }} */
  styles: { presets: [], custom: [], can_create_custom: false },
  /** @type {{ name: string, custom_id: number | null }} */ style: saved.get('style') || { name: 'brainrot', custom_id: null },
  /** chat settings you changed (the room follows the crowd for the rest) @type {Record<string, any>} */
  cs: { ...CHAT_DEFAULTS, ...migrateCrowdSize(saved.get('chat') || {}, AUDIENCES) },
  /** @type {{ context: string, interval: number, listen: boolean, preset: string | null }} */
  analysis: { context: 'Fortnite battle royale gameplay (third-person shooter with building)', interval: 4, listen: true, preset: 'fortnite', ...(saved.get('analysis') || {}) },
  /** @type {Record<string, any>} */ overlay: { ...DEFAULT_OVERLAY, ...(saved.get('overlay') || {}), label: DEFAULT_OVERLAY.label },
  /** the video: our clip or yours. state: 'reading' until this browser has read its length and size, 'bad' when it
   *  can't play it (then nothing is written for it) @type {{ sample: boolean, file: File | null, name: string, duration: number, width: number, height: number, state: 'ready' | 'reading' | 'bad' }} */
  video: { sample: true, file: null, name: 'sample-fortnite-clip.mp4', duration: 45, width: 1280, height: 720, state: 'ready' },
  /** the chat on screen @type {any} */ chat: null,
  /** true while it's the crowd's sample chat, not one written for this video */ sampleChat: true,
  /** the server job for this video @type {any} */ job: null,
  /** the version (generation) on screen @type {number | null} */ gen: null,
  busy: false,
  /** cancels the upload while it's running @type {AbortController | null} */ abort: null,
  /** real viewers: which, the first to come in or the most-liked first, and how many (null: as many as the plan lets in)
   *  @type {{ source: 'unused' | 'post' | 'none', post_id: number | null, order: 'oldest' | 'liked', count: number | null }} */
  real: { source: 'unused', post_id: null, order: 'oldest', count: null },
  /** a YouTube Premiere's chat replay @type {{ file: File, offset: number } | null} */ premiere: null,
  step: 1,
  /** unsaved chat edits (step 4 keeps it up to date) */ dirty: false,
  /** a save running in step 5 @type {{ cancel: () => Promise<void> } | null} */ saving: null,
};

/** @type {Map<Topic, Set<(x?: any) => void>>} */
let subs = new Map();
/** @param {Topic} topic @param {(x?: any) => void} fn */
export function on(topic, fn) { if (!subs.has(topic)) subs.set(topic, new Set()); /** @type {Set<any>} */ (subs.get(topic)).add(fn); }
/** @param {Topic} topic @param {any} [x] */
export function emit(topic, x) { subs.get(topic)?.forEach((fn) => fn(x)); }
/**
 * A fresh bus for a face that just came round; the face before it (still turning away) never hears another
 * event. Returns the face's own "let go", which only clears the bus if no newer face has taken it.
 */
export function freshBus() {
  const mine = (subs = new Map());
  return () => { if (subs === mine) subs = new Map(); };
}

/** Remembers the parts of S that outlive a visit. */
export function persist() {
  saved.set('style', S.style); saved.set('chat', S.cs); saved.set('analysis', S.analysis);
  const { label: _l, label_scale: _s, ...overlay } = S.overlay;
  saved.set('overlay', overlay);
}

/** The preset crowd the room starts from (a custom crowd starts from its base). */
export function crowdPreset() {
  const name = S.style.custom_id ? (S.styles.custom.find((x) => x.id === S.style.custom_id)?.base || S.style.name) : S.style.name;
  return S.styles.presets.find((p) => p.name === name);
}
/** The picked crowd's name, label and accent, custom or not. */
export function crowdMeta() {
  if (S.style.custom_id) {
    const c = S.styles.custom.find((x) => x.id === S.style.custom_id);
    if (c) return { label: c.name, accent: c.accent, base: c.base };
  }
  const p = crowdPreset();
  return { label: p?.label || S.style.name, accent: p?.accent, base: S.style.name };
}

/** What this account may do (the server's limits), and Free's when nobody is signed in. */
export function limits() {
  return S.me?.limits || PUBLIC_PLANS.free;
}

/** The overlay as drawn: the always-on label, bigger on Free, in its own colours only where they're paid for. */
export function drawnOverlay() {
  const l = limits();
  return { ...S.overlay, label: DEFAULT_OVERLAY.label, label_scale: l.label_large ? 1.5 : 1,
    ...(l.label_restyle ? {} : { label_color: DEFAULT_OVERLAY.label_color, label_ink: DEFAULT_OVERLAY.label_ink }) };
}

/** Minutes left on the account. */
export const minutesLeft = () => +(S.me?.balance?.total_minutes ?? 0);
/** Minutes this video costs to write (rounded up to a tenth, like the server). */
export const minutesFor = () => Math.ceil((S.video.duration / 60) * 10) / 10;

/** A chat for the video on screen exists (not the crowd's sample). */
export const hasChat = () => !!S.chat && !S.sampleChat;
/** The file base name for downloads. */
export const baseName = () => (S.video.name || S.job?.title || 'video').replace(/\.[^.]+$/, '');
