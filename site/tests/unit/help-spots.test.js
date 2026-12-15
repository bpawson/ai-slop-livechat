// Help's "Show me in Make" buttons: every answer that has one names a spot Make really has (src/tool/spots.js), or
// "tour" (Make's whole walk), so a renamed control can't leave a button that lights nothing.
import { describe, it, expect } from 'vitest';
import { readFile, readdir } from 'node:fs/promises';
import { SPOTS } from '../../src/tool/spots.js';
import { SITE } from './helpers.js';

const DIR = `${SITE}src/content/help/`;
const shows = [];
for (const f of (await readdir(DIR)).filter((x) => x.endsWith('.json'))) {
  for (const a of JSON.parse(await readFile(DIR + f, 'utf8')).articles) if (a.show !== undefined) shows.push([a.id, a.show]);
}

describe('Help "Show me in Make"', () => {
  it('is on the answers about Make controls', () => {
    expect(shows.length).toBeGreaterThanOrEqual(19);
  });
  it('names only spots Make has', () => {
    for (const [id, spot] of shows) expect(spot === 'tour' || Object.hasOwn(SPOTS, spot), `${id} -> ${spot}`).toBe(true);
  });
});
