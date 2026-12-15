// @ts-check
// Reading the address safely. Anyone can type or link any URL, so a malformed %-escape (#%E0) or a hash that names
// something every object has (#constructor, #__proto__) reads as plain text and finds nothing, never an error.

/** decodeURIComponent that never throws: a malformed escape reads as it was written. @param {string} s */
export function decoded(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** The id a #hash names: '#how-minutes' -> 'how-minutes', '' for none. @param {string} hash */
export const hashId = (hash) => decoded(String(hash || '').replace(/^#/, ''));

/**
 * A lookup in a plain table that only sees the table's own keys.
 * @template T @param {Record<string, T>} table @param {string} key @returns {T | undefined}
 */
export const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);
