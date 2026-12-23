// @ts-check
// Step 3's progress list: the six steps of a run as they happen (snapshots on your computer, sending, watching and
// listening, the story, casting the room, writing), real snapshots of your video, one bar, one plain line of what's
// going on with the time left, and what it found (lines it heard, text it read, the regulars, lines it wrote).

import { $, $$, h, mmss, roughly, say } from './ui.js';

const ORDER = ['snap', 'send', 'watch', 'story', 'cast', 'write'];

/** @param {HTMLElement} box the run area of step 3 */
export function think(box) {
  const bar = /** @type {HTMLProgressElement} */ ($('[data-progress]', box));
  const said = $('[data-said]', box), shots = $('[data-shots]', box), finds = $('[data-finds]', box);
  /** @type {string[]} */ let urls = [];
  const seen = new Set();
  let t0 = 0, label = '';

  /** @param {string} id @param {'todo' | 'now' | 'done' | 'fail' | 'skip'} st @param {string} [text] */
  function set(id, st, text) {
    const li = $(`[data-think="${id}"]`, box);
    if (!li) return;
    if (li.dataset.state !== st && st === 'now') say(`${$('b', li).textContent}.`);
    li.dataset.state = st;
    if (text !== undefined) $('[data-think-say]', li).textContent = text;
  }
  /** Everything before id is done, id is happening. @param {string} id @param {string} [text] */
  function at(id, text) {
    const k = ORDER.indexOf(id);
    ORDER.forEach((x, i) => { const li = $(`[data-think="${x}"]`, box); if (i < k && li.dataset.state !== 'skip') set(x, 'done'); });
    set(id, 'now', text);
  }
  /** The line under the bar, with the time left from how fast the bar is moving. @param {string} text @param {number | null} [frac] */
  function line(text, frac = null) {
    if (text !== label) { label = text; t0 = performance.now(); }
    if (frac !== null) bar.value = Math.max(0, Math.min(1, frac));
    const el = (performance.now() - t0) / 1000, left = frac && frac > 0.04 && frac < 1 && el > 2 ? el / frac - el : null;
    said.textContent = `${text}${left ? `, about ${roughly(left + 1)} left` : ''}`;
  }
  /** @param {string} kind @param {string} text */
  function find(kind, text) {
    const key = `${kind}|${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    finds.append(h('li', { dataset: { kind } }, h('b', null, kind), ' ', text));
    while (finds.children.length > 8) finds.firstElementChild?.remove();
  }

  return {
    /** A new run. @param {{ upload: boolean }} o a redo starts at casting the room */
    reset({ upload }) {
      urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; seen.clear();
      shots.replaceChildren(); finds.replaceChildren(); bar.value = 0; label = '';
      $$('[data-think]', box).forEach((li) => { li.dataset.state = 'todo'; });
      if (!upload) for (const id of ['snap', 'send', 'watch', 'story']) set(id, 'skip', 'already done for this video');
      shots.hidden = !upload;
    },
    listening: () => { at('snap', 'listening for the loud moments first'); line('Listening for the loud moments'); },
    /** @param {{ t: number, blob: Blob }} f @param {{ loud: boolean, k: number, total: number }} o */
    frame(f, { loud, k, total }) {
      at('snap', `${k} of ${total}`);
      line(`Taking snapshots of your video, ${k} of ${total}`, (k / total) * 0.3);
      if (shots.children.length < 12 || loud) {
        const url = URL.createObjectURL(f.blob); urls.push(url);
        shots.append(h('figure', { dataset: loud ? { loud: '' } : null }, h('img', { src: url, alt: '', width: 96, height: 54 }), h('figcaption', null, `${mmss(f.t)}${loud ? ' loud' : ''}`)));
        while (shots.children.length > 12) shots.firstElementChild?.remove();
      }
    },
    /** @param {number} sent @param {number} total @param {string} what */
    sending(sent, total, what) { at('send', `${sent} of ${total} files, ${what}`); line(`Sending ${what}, ${sent} of ${total}`, 0.3 + (sent / Math.max(1, total)) * 0.2); },
    /** What the server says, every poll. @param {any} j @param {any} g the generation being written */
    job(j, g) {
      const p = j.peek || {};
      if (j.status === 'queued') { at('watch', 'waiting for a free spot'); line(/paused/i.test(j.stage || '') ? 'Waiting in line: lots of people are making chats' : 'Waiting for a free spot', null); }
      if (j.status === 'analyzing') {
        const w = p.watch;
        at('watch', w ? `heard ${w.heard}, read ${w.read}, up to ${mmss(w.upto || 0)}` : j.stage === 'transcribing' ? 'listening to what is said' : 'watching the snapshots');
        line(j.stage === 'transcribing' ? 'Listening to what is said' : 'Watching the snapshots', 0.5 + Math.min(0.7, j.progress || 0) * 0.3);
      }
      for (const q of p.watch?.quotes || []) find('heard', `${mmss(q.t)} "${q.text}"`);
      for (const r of p.watch?.reads || []) find('read', `${mmss(r.t)} ${r.text}`);
      if (j.status === 'ready' && g && g.status !== 'done') {
        const cast = p.cast && p.cast.gen === g.n ? p.cast : null, write = p.write && p.write.gen === g.n ? p.write : null;
        if (p.story?.summary) find('story', p.story.summary);
        if (!cast) { at('cast', 'names, grudges and bets, before anyone types'); line('Casting the room', 0.8); } // the story is done by then (said once, not every poll)
        else {
          set('cast', 'done', `${cast.room} in the room, ${cast.regulars.length} regulars, ${cast.bits.length} running jokes`);
          for (const r of cast.regulars.slice(0, 4)) find('regular', `${r.user}${r.stance ? `: ${r.stance}` : ''}`);
          at('write', write ? `part ${write.done} of ${write.total}` : 'every line, timed to its moment');
          line('Writing the chat', write ? 0.82 + (write.done / write.total) * 0.17 : 0.82);
          for (const l of write?.lines || []) find('wrote', `${l.user}: ${l.text}`);
        }
        if (g.retry_in_s != null || j.waiting?.reason === 'openai') line('The AI service is having a moment; it tries again by itself', null);
      }
    },
    done() { ORDER.forEach((x) => { if ($(`[data-think="${x}"]`, box).dataset.state !== 'skip') set(x, 'done'); }); bar.value = 1; said.textContent = 'Done.'; },
    fail() { const now = $('[data-think][data-state="now"]', box); if (now) set(now.dataset.think, 'fail'); },
    stop() { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; },
  };
}
/** @typedef {ReturnType<typeof think>} Think */
