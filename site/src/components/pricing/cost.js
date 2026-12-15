// @ts-check
// What a video costs and which of the offer's buckets covers it, in whole seconds, the way the server charges
// (server/app/credits.py): the video's length rounded up to a second pays for watching it and the first 2 crowds,
// and each crowd after that is a quarter of the length, rounded up. No looks, no page: Calc.astro draws it.

const INCLUDED = 2, EXTRA = 0.25;

/** @param {number} videoS @param {number} crowds @returns {number} seconds of minutes spent */
export function costS(videoS, crowds) {
  const v = Math.max(1, Math.ceil(videoS));
  return v + Math.max(0, crowds - INCLUDED) * Math.max(1, Math.ceil(v * EXTRA));
}

/** "30 minutes", "1 minute", "12 min 41 s", "40 s". @param {number} s */
export function say(s) {
  s = Math.round(s);
  const m = Math.floor(s / 60), r = s % 60;
  if (!r) return `${m} minute${m === 1 ? '' : 's'}`;
  return m ? `${m} min ${r} s` : `${r} s`;
}

/** @param {number} n */
export const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
/** @param {number} usd */
const money = (usd) => `$${usd < 10 ? usd.toFixed(2) : usd.toFixed(0)}`;

/**
 * @typedef {{ name: string, usd: number, minutes: number }} Pack
 * @typedef {{ freeMinutes: number, freeCrowds: number, packs: Pack[], packLongest: number }} Offer
 * @typedef {{ name: string, capS: number, free: boolean, copies: number, spillS: number, shut: string, says: string, each: string }} Bucket
 *   copies: how many whole runs of this video it holds; spillS: what doesn't fit when it can't hold one;
 *   shut: why it can't take this video at all ('' when it can); says: the one line under it
 */

/**
 * @param {number} videoS @param {number} crowds @param {Offer} offer
 * @returns {{ costS: number, freeOk: boolean, buckets: Bucket[], answer: string }}
 */
export function cover(videoS, crowds, offer) {
  const c = costS(videoS, crowds), freeCap = offer.freeMinutes * 60, longest = offer.packLongest * 60;
  const tooLongForFree = videoS > freeCap, tooManyForFree = crowds > offer.freeCrowds;
  const freeOk = !tooLongForFree && !tooManyForFree && c <= freeCap;

  /** @type {Bucket} */
  const free = { name: 'Free', capS: freeCap, free: true, copies: freeOk ? 1 : 0, spillS: 0, shut: '', says: '', each: '' };
  if (tooManyForFree) { free.shut = 'crowds'; free.says = `${offer.freeCrowds} crowds at most`; }
  else if (freeOk) { free.says = 'once'; free.each = '$0'; }
  else { free.spillS = c - Math.min(c, freeCap); free.says = tooLongForFree ? `videos up to ${offer.freeMinutes} min` : `${say(c - freeCap)} short`; }

  const packs = offer.packs.map((p) => {
    const capS = p.minutes * 60, copies = videoS > longest ? 0 : Math.floor(capS / c);
    /** @type {Bucket} */
    const b = { name: p.name, capS, free: false, copies, spillS: 0, shut: '', says: '', each: '' };
    if (videoS > longest) { b.shut = 'length'; b.says = `videos up to ${offer.packLongest} min`; }
    else if (!copies) { b.spillS = c - capS; b.says = `${say(c - capS)} short`; }
    else { b.says = times(copies); b.each = `about ${money(p.usd * c / capS)} each`; }
    return b;
  });

  const head = `${say(videoS)} of video with ${crowds} crowd${crowds === 1 ? '' : 's'} is ${say(c)}.`;
  let tail;
  if (freeOk) tail = 'Free covers it, once.';
  else if (videoS > longest) tail = `That's longer than a pack takes (${offer.packLongest} minutes). Cut it into parts.`;
  else {
    const why = tooLongForFree ? `Free stops at ${offer.freeMinutes}-minute videos` : tooManyForFree ? `Free has ${offer.freeCrowds} crowds`
      : `that's more than Free's ${offer.freeMinutes} minutes`;
    const fits = packs.filter((b) => b.copies);
    const list = fits.map((b, i) => `the ${b.name} ${i ? '' : 'covers it '}${times(b.copies)}`);
    const joined = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];
    tail = fits.length ? `${why[0].toUpperCase()}${why.slice(1)}, so this one needs a pack: ${joined}.` : `${why[0].toUpperCase()}${why.slice(1)}, and it needs more than one pack.`;
  }
  return { costS: c, freeOk, buckets: [free, ...packs], answer: `${head} ${tail}` };
}
