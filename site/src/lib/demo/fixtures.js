// @ts-check
// Demo data: the crowds (mirrors GET /api/styles: slopchat/styles/*.json), the generation numbers, and the
// loaders for the real engine outputs in /demo (tools/build_landing_data.py, tools/build_demo_analysis.py).

/** @param {string} audience @param {number} regulars @param {number} humor @param {number} helpfulness @param {number} [wordiness] */
const room = (audience, regulars, humor, helpfulness, wordiness = 0.25) => ({ audience, regulars, humor, helpfulness, wordiness });

// "defaults" = the crowd's starting room (wordiness: slopchat/settings.py 0.25 unless the style sets its own)
export const DEMO_STYLES = Object.freeze([
  { name: 'backseat', label: 'Backseat Pros', tagline: 'sharp callouts, real reads, zero chill', accent: '#3ec7ff', defaults: room('medium', 0.6, 0.5, 0.85, 0.2) },
  { name: 'brainrot', label: 'Brain-rot', tagline: 'skibidi sigma ohio chat, fully cooked', accent: '#a3ff12', defaults: room('medium', 0.4, 0.8, 0.15) },
  { name: 'cynical', label: 'Cynical', tagline: 'dry, unimpressed, has seen it all', accent: '#9aa4b2', defaults: room('medium', 0.7, 0.7, 0.35, 0.35) },
  { name: 'devotional', label: 'Devotional', tagline: 'a congregation that worships your every move', accent: '#ffd36e', defaults: room('medium', 0.8, 0.55, 0.2) },
  { name: 'dynamic', label: 'Dynamic', tagline: 'a real mixed crowd whose mood swings with the game', accent: '#ff4fd8', defaults: room('medium', 0.5, 0.6, 0.35) },
  { name: 'sportscaster', label: 'Sports-caster', tagline: 'play-by-play commentary from the cheap seats', accent: '#ff8a1f', defaults: room('medium', 0.45, 0.65, 0.4) },
  { name: 'studyhall', label: 'Study Hall', tagline: 'a curious class taking notes on your every word', accent: '#ffb347', defaults: room('small', 0.75, 0.4, 0.9, 0.35) },
  { name: 'wholesome', label: 'Wholesome', tagline: 'the kindest chat on the internet', accent: '#6fe3a3', defaults: room('medium', 0.85, 0.5, 0.45) },
]);

// demo only; the real numbers come from the server (plans.py INCLUDED_GENERATIONS / EXTRA_GENERATION_FACTOR)
export const INCLUDED_GENERATIONS = 2;
export const EXTRA_GENERATION_FACTOR = 0.25;

// One fixture per crowd, plus variants made with other settings, so the demo answers the Audience and Language
// pickers: every crowd has a tiny room (~8 viewers, regulars 1) and a huge one (~20k viewers, regulars 0);
// dynamic also has Spanish. Any other pick gets the crowd's usual chat.
/** @type {{ style: string, when: (c: Record<string, any>) => boolean, file: string }[]} */
const VARIANTS = [
  { style: 'dynamic', when: (c) => c.language === 'es', file: 'dynamic.es' },
  ...DEMO_STYLES.flatMap(({ name }) => [
    { style: name, when: (/** @type {any} */ c) => c.audience === 'tiny', file: `${name}.tiny` },
    { style: name, when: (/** @type {any} */ c) => c.audience === 'huge', file: `${name}.huge` },
  ]),
];

/**
 * Which fixture answers this crowd + chat settings.
 * @param {string} style
 * @param {Record<string, any> | null} [chat]
 */
export function demoChatFile(style, chat = {}) {
  const name = DEMO_STYLES.some((s) => s.name === style) ? style : 'brainrot';
  return VARIANTS.find((v) => v.style === name && v.when(chat || {}))?.file || name;
}

/**
 * @typedef {object} FixtureOptions
 * @property {typeof fetch} [fetch]
 * @property {string} [base]     where the chat.*.json and analysis.json files are served (default /demo/)
 * @property {string} [clipUrl]  {start, len} of the sample clip inside the fixture video (default /media/clip.json)
 */

/** @param {FixtureOptions} [options] */
export function createFixtures({ fetch: doFetch = (...a) => globalThis.fetch(...a), base = '/demo/', clipUrl = '/media/clip.json' } = {}) {
  /** @type {Promise<any> | null} */
  let analysisP = null;
  /** @type {Promise<number> | null} */
  let clipStartP = null;
  return {
    /** A fresh copy of the fixture chat (callers weave into it). @param {string} style @param {any} [settings] */
    chat: (style, settings) => doFetch(`${base}chat.${demoChatFile(style, settings?.chat)}.json`).then((r) => r.json()),
    /** The fixture video's own analysis (finds, story), loaded once; null if it can't be read. */
    analysis: () => (analysisP ||= doFetch(`${base}analysis.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)),
    /** Where the sample clip starts inside the fixture video, in seconds. */
    clipStart: () => (clipStartP ||= doFetch(clipUrl).then((r) => r.json()).then((d) => d.start ?? 128).catch(() => 128)),
  };
}
