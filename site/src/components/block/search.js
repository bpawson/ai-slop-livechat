// @ts-check
// One search over Help: its answers and its technical sections, read from the Help page itself. The palette
// (Ctrl+K) and Help's own box both ask this, so they find the same things in the same order.

/** @typedef {{ label: string, href: string, id: string, hint: string, text: string }} Item */

/** Lowercase words, accents folded, punctuation dropped (but #, ., / and - kept: "#00ff00", "chat.json", "/slop"). @param {string} s */
export const words = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}#./-]+/gu, ' ').trim().split(' ').filter(Boolean);

/** Everything searchable on a Help page (its document, or the face itself). @param {ParentNode} root @returns {Item[]} */
export function indexFrom(root) {
  /** @type {Item[]} */
  const out = [];
  for (const el of root.querySelectorAll('[data-art]')) {
    const tech = el.tagName === 'SECTION';
    const label = (el.querySelector(tech ? 'h3' : 'summary')?.textContent || '').trim();
    if (!label) continue;
    out.push({ label: tech ? `Technical: ${label}` : label, href: `/help/#${el.id}`, id: el.id, hint: 'help', text: words(el.textContent || '').join(' ') });
  }
  return out;
}

/** @type {Promise<Item[]> | null} */
let help = null;
/** Help's index, read once (from the page in front if it's Help, otherwise fetched: the same file the block turns to). */
export function helpIndex() {
  const here = document.querySelector('[data-face="help"]');
  if (here) return (help ||= Promise.resolve(indexFrom(here)));
  return (help ||= fetch('/help/').then((r) => r.text()).then((t) => indexFrom(new DOMParser().parseFromString(t, 'text/html'))).catch(() => { help = null; return []; }));
}

/**
 * What matches every word, best first: words in the title count most, then words anywhere; ties keep page order.
 * @template {{ label: string, text?: string }} T
 * @param {T[]} items @param {string} query @returns {T[]}
 */
export function match(items, query) {
  const q = words(query);
  if (!q.length) return items.slice();
  return items
    .map((it, i) => {
      const title = words(it.label).join(' '), body = it.text || title;
      if (!q.every((w) => body.includes(w) || title.includes(w))) return null;
      return { it, i, score: q.filter((w) => title.includes(w)).length * 2 + (title.startsWith(q[0]) ? 1 : 0) };
    })
    .filter((x) => x !== null)
    .sort((a, b) => /** @type {any} */ (b).score - /** @type {any} */ (a).score || /** @type {any} */ (a).i - /** @type {any} */ (b).i)
    .map((x) => /** @type {any} */ (x).it);
}
