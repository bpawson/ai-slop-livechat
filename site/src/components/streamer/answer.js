// @ts-check
// The crowd answers the streamer (ported from the site's first version): what kind of thing was said (a
// question, an either/or, a greeting, food, a brag...), who in the crowd says what back, and when each line lands,
// at the engine's own timing (slopchat/settings.py: about 1.4 s to react, then typing at about 7 characters a
// second, so "W" lands first and long lines land late). The same line to the same crowd gets the same answer.
import { VOICES, ES } from './voices.js';

export const SPAN = 6, REACT = 1.4, CPS = 7;
const cps = (/** @type {string} */ s) => [...s];
const cut = (/** @type {string} */ s, /** @type {number} */ n) => (cps(s).length > n ? cps(s).slice(0, n - 1).join('') + '…' : s);

/** @param {string} text */
function read(text) {
  const s = text.toLowerCase(), has = (/** @type {RegExp} */ re) => re.test(s);
  const or = s.match(/(?:should i|do i|shall i)\s+(.+?)\s+or\s+(.+?)[?.!]*$/);
  const should = s.match(/(?:should i|do i|can i)\s+(.{2,24}?)[?.!]*$/);
  return {
    es: has(/\b(hola|qué|jaja|vamos|gracias|chicos|tengo|hambre|mira)\b/),
    ask: /\?\s*$/.test(s) || /^(chat[, ]+)?(should|can|do|does|is|are|what|how|who|why|which|where|will)\b/.test(s),
    or: or ? [or[1], or[2]] : null, verb: should ? should[1] : null,
    greet: has(/^(hi|hey|hello|yo|sup|what'?s up|good morning|hola)\b/), bye: has(/\b(bye|gn|good ?night|end(ing)? (the )?stream|gotta go)\b/),
    food: has(/\b(hungry|eat|food|pizza|snack|dinner|lunch|hambre)\b/), love: has(/\b(thank|thanks|love you|ily|gracias)\b/),
    hype: has(/\b(let'?s go|gg|won|win|clutch|got (him|them)|w|easy|ez)\b/), fail: has(/\b(died|dead|lost|miss(ed)?|rip|choked|lag)\b/),
    bet: has(/\b(watch this|bet|i'?m gonna|i will|trust me|mira esto)\b/),
  };
}

/** a seeded shuffle, so the same line gets the same chat @param {string} str */
function rng(str) {
  let h = 2166136261;
  for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

/** @typedef {{ t: number, user: string, text: string, kind: string, tag?: string }} Line  t: seconds after you said it */

/**
 * @param {string} text   the streamer's line, already cleaned
 * @param {string} style  the crowd
 * @param {{ people: string[], real?: string[], said?: string[], quote?: boolean }} o
 *   people: who's in this crowd; real: short lines this crowd really wrote on the clip; said: your lines before this
 *   one (chat calls back to them); quote: false for a line chat mustn't repeat (swearing, a link)
 * @returns {{ lines: Line[], q: string }} q: the bit of your line chat quotes, to remember
 */
export function answer(text, style, { people, real = [], said = [], quote = true }) {
  const r = rng(style + '|' + text + '|' + said.length), seen = new Set();
  /** @param {string[]} a */
  const pick = (a) => { let v = a[0]; for (let i = 0; i < 8; i++) { v = a[Math.floor(r() * a.length)]; if (!seen.has(v)) break; } seen.add(v); return v; };
  const k = read(text), V = k.es ? ES : /** @type {Record<string, any>} */ (VOICES)[style] || VOICES.brainrot;
  const shorts = k.es || !real.length ? V.short : [...real, ...V.short];
  const used = new Set(), crowd = people.length ? people : ['viewer'];
  const who = () => { let u = crowd[0]; for (let i = 0; i < 12; i++) { u = crowd[Math.floor(r() * crowd.length)]; if (!used.has(u)) break; } used.add(u); return u; };
  const q = text.split(' ').reduce((a, w) => (cps((a + ' ' + w).trim()).length <= 28 ? (a + ' ' + w).trim() : a), '') || cut(text, 28);
  const ql = style === 'brainrot' || style === 'dynamic' ? q.toLowerCase() : q;
  const fill = (/** @type {string} */ tpl) => tpl.replace(/\{q\}/g, ql).replace(/\{p\}/g, said.at(-1) || ql);
  /** @type {Line[]} */ const out = [];
  const at = (/** @type {string} */ txt, extra = 0) => Math.min(SPAN - 0.2, REACT * (0.75 + r() * 0.5) + extra + cps(txt).length / CPS * (0.45 + r() * 0.35));
  /** @param {string} txt @param {{ extra?: number, kind?: string, tag?: string }} [o] */
  const say = (txt, o = {}) => out.push({ t: +at(txt, o.extra || 0).toFixed(2), user: who(), text: txt, kind: o.kind || 'ai', ...(o.tag ? { tag: o.tag } : {}) });

  say(pick(shorts), { kind: 'filler' }); say(pick(shorts), { kind: 'filler', extra: 0.3 });
  if (k.or) { // a vote: chat picks a side, loudly
    const [a, b] = k.or.map((x) => x.split(' ').slice(0, 2).join(' ').toUpperCase());
    [a, a, b, a, b].forEach((v, i) => out.push({ t: +(1.5 + i * 0.22 + r() * 0.15).toFixed(2), user: who(), text: v, kind: 'spam', tag: 'vote' }));
  } else if (k.ask && k.verb) {
    let v = '';
    for (const w of k.verb.split(' ')) { if ((v + ' ' + w).trim().length > 16) break; v = (v + ' ' + w).trim(); }
    v = v.replace(/\s+(the|a|an|for|to|of|my|it|at|on|in)$/i, '');
    if (v) say(`${v.toUpperCase()} ${style === 'brainrot' ? '🔥' : ''}`.trim(), { tag: 'vote' });
    say(pick(V.yes), { tag: 'vote' }); say(pick(V.no), { tag: 'vote', extra: 0.5 });
  } else if (k.ask) { say(pick(V.yes), { tag: 'answer' }); say(pick(V.no), { tag: 'answer', extra: 0.4 }); }
  for (const key of /** @type {const} */ (['greet', 'bye', 'food', 'love', 'hype', 'fail', 'bet'])) {
    if (k[key]) { say(pick(V[key]), { tag: key === 'bet' ? 'prediction' : undefined }); say(pick(V[key]), { extra: 0.6 }); break; }
  }
  if (quote) say(fill(pick(V.echo)), { extra: 0.4 }); // somebody quotes you back
  if (quote && !k.ask && text.split(' ').length <= 4) { // short lines get chanted
    const c = cut(k.es ? text : text.toUpperCase(), 24), t0 = 2.1 + r() * 0.4;
    for (let i = 0; i < 4; i++) out.push({ t: +(t0 + i * (0.12 + r() * 0.1)).toFixed(2), user: who(), text: c, kind: 'spam', tag: 'copypasta' });
  }
  if (said.length) say(fill(pick(V.cb)), { tag: 'callback', extra: 1.2 }); // and chat remembers what you said before
  else say(pick(V.gen), { extra: 0.8 });
  out.push({ t: +(4.6 + r() * 1).toFixed(2), user: who(), text: pick(V.late), kind: 'filler', tag: 'latecomer' });
  return { lines: out.sort((a, b) => a.t - b.t), q };
}
