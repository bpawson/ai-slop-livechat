// @ts-check
// Step 4's two drawers: the pinned lines (each with when it stops, and Unpin) and "Have a part rewritten": the AI
// writes 2 seconds to 2 minutes again with what it already knows about the video; real viewers' lines and your
// own stay. It costs a quarter of that stretch's minutes (3 seconds at least), and the cost shows before you press.

import { S, on, hasChat } from '../store.js';
import { $, h, mmss, note, errText } from '../ui.js';
import { pinHold, setPinEnd, unpin, partProblem } from './ops.js';

const HOLDS = [5, 8, 15, 30];

/** @param {HTMLElement} root @param {{ p: import('../player.js').Player, ed: import('./editor.js').Editor, loadGen: (n: number) => Promise<void> }} o */
export function extras(root, { p, ed, loadGen }) {
  const box = $('#step-4', root);
  const end = () => S.video.duration || S.chat?.duration || 0;

  function pins() {
    const list = S.chat?.pinned || [];
    $('[data-pin-n]', box).textContent = String(list.length);
    $('[data-pins]', box).replaceChildren(list.length ? h('ul.mk-pins', null, list.map((/** @type {any} */ pin) => {
      const hold = pinHold(pin, end());
      const sel = h('select', { 'aria-label': `When ${pin.user}'s pinned line stops`, onchange: () => ed.change(() => setPinEnd(pin, sel.value === 'end' ? 'end' : +sel.value, end())) },
        [...new Set([...HOLDS, ...(hold === 'end' ? [] : [hold])])].sort((a, b) => a - b).map((s) => h('option', { value: s, selected: hold === s }, `after ${s} s`)),
        h('option', { value: 'end', selected: hold === 'end' }, 'at the end'));
      return h('li', null, h('button.mk-t', { type: 'button', onclick: () => p.seek(pin.t_start) }, mmss(pin.t_start)), h('b', null, pin.user), h('span', null, pin.text),
        h('label.mk-small', null, 'Stops ', sel), h('button.mk-btn.sm', { type: 'button', onclick: () => ed.change(() => unpin(S.chat, pin), 'Unpinned.') }, 'Unpin'));
    })) : h('p.small', null, 'Nothing pinned. P pins the selected line; a pinned line stays at the top of the chat.'));
  }

  // ---- have a part rewritten
  const r0 = /** @type {HTMLInputElement} */ ($('[data-r0]', box)), r1 = /** @type {HTMLInputElement} */ ($('[data-r1]', box));
  const rnote = $('[data-rnote]', box), go = /** @type {HTMLButtonElement} */ ($('[data-r-go]', box));
  const secs = (/** @type {number} */ len) => Math.max(3, Math.ceil(len * (S.me?.limits?.extra_generation_factor ?? 0.25)));
  function check() {
    const a = +r0.value, b = +r1.value;
    const why = r0.value === '' || r1.value === '' ? 'Pick where it starts and ends.' : partProblem(a, b, end());
    const own = !S.job || S.sampleChat ? 'Write the chat for your video first (step 3): the sample has nothing to rewrite with.' : '';
    const cost = why || own ? '' : S.demo ? ' In the demo it costs nothing.' : ` It costs ${secs(b - a)} seconds of your minutes, back if it fails.`;
    rnote.textContent = own || why || `Rewrites ${mmss(a)} to ${mmss(b)}.${cost}`;
    go.disabled = !!(own || why || S.busy);
  }
  r0.addEventListener('input', check); r1.addEventListener('input', check);
  $('[data-r-near]', box).addEventListener('click', () => {
    const t = p.now(); r0.value = String(Math.max(0, Math.round(t - 15))); r1.value = String(Math.min(Math.floor(end()), Math.round(t + 15))); check();
  });
  go.addEventListener('click', async () => {
    const a = +r0.value, b = +r1.value;
    if (S.dirty) await ed.save(false);
    const from = /** @type {number} */ (S.gen);
    go.disabled = true;
    const busy = $('[data-fix-busy]', box);
    busy.hidden = false; busy.textContent = `Rewriting ${mmss(a)} to ${mmss(b)}...`;
    try {
      const r = await S.api.regenerateWindow(S.job.id, { generation: S.gen, t0: a, t1: b }, S.chat);
      S.job = r.job || (await S.api.getJob(S.job.id));
      await loadGen(r.generation);
      note(`Rewrote ${mmss(a)} to ${mmss(b)} as version ${r.generation}.`, { undo: () => loadGen(from) });
      p.seek(a);
    } catch (e) { note(errText(e), { kind: 'bad' }); } finally { busy.hidden = true; check(); }
  });

  on('chat', () => { if (hasChat() || S.chat) pins(); check(); });
  on('job', check); on('me', check);
}
