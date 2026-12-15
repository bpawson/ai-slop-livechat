// The drop page's proof of work: the nonce it finds really has the leading zero bits the server checks
// (server/app/community.py verifies sha256("token:nonce")).
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { solveChallenge, leadingZeroBits } from '../../src/lib/pow.js';

const zeros = (s) => leadingZeroBits(new Uint8Array(createHash('sha256').update(s).digest()));

describe('proof of work', () => {
  it('counts leading zero bits', () => {
    expect(leadingZeroBits(new Uint8Array([0, 0, 0x80]))).toBe(16);
    expect(leadingZeroBits(new Uint8Array([0x0f, 0xff]))).toBe(4);
    expect(leadingZeroBits(new Uint8Array([0xff]))).toBe(0);
  });
  it('finds the first nonce that meets the difficulty', async () => {
    for (const [token, bits] of [['demo.abc', 12], ['t0k3n.xyz', 8], ['x', 0]]) {
      const nonce = await solveChallenge(token, bits);
      expect(zeros(`${token}:${nonce}`)).toBeGreaterThanOrEqual(bits);
      for (let n = 0; n < +nonce; n++) expect(zeros(`${token}:${n}`)).toBeLessThan(bits);
    }
  });
});
