// @ts-check
// Build time only (page frontmatter): numbers and lines from the real chats for the sample clip, so pages can
// print them as plain HTML. Reads the same files the browser draws (public/demo, public/media/clip.json).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEMO_STYLES } from '../../lib/demo/fixtures.js';
import { FREE_PRESETS } from '../../lib/plans.js';
import { nameColor } from '../chat/colors.js';

// astro builds from site/, so public/ is under the working directory (import.meta.url moves when bundled)
const read = (/** @type {string} */ p) => JSON.parse(readFileSync(join(process.cwd(), 'public', p), 'utf8'));
const { start, len } = read('media/clip.json');

/** Every crowd, in the order people pick them, with its real chat stats for the clip and one line it wrote. */
export function crowds() {
  const order = ['brainrot', 'dynamic', 'cynical', 'devotional', 'wholesome', 'sportscaster', 'backseat', 'studyhall'];
  return order.map((name) => {
    const s = /** @type {any} */ (DEMO_STYLES.find((x) => x.name === name));
    const chat = read(`demo/chat.${name}.json`);
    /** @type {Record<string, string>} */
    const roles = Object.fromEntries((chat.crowd || []).map((/** @type {any} */ c) => [c.name, c.role]));
    const msgs = chat.messages.filter((/** @type {any} */ m) => m.t >= start && m.t < start + len);
    const sizes = msgs.map((/** @type {any} */ m) => [...m.text].length).sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
    const ok = (/** @type {any} */ m) => m.kind !== 'real' && !m.text.includes('@') && [...m.text].length > 18 && [...m.text].length < 60;
    // a line from just after the elimination at 0:18 if there is one, that's when chat has the most to say
    const line = msgs.find((/** @type {any} */ m) => ok(m) && m.t - start > 18.5) || msgs.find(ok);
    // the name colour the chat itself would use on a dark panel
    const at = (/** @type {any} */ m) => ({ user: m.user, text: m.text, at: +(m.t - start).toFixed(1), color: nameColor(m.user, roles[m.user] || 'viewer', 'vivid', false) });
    // a few to show on a card: the good ones, spread across the clip
    const good = msgs.filter(ok), few = [0, 0.35, 0.62, 0.85].map((u) => good[Math.floor(u * good.length)]).filter(Boolean);
    return { name, label: s.label, tagline: s.tagline, free: FREE_PRESETS.includes(name), count: msgs.length,
      median: sizes[Math.floor(sizes.length / 2)], line: line ? at(line) : null, lines: [...new Set(few)].map(at),
      /** every line on the clip, in order, for a chat that follows the clip's clock */ all: msgs.map(at) };
  });
}
