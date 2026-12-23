// @ts-check
// Make, put together: one state (store.js), the preview that stays in view (player + timeline), the five steps and
// what moves between them, and the boot: who's signed in, the crowds, and the page's own flags (?demo=1 and
// ?demo=0, ?sample=1, ?tour=1, ?job=ID, ?preset=ID, ?video=URL on a local dev host, ?plan= in the demo).
// mountMake(root) wires one Make face and returns its cleanup, so the block can bring the face round again.

import { S, emit, on, freshBus, drawnOverlay, crowdMeta, crowdPreset } from './store.js';
import { browserApi, DEMO_STYLES } from '../lib/api.js';
import { FREE_PRESETS } from '../lib/plans.js';
import { roomNow } from './room.js';
import { audienceName, audienceValue, fmtViewers, viewersOf } from './audience.js';
import { sampleChat, clipSpan, fitChat } from './sample.js';
import { player } from './player.js';
import { timeline } from './timeline.js';
import { steps } from './nav.js';
import { stepVideo } from './video.js';
import { stepCrowd } from './crowd.js';
import { crowdMore } from './crowd-more.js';
import { customCrowds } from './custom.js';
import { stepReal } from './real.js';
import { runner } from './run.js';
import { ready } from './ready.js';
import { look } from './look.js';
import { lookMore } from './look-more.js';
import { editor } from './edit/editor.js';
import { extras } from './edit/extras.js';
import { stepOut } from './out.js';
import { watchPage } from './watch.js';
import { shoutBox } from './shout.js';
import { remember } from '../components/account/session.js';
import { keys } from './keys.js';
import { $, $$, bindNotices, nameGroups, note, errText, confirmIt } from './ui.js';
import { LOCKED } from './words.js';
import { crowdFromQuery } from './route.js';
import { carry } from '../lib/carry.js';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** @param {HTMLElement} root the Make face's [data-make] @returns {() => void} */
export function mountMake(root) {
  const letGo = freshBus();
  const { api, demo } = browserApi();
  Object.assign(S, { api, demo });
  bindNotices(root);
  nameGroups(root);
  const p = player($('[data-preview]', root));
  const tl = timeline($('[data-timeline]', root), p);
  const nav = steps(root);
  /** @type {(() => void)[]} */ const stops = [() => tl.stop(), () => p.pause()];

  // ---- the chat on screen
  /** Redraws the chat everywhere (an edit, a new version). @param {any} chat */
  function showChat(chat) {
    p.setChat(chat); tl.setChat(chat);
    $('[data-sample-tag]', root).hidden = !chat || !S.sampleChat;
    $('[data-chat-note]', root).hidden = !!chat;
    emit('chat');
  }
  /** A different chat: fresh undo history. @param {any} chat @param {boolean} yours */
  function loadChat(chat, yours) {
    S.chat = chat; S.sampleChat = !yours;
    ed.reset(chat || { messages: [], pinned: [], crowd: [] });
    showChat(chat);
  }
  /** Before a chat is written for this video: the crowd's own chat for our clip, or nothing for yours. */
  async function refreshSample() {
    if (!S.sampleChat) return;
    if (!S.video.sample) { loadChat(null, false); S.sampleChat = true; showChat(null); return; }
    try { const r = roomNow(S.cs, crowdPreset()); loadChat(await sampleChat(crowdMeta().base, { ...r, audience: audienceName(r.audience) }), false); } catch (e) { note(errText(e), { kind: 'bad' }); }
  }
  /** One version of the job's chat. @param {number} n @param {{ live?: boolean }} [o] */
  async function loadGen(n, { live = false } = {}) {
    if (S.dirty && S.gen !== n && !(await confirmIt('Switch versions?', "Your chat edits aren't saved.", 'Switch anyway'))) return;
    let chat = await S.api.chatJson(S.job.id, n);
    if (S.demo && S.video.sample && chat.duration > S.video.duration + 1) { const { start, len } = await clipSpan(); chat = fitChat(chat, start, len); } // the demo's chats are for the 5-minute source
    S.gen = n;
    loadChat(chat, true);
    emit('job');
    if (live) rd.goLive();
  }
  async function newVideo() {
    if (S.busy) { note('Cancel the upload first, or wait for it.', { kind: 'warn' }); return false; }
    if (S.dirty && !(await confirmIt('Start a new video?', "Your chat edits aren't saved.", 'Start again'))) return false;
    S.job = null; S.gen = null; S.sampleChat = true;
    run.forget(); emit('job');
    await refreshSample();
    nav.go(1);
    return true;
  }
  const media = () => import('../lib/media/index.js');

  // ---- the steps
  const vid = stepVideo(root, { p, reopen: (id) => run.reopen(id), newVideo });
  const crowd = stepCrowd(root);
  crowdMore(root);
  const own = customCrowds(root, { pick: crowd.pick, reload: loadStyles });
  stepReal(root);
  const run = runner(root, { go: nav.go, loadGen, media, videoEl: p.video });
  const rd = ready(root, { p, tl, loadGen });
  const lk = look(root, { p });
  lookMore(root);
  const ed = editor(root, { p, setChat: showChat, loadGen, go: nav.go });
  extras(root, { p, ed, loadGen });
  const out = stepOut(root, { p, newVideo });
  watchPage(root);
  shoutBox(root);
  // Easy setup and Shorts come in when they're first wanted (most visits never open either): setup on its button, a
  // #setup address or the Discord return; Shorts when step 5 comes up
  let gone = false;
  /** @type {Promise<{ open: (at?: string) => void, stop: () => void }> | null} */ let st = null;
  const easySetup = () => (st ||= import('./setup/setup.js').then(({ setup }) =>
    setup(root, { preset: vid.preset, useSample: vid.useSample, pickFile: () => $('[data-file]', root).click(), go: nav.go })));
  $$('[data-setup-open]', root).forEach((b) => b.addEventListener('click', () => easySetup().then((s) => { if (!gone) s.open(); })));
  const wantsSetup = () => { if (!gone && /^#setup/.test(location.hash)) easySetup(); };
  addEventListener('hashchange', wantsSetup);
  if (new URLSearchParams(location.search).has('discord')) easySetup(); else wantsSetup();
  /** @type {Promise<{ stop: () => void }> | null} */ let sh = null;
  const shortsUp = () => { if (!gone) sh ||= import('./shorts.js').then(({ shorts }) => shorts(root, { p })); };
  on('step', (n) => { if (n === 5) shortsUp(); });
  if (S.step === 5) shortsUp();
  stops.push(() => { gone = true; removeEventListener('hashchange', wantsSetup); st?.then((s) => s.stop()); sh?.then((s) => s.stop()); });
  const ks = keys(root, { p, go: nav.go, ed });
  stops.push(nav.stop, crowd.stop, vid.stop, run.stop, rd.stop, lk.stop, ed.stop, out.stop, ks.stop);

  on('overlay', () => p.setLook(drawnOverlay()));
  on('me', () => p.setLook(drawnOverlay()));
  on('style', refreshSample); on('room', refreshSample);
  on('video', (why) => { if (why !== 'meta') refreshSample(); });
  on('edits', () => { root.toggleAttribute('data-dirty', S.dirty); });
  p.setLook(drawnOverlay());
  const leave = (/** @type {BeforeUnloadEvent} */ e) => { if (S.dirty || S.abort || S.saving) e.preventDefault(); };
  addEventListener('beforeunload', leave);
  stops.push(() => removeEventListener('beforeunload', leave));

  // ---- who's signed in, the crowds, the page's flags
  async function loadStyles() {
    try { S.styles = await S.api.styles(); } catch { /* keep what we had */ }
    emit('styles'); own.paint();
  }
  async function boot() {
    S.styles = { presets: DEMO_STYLES.map((s) => ({ ...s, allowed: FREE_PRESETS.includes(s.name) })), custom: [], can_create_custom: false };
    let server = true;
    try { const s = await S.api.session(); if (s.signed_in) S.me = await S.api.me(); } catch { server = false; S.me = null; }
    if (server && !demo) remember(!!S.me);   // the bar's Sign in / Account, right from here on
    if (S.me?.service?.paused) note('New chats are paused for a moment. Previews, fixes and saving still work.', { kind: 'warn' });
    if (server) await loadStyles(); else { emit('styles'); own.paint(); }
    if (S.styles.presets.find((x) => x.name === S.style.name)?.allowed === false && !S.style.custom_id) S.style = { name: 'brainrot', custom_id: null };
    emit('me');
    const q = new URLSearchParams(location.search);
    if (q.has('signed_in')) { // back from a sign-in link
      q.delete('signed_in');
      history.replaceState(history.state, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`);
      if (S.me) note(`Signed in as ${S.me.user?.email}.`);
    }
    const v = q.get('video');
    if (v && LOCAL.test(location.hostname)) { try { const b = await (await fetch(v)).blob(); await vid.useFile(new File([b], v.split('/').pop() || 'video.mp4', { type: b.type || 'video/mp4' })); } catch (e) { note(errText(e), { kind: 'bad' }); } }
    if (q.get('preset')) vid.preset(/** @type {string} */ (q.get('preset')), { quiet: true });
    // what another face carried here (src/lib/carry.js): a video dropped on Pricing, a crowd or an audience picked on
    // Home or Crowds (also ?crowd= ?audience=), the clip's time when Try it free turned the block
    const got = carry.take();
    if (got.file) await vid.useFile(got.file);
    const asked = got.crowd && got.crowd !== S.style.name ? crowdFromQuery(`?crowd=${got.crowd}`, S.styles.presets) : null;
    if (asked && 'locked' in asked) {
      note(`${asked.locked.label} comes ${LOCKED}: see Pricing. Brain-rot, Dynamic and Wholesome are free.`, { kind: 'warn' });
      carry.put({ crowd: S.style.name }); // said once: the other faces carry the crowd Make really has
    }
    else if (asked) crowd.pick(asked.pick.name, null);
    const viewers = got.viewers && got.viewers !== viewersOf(crowd.room().audience) ? got.viewers : 0;
    if (viewers) crowd.change('audience', audienceValue(viewers));
    if ((asked && 'pick' in asked) || viewers) note(`Carried over: ${[asked && 'pick' in asked ? asked.pick.label : '', viewers ? `${fmtViewers(viewers)} watching` : ''].filter(Boolean).join(', ')}. Step 2 has it.`);
    if (q.get('sample') === '1') vid.useSample();
    if (got.t !== undefined && !got.file) p.startAt(got.t); // the clip keeps playing through the turn
    if (S.chat && !S.sampleChat) loadChat(S.chat, true); else await refreshSample(); // the face came round again: the chat is still here
    if (q.get('job') && server) await run.reopen(/** @type {string} */ (q.get('job')));
    if (q.get('tour') === '1') nav.tour(true);
    root.dataset.booted = '';
  }
  boot().catch((e) => note(errText(e), { kind: 'bad' })).finally(() => { $('[data-loading]', root).hidden = true; });

  return () => { stops.forEach((f) => { try { f(); } catch { /* already gone */ } }); letGo(); };
}
