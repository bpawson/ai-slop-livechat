// @ts-check
// Step 3's "Your chat is ready": what's about THIS chat. Play from the start or jump to the best bit (the star on
// the timeline; a fresh chat starts there, LIVE), the versions of it (each crowd, each saved edit, each redone
// part) and "Meet your regulars", which lights up whoever is typing and jumps to their next line.

import { S, on, hasChat } from './store.js';
import { bestBit } from './moments.js';
import { $, h, mmss, say } from './ui.js';

/**
 * @param {HTMLElement} root
 * @param {{ p: import('./player.js').Player, tl: ReturnType<typeof import('./timeline.js').timeline>, loadGen: (n: number) => Promise<void> }} o
 */
export function ready(root, { p, tl, loadGen }) {
  const box = $('[data-ready]', root), liveTag = $('[data-live-tag]', root);
  /** @type {{ t: number, start: number, why: string } | null} */ let best = null;
  /** @type {Map<string, HTMLElement>} */ let cards = new Map();

  function paint() {
    box.hidden = !hasChat();
    if (box.hidden) { tl.setStar(null); return; }
    const c = S.chat, n = c.messages.length, real = c.messages.filter((/** @type {any} */ m) => m.kind === 'real').length;
    best = bestBit(c, S.video.duration);
    tl.setStar(best ? best.t : null);
    $('[data-ready-what]', box).textContent = `${c.label || c.style}: ${n} lines in ${mmss(S.video.duration)}${real ? `, ${real} from real viewers` : ''}${S.gen ? `, version ${S.gen}` : ''}.`;
    $('[data-best]', box).disabled = !best;
    $('[data-best-why]', box).textContent = best ? `The best bit is at ${mmss(best.t)}: ${best.why}.` : '';
    versions(); cast();
  }

  function versions() {
    const gens = (S.job?.generations || []);
    const wrap = $('[data-versions]', box);
    wrap.hidden = gens.length < 2 && !gens.some((/** @type {any} */ g) => g.edit);
    $('[data-version-chips]', box).replaceChildren(...gens.map((/** @type {any} */ g) => {
      const st = S.styles.presets.find((x) => x.name === g.style) || S.styles.custom.find((x) => `custom:${x.id}` === g.style);
      const what = g.edit ? (g.edit.kind === 'window' ? `part redone from ${g.edit.from}` : `your edits on ${g.edit.from}`) : st?.label || st?.name || g.style;
      return h('button.pick.mk-chip', { type: 'button', 'aria-pressed': String(S.gen === g.n), disabled: g.status !== 'done',
        title: g.status === 'failed' ? g.error || 'failed' : g.status !== 'done' ? 'still writing' : `${g.message_count || ''} lines`,
        onclick: async () => { if (S.gen !== g.n) await loadGen(g.n); } }, `${g.n}: ${what}${g.status === 'done' ? '' : g.status === 'failed' ? ' (failed)' : ' (writing)'}`);
    }));
    const j = S.job, left = j?.included_generations_left;
    $('[data-version-note]', box).textContent = left == null ? '' : left > 0 ? `${left} more included rewrite${left === 1 ? '' : 's'} with another crowd (step 2).`
      : `More rewrites cost ${j.extra_generation_minutes} minutes each.`;
  }

  function cast() {
    const list = $('[data-cast-list]', box), regs = (S.chat?.plan?.cast || []).slice(0, 8);
    $('[data-cast]', box).hidden = !regs.length;
    const avatar = Object.fromEntries((S.chat?.crowd || []).map((/** @type {any} */ u) => [u.name, u.avatar]));
    cards = new Map();
    list.replaceChildren(...regs.map((/** @type {any} */ r) => {
      const li = h('li', null, h('button.mk-reg', { type: 'button', onclick: () => {
        const next = S.chat.messages.find((/** @type {any} */ m) => m.user === r.user && m.t > p.now() + 0.5) || S.chat.messages.find((/** @type {any} */ m) => m.user === r.user);
        if (next) { p.seek(Math.max(0, next.t - 1)); say(`${r.user}, at ${mmss(next.t)}.`); }
      } }, h('i', { 'aria-hidden': 'true', style: { background: avatar[r.user] || '' } }), h('b', null, r.user), r.stance ? h('span', null, r.stance) : null, r.bet?.text ? h('small', null, `bets: ${r.bet.text}`) : null,
      r.pal ? h('small', null, `${r.pal_type === 'bestie' ? 'bestie' : 'rival'}: ${r.pal}`) : null));
      cards.set(r.user, li);
      return li;
    }));
  }
  /** Lights up the regulars who typed in the last two seconds. @param {number} t */
  function typing(t) {
    if (!cards.size) return;
    const now = new Set(S.chat.messages.filter((/** @type {any} */ m) => m.t <= t && m.t > t - 2).map((/** @type {any} */ m) => m.user));
    cards.forEach((li, u) => li.toggleAttribute('data-typing', now.has(u)));
  }

  /** Starts a fresh chat at the best bit, live. */
  function goLive() {
    if (!best) { p.seek(0); return; }
    p.seek(best.start); p.play();
    liveTag.hidden = false;
    say(`Your chat is ready. Playing from the best bit, ${mmss(best.t)}.`);
  }
  $('[data-from-start]', box).addEventListener('click', () => { p.seek(0); p.play(); });
  $('[data-best]', box).addEventListener('click', () => { if (best) { p.seek(best.start); p.play(); } });
  p.video.addEventListener('pause', () => { liveTag.hidden = true; });
  const off = p.on(typing);

  on('chat', paint); on('job', versions); on('styles', versions);
  return { goLive, stop: off };
}
