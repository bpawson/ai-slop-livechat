// The engine's own sizing, mirrored exactly so Make can say what a room will be before anything is spent:
// slopchat/generate.py AUDIENCE (viewers and chatters per audience preset) and slopchat/showrunner.py sizes() (how many
// regulars, running bits, lore moments and polls get planned). tests/test_engine_sizes.py runs this file against the
// Python, so a change there that isn't made here fails the tests. No imports: it runs in node too.

export const AUDIENCE = {
  tiny: { viewers: 8, chatters: 8 }, small: { viewers: 40, chatters: 15 }, medium: { viewers: 200, chatters: 30 },
  big: { viewers: 2000, chatters: 45 }, huge: { viewers: 20000, chatters: 60 },
};

// Python's round(): halves go to the even neighbour (round(2.5) == 2, round(7.5) == 8)
export function pyRound(x) {
  const f = Math.floor(x);
  if (x - f === 0.5) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}

/** showrunner.sizes(minutes, humor, regulars, chatters); callbacks off plans no bits or lore, arcs off no cast. */
export function planSizes(minutes, humor, regulars = 0.5, chatters = 30, { callbacks = true, arcs = true } = {}) {
  const m = Math.max(1, minutes);
  const cast = pyRound((3 + 9 * regulars) * (m < 20 ? 1 : 1.25));
  const out = {
    n_lore: Math.trunc(Math.min(16, 4 + m * 0.4)),
    n_bits: Math.trunc(Math.max(1, Math.min(10, pyRound((1.5 + 2.5 * humor) * (1 + m / 20))))),
    n_polls: Math.trunc(Math.min(5, 1 + Math.floor(m / 4))),
    n_cast: Math.trunc(Math.max(2, Math.min(cast, 12, chatters - 1))),
  };
  if (!callbacks) Object.assign(out, { n_lore: 0, n_bits: 0 });
  if (!arcs) out.n_cast = 0;
  return out;
}
