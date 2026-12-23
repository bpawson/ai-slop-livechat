// Reading the address safely (src/lib/url.js): every face that reads a #hash or a %-escaped path goes through it, so a
// typed or linked URL never throws or finds what every object has.
import { describe, it, expect } from 'vitest';
import { decoded, hashId, own } from '../../src/lib/url.js';

describe('url', () => {
  it('reads a malformed escape as written instead of throwing', () => {
    expect(() => decodeURIComponent('%E0%A4%A')).toThrow(); // what the faces called before
    expect(decoded('%E0%A4%A')).toBe('%E0%A4%A');
    expect(decoded('%zz')).toBe('%zz');
    expect(decoded('caf%C3%A9')).toBe('café');
  });
  it('turns a hash into the id it names', () => {
    expect(hashId('#how-minutes')).toBe('how-minutes');
    expect(hashId('#%')).toBe('%');
    expect(hashId('')).toBe('');
    expect(hashId('#spot%2Dcrowd')).toBe('spot-crowd');
  });
  it("only finds a table's own keys", () => {
    const t = { crowd: '/crowds/' };
    expect(own(t, 'crowd')).toBe('/crowds/');
    for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) expect(own(t, k)).toBeUndefined();
  });
});
