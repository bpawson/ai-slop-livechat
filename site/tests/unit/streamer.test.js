// "You're the streamer": the crowd answers at the engine's timing, the same line gets the same answer, and the local
// blocklist refuses what chat must not repeat (the terms come from safe.json, never written out here).
import { describe, expect, it } from 'vitest';
import { answer, SPAN, REACT, CPS } from '../../src/components/streamer/answer.js';
import { blocklist, clean, MAX } from '../../src/components/streamer/blocklist.js';
import safe from '../../src/components/streamer/safe.json';

const people = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
const rot13 = (s) => s.replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode(((c.charCodeAt(0) - b + 13) % 26) + b); });

describe('answer', () => {
  it('lands a beat late and within the burst, the engine\'s timing', () => {
    const { lines } = answer('watch this', 'brainrot', { people });
    expect(lines.length).toBeGreaterThan(5);
    expect(lines[0].t).toBeGreaterThanOrEqual(REACT * 0.75);
    for (const l of lines) expect(l.t).toBeLessThanOrEqual(SPAN);
    // a long line takes longer to type than a short one (about CPS characters a second)
    const long = lines.filter((l) => l.kind === 'ai').sort((a, b) => b.text.length - a.text.length)[0];
    expect(long.t).toBeGreaterThan(REACT * 0.75 + long.text.length / CPS * 0.45 - 0.01);
  });
  it('is the same every time for the same line and crowd', () => {
    expect(answer('gg', 'wholesome', { people })).toEqual(answer('gg', 'wholesome', { people }));
  });
  it('votes on an either/or', () => {
    const votes = answer('should I push or wait?', 'dynamic', { people }).lines.filter((l) => l.tag === 'vote').map((l) => l.text);
    expect(votes).toEqual(expect.arrayContaining(['PUSH', 'WAIT']));
  });
  it('never quotes a line it was told not to', () => {
    const { lines } = answer('my link is here', 'cynical', { people, quote: false });
    expect(lines.some((l) => l.text.toLowerCase().includes('my link'))).toBe(false);
  });
  it('uses the crowd\'s own real short lines when it has them', () => {
    const real = ['only this one'];
    const all = Array.from({ length: 20 }, (_, i) => answer(`line ${i}`, 'brainrot', { people, real }).lines).flat();
    expect(all.some((l) => l.text === 'only this one')).toBe(true);
  });
});

describe('the local blocklist', () => {
  const check = blocklist(safe);
  it('refuses a listed term, also in leetspeak and stretched', () => {
    const term = rot13(safe.block.words.find((w) => rot13(w).length >= 5 && /^[a-z]+$/.test(rot13(w))));
    expect(check(term)).toBe('block');
    expect(check(`lol ${term.replace(/o/g, '0').replace(/e/g, '3')}${term.at(-1).repeat(3)} lol`)).toBe('block');
  });
  it('answers a link without repeating it', () => {
    expect(check('go to www.example.com')).toBe('mild');
  });
  it('lets ordinary lines through', () => {
    for (const t of ['gg', 'chat, should I push or wait?', "I'm so hungry", 'watch this']) expect(check(t)).toBe(null);
  });
  it('cleans control characters and caps the length', () => {
    expect(clean('hi\u0000‮ there')).toBe('hi there');
    expect([...clean('x'.repeat(200))].length).toBe(MAX);
  });
});
