// @ts-check
// Step 2, "Real people too": your viewers' approved comments (all the ones not used yet, one post's, or none),
// which go in first (the first to come in, or the most-liked) and how many (a slider up to the plan's limit), and a
// YouTube Premiere's chat replay, woven into the chat with a ✅ when it's written. The counts and posts come from
// Community; the replay file goes up with the job (or before a redo).

import { S, on, limits } from './store.js';
import { parseLiveChat } from '../lib/replay.js';
import { REAL_MAX } from '../lib/realpick.js';
import { $, $$, h, bytes, group, slider, choice } from './ui.js';

const MAX = 20 * 1024 * 1024;

/** @param {HTMLElement} root */
export function stepReal(root) {
  const box = $('.mk-real', root);
  const post = /** @type {HTMLSelectElement} */ ($('[data-post]', box));
  const file = /** @type {HTMLInputElement} */ ($('[data-replay]', box));
  const offset = /** @type {HTMLInputElement} */ ($('[data-replay-offset]', box));
  const state = $('[data-replay-state]', box), remove = $('[data-replay-remove]', box);

  // which go in first, and how many
  const pickBox = $('[data-real-pick]', box);
  /** approved comments waiting: not used yet, and per post (unknown until Community answers) */
  const waiting = { unused: /** @type {number | undefined} */ (undefined), posts: /** @type {Map<number, number>} */ (new Map()) };
  const cap = () => { const c = limits().real_comments; return c === 'unlimited' ? REAL_MAX : Math.max(1, +c || 10); };
  const howMany = () => Math.min(S.real.count || cap(), cap());
  const have = () => (S.real.source === 'post' ? waiting.posts.get(/** @type {number} */ (S.real.post_id)) : waiting.unused);
  /** @param {number} v */
  const effect = (v) => {
    const n = have();
    if (n !== undefined && n <= v) return n ? `All ${n} waiting go in.` : 'None waiting yet. Approve some in Community.';
    const which = S.real.order === 'liked' ? (v === 1 ? 'The most-liked one goes in' : `The ${v} most-liked go in`)
      : v === 1 ? 'The first to come in goes in' : `The first ${v} to come in go in`;
    return `${which}; the rest wait for the next video.${S.real.order === 'liked' ? ' Comments without likes (drop page, Discord) count after every liked one, newest first.' : ''}`;
  };
  const order = choice({ legend: 'Which go in first', name: 'mk-real-order', value: S.real.order,
    options: [['oldest', 'The first to come in'], ['liked', 'The most-liked']], onPick: (v) => { S.real.order = /** @type {any} */ (v); paintPick(); } });
  const count = slider({ label: 'How many go in', min: 1, max: cap(), step: 1, value: howMany(), effect,
    fmt: (v) => (v >= cap() ? `${v} (the most)` : String(v)), onInput: (v) => { S.real.count = v >= cap() ? null : v; } });
  pickBox.append(order.wrap, count.wrap);
  function paintPick() {
    pickBox.hidden = S.real.source === 'none';
    count.input.max = String(cap());
    count.set(howMany());
  }

  $$(`input[name="${group('mk-real')}"]`, box).forEach((r) => r.addEventListener('change', () => {
    Object.assign(S.real, { source: /** @type {any} */ (r.value), post_id: r.value === 'post' ? (+post.value || null) : null });
    $('[data-real-post]', box).hidden = r.value !== 'post';
    paintPick();
  }));
  post.addEventListener('change', () => { S.real.post_id = +post.value || null; paintPick(); });

  async function counts() {
    const n = $('[data-real-count]', box), review = $('[data-review]', box);
    if (!S.me) { n.textContent = '(sign in to use them)'; review.replaceChildren(); waiting.unused = undefined; waiting.posts = new Map(); paintPick(); return; }
    try {
      const [c, p] = await Promise.all([S.api.comments('approved', { unused: 1, limit: 1 }), S.api.posts()]);
      const left = c.counts?.approved_unused ?? 0, pending = c.counts?.pending ?? 0;
      waiting.unused = left;
      n.textContent = left ? `(${left} waiting)` : '(none waiting yet)';
      review.replaceChildren(pending ? h('a', { href: '/community/#comments' }, `${pending} new comment${pending === 1 ? '' : 's'} to look over`) : h('a', { href: '/community/#integrations' }, 'Where comments come from'));
      const posts = p.posts || [], approved = (/** @type {any} */ x) => x.approved_count ?? x.comment_counts?.approved ?? 0;
      waiting.posts = new Map(posts.map((/** @type {any} */ x) => [x.id, approved(x)]));
      post.replaceChildren(...(posts.length ? posts.map((/** @type {any} */ x) => h('option', { value: x.id }, `${x.title} (${approved(x)})`)) : [h('option', { value: '' }, 'No posts yet')]));
      $('input[value="post"]', box).disabled = !posts.length;
    } catch { n.textContent = ''; }
    paintPick();
  }

  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    if (f.size > MAX) { state.textContent = `${f.name} is ${bytes(f.size)}: the most is 20 MB.`; file.value = ''; return; }
    const msgs = parseLiveChat(await f.text(), +offset.value || 0);
    if (!msgs.length) { state.textContent = `No chat messages in ${f.name}. It should be the .live_chat.json from yt-dlp.`; file.value = ''; return; }
    S.premiere = { file: f, offset: +offset.value || 0 };
    state.textContent = `${f.name}: ${msgs.length} messages, from ${Math.round(msgs[0].t)} s to ${Math.round(/** @type {any} */ (msgs.at(-1)).t)} s. They come in when the chat is written.`;
    remove.hidden = false;
  });
  offset.addEventListener('change', () => { if (S.premiere) S.premiere.offset = +offset.value || 0; });
  remove.addEventListener('click', () => {
    S.premiere = null; file.value = ''; state.textContent = 'Removed.'; remove.hidden = true;
    if (S.job?.replay) S.api.deleteReplay(S.job.id).catch(() => {});
  });

  on('me', counts);
  paintPick();
}

/** What the job is told about real viewers. */
export const realOptions = () => ({ source: S.real.source, ...(S.real.source === 'post' && S.real.post_id ? { post_id: S.real.post_id } : {}), replay: !!S.premiere,
  ...(S.real.source === 'none' ? {} : { order: S.real.order, ...(S.real.count ? { count: S.real.count } : {}) }) });

/** Sends the replay file before writing (and takes it off when it's been removed). @param {string} jobId */
export async function syncReplay(jobId) {
  if (S.premiere) await S.api.uploadReplay(jobId, S.premiere.file, S.premiere.offset);
}
