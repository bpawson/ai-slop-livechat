// @ts-check
// The drop page's proof of work (from web/js/drop.js). Before a comment is posted, the browser finds a nonce
// whose SHA-256 of "token:nonce" starts with `bits` zero bits ({algorithm: "sha256-leading-zero-bits"} from
// GET /api/public/{handle}/challenge). A challenge is spent by one POST, even a refused one: after a failed
// send, fetch a fresh challenge and solve again.

/** @param {Uint8Array} digest */
export function leadingZeroBits(digest) {
  let z = 0;
  for (const b of digest) { if (b === 0) { z += 8; continue; } z += Math.clz32(b) - 24; break; }
  return z;
}

/**
 * @param {string} token  the challenge token
 * @param {number} bits   the challenge difficulty
 * @returns {Promise<string>} the nonce, as the server expects it
 */
export async function solveChallenge(token, bits) {
  const enc = new TextEncoder();
  for (let n = 0; ; n++) {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`${token}:${n}`)));
    if (leadingZeroBits(d) >= bits) return String(n);
  }
}
