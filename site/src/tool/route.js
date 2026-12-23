// @ts-check
// The addresses other faces send people to Make with: #step-1 to #step-5 (Home's five steps, Crowds' "Make your
// own") and ?crowd=<name> (Crowds' "Use this crowd"). Plain functions, unit-tested; nav.js and make.js use them.

/** "#step-3" -> 3; anything else -> null. @param {string} hash */
export function stepFromHash(hash) {
  const m = /^#step-([1-5])$/.exec(hash || '');
  return m ? +m[1] : null;
}

/** "#spot-crowd" -> "crowd" (Help's "Show me": open the step and light that control); else null. @param {string} hash */
export function spotFromHash(hash) {
  const m = /^#spot-([a-z0-9-]{1,30})$/.exec(hash || '');
  return m ? m[1] : null;
}

/** The address bar's hash for a step. @param {number} n */
export const stepHash = (n) => `#step-${n}`;

/**
 * Where a sign-in link lands: this page again (a full load, so it starts signed in), at a step or a setup screen.
 * @param {string} at '3' for step 3, or 'setup-make' and the like
 * @param {string} [search] the page's query string (?job= and friends stay)
 */
export function backHere(at, search = globalThis.location?.search || '') {
  const q = new URLSearchParams(search);
  q.set('signed_in', '1');
  return `/make/?${q}#${/^\d$/.test(at) ? `step-${at}` : at}`;
}

/**
 * Which crowd ?crowd= asks for: the preset to pick, or a locked one (it comes with bought minutes), or nothing
 * for a missing or unknown name.
 * @param {string} search the page's query string
 * @param {{ name: string, label?: string, allowed?: boolean }[]} presets the crowd list (/api/styles)
 * @returns {{ pick: { name: string, label?: string } } | { locked: { name: string, label?: string } } | null}
 */
export function crowdFromQuery(search, presets) {
  const want = new URLSearchParams(search).get('crowd');
  const p = want ? presets.find((x) => x.name === want.trim().toLowerCase()) : undefined;
  if (!p) return null;
  return p.allowed === false ? { locked: p } : { pick: p };
}
