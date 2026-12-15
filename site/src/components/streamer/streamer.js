// @ts-check
// "You're the streamer": the visitor types a line (or taps one) and the chat on the clip answers it, a beat late, at
// the engine's own timing, in the voice of the crowd that's on. No model runs here: it's a keyword reader with replies
// written for this clip (answer.js), and the note under the box says so. The answers go into the clip's own chat at the
// moment you spoke, so they replay there every loop like the rest of it. Local only: nothing is sent anywhere. The
// line is cleaned and checked against a small local blocklist before chat repeats it, and only ever drawn as text.
//
//   const s = streamer(rootEl, clipController, () => 'brainrot');   ...   s.stop();
import { answer, SPAN } from './answer.js';
import { clean, blocklist } from './blocklist.js';
import { reduced } from '../block/still.js';

/** @typedef {ReturnType<typeof import('../clip/clip.js').clip>} Clip */

const YOU = 'you';
/** @type {Promise<((t: string) => 'block' | 'mild' | null) | null> | null} */
let filter = null;
// the terms (the big part) only load when someone first goes to type; the filter code is small and comes along
const loadFilter = () => (filter ||= import('./safe.json').then((s) => blocklist(s.default)).catch(() => null));
const secs = (/** @type {number} */ t) => `${t.toFixed(1)} s`;

/**
 * @param {HTMLElement} root   the Streamer.astro block
 * @param {Clip} clip          the clip whose chat answers
 * @param {() => string} crowd the crowd that's on
 */
export function streamer(root, clip, crowd) {
  const form = /** @type {HTMLFormElement} */ (root.querySelector('form'));
  const input = /** @type {HTMLInputElement} */ (form.querySelector('input'));
  const note = /** @type {HTMLElement} */ (root.querySelector('[data-note]'));
  const heard = /** @type {HTMLElement} */ (root.querySelector('[data-heard]'));
  const hint = note.textContent || '';
  /** @type {string[]} */ const said = [];
  /** @type {ReturnType<typeof setTimeout>[]} */ let timers = [];
  let refused = false;

  /** @param {string} raw @param {boolean} typed */
  async function say(raw, typed) {
    const text = clean(raw);
    if (!text) { input.focus(); return; }
    // no blocklist (it didn't load): chat still answers, but never quotes the line back
    const check = await loadFilter(), verdict = check ? check(text) : 'mild';
    if (verdict === 'block') {
      note.textContent = "Chat won't repeat that one. Try another line.";
      refused = true;
      if (typed) input.select();
      return;
    }
    const chat = clip.chat;
    if (!chat) return;
    refused = false;
    if (typed) input.value = '';
    const people = (chat.crowd || []).filter((/** @type {any} */ u) => u.role !== 'creator' && u.name !== YOU).map((/** @type {any} */ u) => u.name);
    // the crowd's own short lines from its real chat on the clip, so it sounds like itself
    const real = [...new Set(chat.messages.filter((/** @type {any} */ m) => m.kind !== 'real' && m.user !== YOU && !m.text.includes('@') && [...m.text].length <= 14)
      .map((/** @type {any} */ m) => m.text))];
    const { lines, q } = answer(text, crowd(), { people, real, said, quote: verdict !== 'mild' });
    if (verdict !== 'mild') said.push(q);

    // into the clip's chat at this second; past the end of the clip it carries on from the start, like the loop
    const len = clip.video.duration || 45, t0 = clip.now();
    const at = (/** @type {number} */ t) => +(t >= len ? t - len : t).toFixed(2);
    clip.setChat({
      ...chat,
      crowd: [...(chat.crowd || []).filter((/** @type {any} */ u) => u.name !== YOU), { name: YOU, role: 'creator' }],
      messages: [...chat.messages, { t: at(t0), user: YOU, text, kind: 'ai', tag: 'streamer' }, ...lines.map((l) => ({ ...l, t: at(t0 + l.t) }))],
    });
    if (clip.video.paused) clip.play();
    // on a phone the clip is above the box: bring it back into view to watch chat answer
    const frame = clip.video.parentElement, view = (frame?.closest('[data-panel]') || document.documentElement).getBoundingClientRect();
    const box = frame?.getBoundingClientRect();
    if (frame && box && (box.top < view.top || box.bottom > Math.min(view.bottom, innerHeight))) frame.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });

    heard.replaceChildren(...lines.map((l) => Object.assign(document.createElement('li'), { textContent: `${secs(l.t)} later, ${l.user}: ${l.text}` })));
    timers.forEach(clearTimeout);
    note.textContent = 'Chat is answering on the clip...';
    // the answer lands at its real times, so the count waits for the last line
    timers = [setTimeout(() => {
      note.textContent = `Chat answered ${lines.length} times, from ${secs(lines[0].t)} to ${secs(lines.at(-1)?.t || 0)} after you. It's in the clip at 0:${String(Math.floor(t0)).padStart(2, '0')} now.`;
    }, Math.min(SPAN, (lines.at(-1)?.t || 0) + 0.3) * 1000)];
  }

  const onSubmit = (/** @type {SubmitEvent} */ e) => { e.preventDefault(); say(input.value, true); };
  const onPick = (/** @type {MouseEvent} */ e) => {
    const b = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('[data-say]'));
    if (b) say(b.textContent || '', false);
  };
  const onInput = () => { if (refused) { refused = false; note.textContent = hint; } };
  form.addEventListener('submit', onSubmit);
  root.addEventListener('click', onPick);
  input.addEventListener('input', onInput);
  input.addEventListener('focus', loadFilter, { once: true });
  return {
    say,
    stop() {
      timers.forEach(clearTimeout); timers = [];
      form.removeEventListener('submit', onSubmit); root.removeEventListener('click', onPick); input.removeEventListener('input', onInput);
    },
  };
}
