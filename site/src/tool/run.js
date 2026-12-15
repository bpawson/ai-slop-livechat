// @ts-check
// Writing the chat, for real: the job on the server (createJob, the uploads, start, then following it), or a redo
// with another crowd on a video it has already watched (generate). One plain cost line above the one button, the
// sign-in gate when you're signed out, Cancel while it uploads (nothing is charged), the paused and waiting notes,
// and an error box with Try again, Get more minutes, Dismiss and Help.

import { S, emit, on, crowdMeta, crowdPreset, minutesFor, minutesLeft, hasChat } from './store.js';
import { serverSettings, saved } from './room.js';
import { uploadParts, jobBody } from './upload.js';
import { clipFile, CLIP_NAME } from './sample.js';
import { realOptions, syncReplay } from './real.js';
import { think } from './think.js';
import { $, $$, h, note, errText, confirmIt } from './ui.js';
import { wait } from '../lib/http.js';
import { signInForm } from '../components/account/signin.js';
import { backHere } from './route.js';

const fmtMin = (/** @type {number} */ m) => (Math.round(m * 10) / 10).toString();

/**
 * @param {HTMLElement} root
 * @param {{ go: (n: number) => void, loadGen: (n: number, o?: { live?: boolean }) => Promise<void>, media: () => Promise<any>, videoEl: HTMLVideoElement }} ctx
 */
export function runner(root, { go, loadGen, media, videoEl }) {
  const box = $('#step-3', root);
  const view = think($('[data-run]', box));
  const err = $('[data-error]', box), paused = $('[data-paused]', box);
  // the button you pressed goes away while it writes: focus moves to the list of what it's doing, and from there (if
  // you haven't moved on) to "Your chat is ready" when it's done, so a keyboard or a screen reader never lands nowhere
  const list = $('[data-think-list]', box), readyH = $('[data-ready-h]', box);
  const lost = () => { const a = document.activeElement; return !(a instanceof HTMLElement) || a === document.body || !a.isConnected || !a.getClientRects().length; };
  const followRun = () => { if (lost()) list.focus({ preventScroll: true }); };
  const handBack = () => { if (lost() || document.activeElement === list) readyH.focus(); };

  // ---- what it costs, and the button that says what it'll do
  function paint() {
    const j = S.job, ready = j?.status === 'ready', meta = crowdMeta(), gate = !S.me && !S.demo;
    $('[data-gate]', box).hidden = !gate || S.busy;
    if (gate) gateForm();
    $('[data-run]', box).hidden = !S.busy && !box.dataset.ran;
    const est = minutesFor(), left = minutesLeft();
    const lim = S.me?.limits || {}, f = lim.extra_generation_factor;
    let why = '', cost = '';
    if (S.busy) why = 'It is writing one now';
    else if (S.video.state === 'reading') why = 'Still reading your video';
    else if (S.video.state === 'bad') why = "This browser can't play that video";
    else if (S.me?.service?.paused) why = 'New chats are paused for a moment. Previews still work.';
    else if (ready && j.state === 'generating') why = 'It is writing one now';
    if (ready) {
      cost = j.included_generations_left > 0 ? `Writing it again as ${meta.label} is included: ${j.included_generations_left} more left for this video, no new watching needed.`
        : `Writing it again as ${meta.label} uses ${fmtMin(j.extra_generation_minutes)} of your ${fmtMin(left)} minutes. You get them back if it fails.`;
      if (j.included_generations_left <= 0 && left < j.extra_generation_minutes) why ||= 'Not enough minutes';
    } else if (S.me) {
      const r = (lim.included_generations || 0) - 1; // rewrites with another crowd that come with it
      const incl = r > 0 ? ` ${r === 1 ? 'One rewrite' : `${r} rewrites`} with another crowd ${r === 1 ? 'is' : 'are'} included${f ? `; after that, each costs ${Math.round(f * 100)}% of this video's minutes` : ''}.` : '';
      cost = `Uses ${fmtMin(est)} of your ${fmtMin(left)} minutes and takes ${eta()}.${incl}`;
      if (left < est) why ||= 'Not enough minutes';
      if (S.video.duration > (lim.max_video_minutes || 10) * 60 + 1) why ||= `This account takes videos up to ${lim.max_video_minutes} minutes`;
    } else if (!gate) cost = `A pretend run: nothing is charged. It takes about ${eta()}.`;
    if (!ready && S.video.state !== 'ready') cost = ''; // no length yet, so no cost to say
    const label = ready ? `Write it again as ${meta.label}` : 'Write the chat';
    for (const b of $$('[data-write]', root)) { b.textContent = label; b.disabled = !!why || gate; b.title = why || ''; }
    for (const c of $$('[data-cost]', root)) c.textContent = gate ? 'Writing a chat needs a free account (step 3).' : why && !S.busy ? `${why}.${cost ? ` ${cost}` : ''}` : cost;
    const short = !!S.me && why === 'Not enough minutes';
    for (const m of $$('[data-more-minutes]', root)) m.replaceChildren(short ? h('a.mk-btn', { href: '/account/#plan' }, 'Get more minutes') : '');
    $('[data-start]', box).hidden = hasChat() || S.busy || gate;
    $('[data-estimate]', box).textContent = cost;
  }
  const eta = () => { const s = 15 + Math.ceil(S.video.duration / (S.analysis.interval || 4)) * 0.15 + (S.video.duration / 60) * 9 + 30; return s < 90 ? 'about a minute' : `about ${Math.round(s / 60)} minutes`; };

  /** @param {any} e @param {(() => void) | null} retry */
  function showError(e, retry) {
    if (!e) { err.hidden = true; err.replaceChildren(); return; }
    const money = e?.status === 402;
    err.hidden = false;
    err.replaceChildren(h('p', null, h('b', null, "That didn't work. "), errText(e)), h('p.mk-row', null,
      retry ? h('button.mk-btn', { type: 'button', onclick: () => { showError(null, null); retry(); } }, 'Try again') : null,
      money && S.me ? h('a.mk-btn', { href: '/account/#plan' }, 'Get more minutes') : null,
      h('button.mk-btn', { type: 'button', onclick: () => showError(null, null) }, 'Dismiss'),
      h('a.mk-link', { href: '/help/#getting-started' }, 'Help')));
    setTimeout(() => $('button', err)?.focus(), 0);
  }
  /** @param {any} j */
  function showPaused(j) {
    const outage = j?.waiting?.reason === 'openai' ? j.waiting : null, line = /paused/i.test(j?.stage || '') && (j.status === 'queued' || j.state === 'generating');
    paused.hidden = !outage && !line;
    const text = outage ? `The AI service we use is having trouble. Your video is safe and your minutes are held: it keeps trying by itself for up to ${Math.round((outage.max_wait_s || 1800) / 60)} minutes, and gives the minutes back if it still can't.`
      : 'Lots of people are making chats right now, so yours is waiting in line. It starts by itself and your minutes are held. You can close this tab and come back.';
    if (!paused.hidden && paused.textContent !== text) paused.textContent = text;
  }

  /** Follows the job until the version it's writing is done. @param {number | null} want */
  async function follow(want) {
    for (;;) {
      await wait(document.hidden ? 5000 : S.demo ? 700 : 1500);
      let j;
      try { j = await S.api.getJob(S.job.id); } catch (e) { if ([0, 429].includes(/** @type {any} */ (e).status) || /** @type {any} */ (e).status >= 500) continue; throw e; }
      S.job = j; emit('job');
      const g = want ? j.generations.find((/** @type {any} */ x) => x.n === want) : j.generations.at(-1);
      view.job(j, g);
      showPaused(j);
      if (j.status === 'failed') throw new Error(j.error || 'Watching the video failed on our side. Your minutes went back.');
      if (j.status === 'ready' && g?.status === 'failed') throw new Error(g.error || "Writing the chat failed. You weren't charged for it.");
      if (j.status === 'ready' && g?.status === 'done') { showPaused(null); return g.n; }
    }
  }

  async function runNew() {
    S.busy = true; S.abort = new AbortController(); box.dataset.ran = '';
    const signal = S.abort.signal;
    emit('busy'); showError(null, null);
    view.reset({ upload: true });
    followRun();
    $('[data-cancel]', box).hidden = false;
    /** @type {any} */ let job = null;
    try {
      const file = S.video.file || (await clipFile());
      const M = await media();
      const probe = await M.probe(file, videoEl);
      const body = jobBody({ duration: S.video.duration, width: S.video.width, height: S.video.height, name: S.video.name, probe, analysis: S.analysis,
        settings: serverSettings(S.cs, crowdPreset()), style: S.style, real: realOptions() });
      try { job = await S.api.createJob(body); } catch (e) {
        if (!(/** @type {any} */ (e).status === 503 && /check that text/i.test(/** @type {any} */ (e).message))) throw e;
        await wait(4000, signal); job = await S.api.createJob(body); // a moderation hiccup is usually gone a moment later
      }
      S.job = job; emit('job');
      remember(job.id);
      await uploadParts({ api: S.api, media: M, file, job, probe, duration: S.video.duration, listen: S.analysis.listen, signal, show: view });
      if (S.premiere) await syncReplay(job.id);
      S.abort = null; $('[data-cancel]', box).hidden = true;
      S.job = await S.api.startJob(job.id); emit('job');
      note('Sent. The AI is watching your video now: you can close this tab and come back.');
      refreshMe();
      const n = await follow(null);
      view.done();
      await loadGen(n, { live: true });
      handBack();
    } catch (e) {
      const cancelled = /** @type {any} */ (e)?.name === 'AbortError';
      if (job && S.job?.status === 'created') { try { await S.api.deleteJob(job.id); } catch { /* best effort */ } S.job = null; emit('job'); forget(); }
      if (cancelled) { note('Cancelled. Nothing was charged.', { kind: 'warn' }); delete box.dataset.ran; }
      else { view.fail(); showError(e, S.job ? null : write); }
    } finally {
      S.busy = false; S.abort = null; $('[data-cancel]', box).hidden = true;
      emit('busy'); refreshMe();
    }
  }

  async function redo() {
    S.busy = true; box.dataset.ran = '';
    emit('busy'); showError(null, null);
    view.reset({ upload: false });
    followRun();
    try {
      await syncReplay(S.job.id);
      const body = { settings: serverSettings(S.cs, crowdPreset()), real: realOptions(), ...(S.style.custom_id ? { custom_style_id: S.style.custom_id } : { style: S.style.name }) };
      S.job = await S.api.generate(S.job.id, body); emit('job');
      const n = await follow(Math.max(...S.job.generations.map((/** @type {any} */ g) => g.n)));
      view.done();
      await loadGen(n);
      handBack();
    } catch (e) { view.fail(); showError(e, redo); } finally { S.busy = false; emit('busy'); refreshMe(); }
  }

  /** The one button: a new chat, or this video again with the crowd you picked. */
  async function write() {
    if (S.busy || (!S.me && !S.demo) || S.video.state !== 'ready') { go(3); return; }
    if (S.dirty && !(await confirmIt('Write it again?', 'Your chat edits aren\'t saved. A new version starts from the crowd, not from your edits.', 'Write it anyway'))) return;
    go(3);
    if (S.job?.status === 'ready') return redo();
    return runNew();
  }
  $$('[data-write]', root).forEach((b) => b.addEventListener('click', write));
  $('[data-cancel]', box).addEventListener('click', () => S.abort?.abort());

  // ---- signed out: the site's one sign-in form (accounts' signin.js), landing back on this step signed in
  /** @type {{ el: HTMLElement, stop: () => void } | null} */ let signin = null;
  function gateForm() {
    const slot = $('[data-signin-slot]', box);
    if (signin || !slot || (S.me || S.demo)) return;
    signin = signInForm({ next: backHere('3'), title: '' }); // step 3's own heading says what it's for
    slot.replaceChildren(signin.el);
  }

  /** Reopens a job from ?job= or the list in step 1: its latest chat, still writing if it is. @param {string} id */
  async function reopen(id) {
    try {
      const j = await S.api.getJob(id);
      S.job = { ...j, __reopened: !S.video.file || undefined }; emit('job');
      const local = (/** @type {any} */ (saved.get('jobfiles') || {}))[id];
      const name = local?.name || j.title || 'video';
      // our clip comes back by itself; your own video stays on your computer, so until it's picked again nothing plays
      // under the chat, and nothing is saved over our clip by mistake
      const ours = name === CLIP_NAME || name === CLIP_NAME.replace(/\.mp4$/, '');
      if (!S.video.file && !ours) { videoEl.removeAttribute('src'); videoEl.removeAttribute('poster'); videoEl.load(); }
      Object.assign(S.video, { name, duration: local?.duration || j.declared_s || S.video.duration, width: local?.w || S.video.width, height: local?.h || S.video.height,
        ...(S.video.file ? {} : { sample: ours, state: /** @type {const} */ ('ready') }) });
      emit('video', 'meta');
      const done = j.generations.filter((/** @type {any} */ g) => g.status === 'done').at(-1);
      if (done) await loadGen(done.n);
      if (j.status === 'queued' || j.status === 'analyzing' || j.state === 'generating') {
        S.busy = true; box.dataset.ran = ''; emit('busy'); view.reset({ upload: false }); go(3);
        follow(null).then((n) => { view.done(); return loadGen(n, { live: !done }); }, (e) => { view.fail(); showError(e, null); })
          .finally(() => { S.busy = false; emit('busy'); });
      } else if (j.status === 'created') { note("That upload never finished. Start again with the video.", { kind: 'warn' }); S.job = null; emit('job'); }
    } catch (e) { note(errText(e), { kind: 'bad' }); }
  }

  async function refreshMe() {
    if (!S.me) return;
    try { S.me = await S.api.me(); emit('me'); } catch { /* keep what we had */ }
  }
  /** @param {string} id */
  function remember(id) {
    const m = /** @type {Record<string, any>} */ (saved.get('jobfiles') || {});
    m[id] = { name: S.video.name, size: S.video.file?.size || 0, duration: S.video.duration, w: S.video.width, h: S.video.height };
    const keys = Object.keys(m); if (keys.length > 60) delete m[keys[0]];
    saved.set('jobfiles', m);
    history.replaceState(history.state, '', `?${new URLSearchParams({ ...(S.demo ? { demo: '1' } : {}), job: id })}`);
  }
  function forget() { history.replaceState(history.state, '', location.pathname + (S.demo ? '?demo=1' : '')); }

  for (const t of /** @type {const} */ (['me', 'job', 'busy', 'style', 'room', 'video', 'chat'])) on(t, paint);
  paint();
  return { write, reopen, paint, forget, refreshMe, stop: () => { S.abort?.abort(); view.stop(); signin?.stop(); } };
}

