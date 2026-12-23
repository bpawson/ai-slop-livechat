// The public spot ids (/make/#spot-<id>): every one is on a real control in the Make face's markup, on the step
// SPOTS says, and every control marked in the markup is listed.
import { describe, it, expect } from 'vitest';
import { readFile, readdir } from 'node:fs/promises';
import { SPOTS, isSpot } from '../../src/tool/spots.js';
import { spotFromHash } from '../../src/tool/route.js';
import { SITE } from './helpers.js';

const DIR = `${SITE}src/components/make/`;
const marked = new Map(); // id -> step of the file it's in (0: not a step)
for (const f of (await readdir(DIR)).filter((x) => x.endsWith('.astro'))) {
  const s = await readFile(DIR + f, 'utf8'), step = +(s.match(/data-step="(\d)"/)?.[1] || 0);
  for (const [, id] of s.matchAll(/data-spot="([a-z0-9-]+)"/g)) marked.set(id, step);
}
const html = (await Promise.all((await readdir(DIR)).filter((x) => x.endsWith('.astro')).map((f) => readFile(DIR + f, 'utf8')))).join('\n');

describe('SPOTS', () => {
  it('names only controls that are in the markup, on the right step', () => {
    for (const [id, s] of Object.entries(SPOTS)) {
      expect(marked.has(id), id).toBe(true);
      expect(marked.get(id), id).toBe(s.step);
    }
  });
  it('gives every spot a static id="spot-<id>", so a /make/#spot-<id> link has its target in the page', () => {
    for (const id of Object.keys(SPOTS)) {
      expect(html.match(new RegExp(`id="spot-${id}"`, 'g'))?.length, id).toBe(1);
      expect(html, id).toMatch(new RegExp(`id="spot-${id}" data-spot="${id}"`));
    }
  });
  it('lists every marked control', () => {
    for (const id of marked.keys()) expect(isSpot(id), id).toBe(true);
  });
  it('are plain ids the #spot- address takes', () => {
    for (const id of Object.keys(SPOTS)) expect(spotFromHash(`#spot-${id}`)).toBe(id);
    expect(isSpot('nope')).toBe(false);
    expect(isSpot('constructor')).toBe(false);
  });
});
