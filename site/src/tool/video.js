// @ts-check
// Step 1, your video: our clip or yours (picked, or dropped anywhere on the face), "What is it?" (one pick sets
// what the AI is told, a chat spot clear of that game's HUD and a crowd, with Undo), a video you made before, and
// under More options your own words, how often it looks and whether it listens. Once a video has been watched
// those three are fixed for it, and the step says so.

import { S, emit, on, persist } from './store.js';
import { CONTENT_PRESETS } from './words.js';
import { CLIP_NAME, CLIP_URL, CLIP_POSTER } from './sample.js';
import { $, $$, h, mmss, note, say, slider, confirmIt, group } from './ui.js';
import { saved } from './room.js';

const TYPES = /^video\/(mp4|quicktime|webm|x-matroska)$|\.(mp4|mov|mkv|webm|m4v)$/i;

/**
 * @param {HTMLElement} root the face
 * @param {{ p: import('./player.js').Player, reopen: (id: string) => Promise<void>, newVideo: () => Promise<boolean> }} ctx
 */
export function stepVideo(root, { p, reopen, newVideo }) {
  const box = $('#step-1', root);
  const fileIn = /** @type {HTMLInputElement} */ ($('[data-file]', box));
  const ctxIn = /** @type {HTMLInputElement} */ ($('[data-context]', box));
  const listen = /** @type {HTMLInputElement} */ ($('[data-listen]', box));
  /** @type {string} */ let objectUrl = '';

  const interval = slider({ label: 'How often it looks at the picture', min: 3, max: 10, step: 1, value: S.analysis.interval,
    fmt: (v) => `every ${v} s`, ends: ['closer look', 'cheaper on long videos'],
    effect: (v) => `${Math.max(1, Math.round(S.video.duration / v))} snapshots of this video${v <= 4 ? ': fast moments get caught' : v >= 8 ? ': fast moments can fall between snapshots' : ''}.`,
    onInput: (v) => { S.analysis.interval = v; persist(); } });
  $('[data-interval]', box).append(interval.wrap);

  // ---- which video
  /** @param {File} f */
  async function useFile(f) {
    if (!TYPES.test(f.type) && !TYPES.test(f.name)) { note(`${f.name} isn't a video this can read. Use MP4, MOV, MKV or WebM.`, { kind: 'bad' }); return; }
    if (S.busy) { note('Wait for the upload to finish, or cancel it, before changing the video.', { kind: 'warn' }); return; }
    if (S.job && !S.job.__reopened && !(await newVideo())) return;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(f);
    // nothing about it is known until the browser has read it: no length, no cost, no Write the chat
    Object.assign(S.video, { sample: false, file: f, name: f.name, duration: 0, width: 0, height: 0, state: f.size ? 'reading' : 'bad' });
    radio('file');
    $('[data-file-name]', box).textContent = f.name;
    p.video.removeAttribute('poster'); // our clip's picture never stands in for yours
    if (!f.size) { p.video.removeAttribute('src'); p.video.load(); cantPlay(); emit('video'); return; }
    $('[data-file-line]', root).textContent = `${f.name}: reading it...`;
    p.load(objectUrl);
    if (S.job?.__reopened) { delete S.job.__reopened; note(`${f.name} is in. The chat you made for it is on.`); }
    emit('video');
  }
  /** This browser can't read the picked file (not a video, empty, or a codec it doesn't have). */
  function cantPlay() {
    S.video.state = 'bad';
    $('[data-file-line]', root).textContent = `${S.video.name}: this browser can't play it`;
    note(`This browser can't play ${S.video.name}. Save it as an MP4 (H.264) and pick it again, or try Chrome or Edge.`, { kind: 'bad' });
  }
  function useSample() {
    if (S.video.sample) return;
    Object.assign(S.video, { sample: true, file: null, name: CLIP_NAME, duration: 45, width: 1280, height: 720, state: 'ready' });
    p.video.poster = CLIP_POSTER;
    p.load(CLIP_URL);
    $('[data-file-name]', box).textContent = 'or drop it anywhere on this face';
    emit('video');
  }
  /** @param {string} v */
  const radio = (v) => $$(`input[name="${group('mk-src')}"]`, box).forEach((r) => { r.checked = r.value === v; });
  $$(`input[name="${group('mk-src')}"]`, box).forEach((r) => r.addEventListener('change', async () => {
    if (r.value === 'sample') {
      if (S.job && !(await newVideo())) { radio('file'); return; }
      useSample();
    } else if (!S.video.file) fileIn.click();
  }));
  fileIn.addEventListener('change', () => { const f = fileIn.files?.[0]; if (f) useFile(f); fileIn.value = ''; });
  root.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); root.dataset.drop = ''; } });
  root.addEventListener('dragleave', (e) => { if (e.target === root || !root.contains(/** @type {Node} */ (e.relatedTarget))) delete root.dataset.drop; });
  root.addEventListener('drop', (e) => { e.preventDefault(); delete root.dataset.drop; const f = e.dataTransfer?.files?.[0]; if (f) useFile(f); });
  $('[data-change]', root).addEventListener('click', () => fileIn.click());
  p.video.addEventListener('error', () => { if (!S.video.sample && S.video.state !== 'bad' && p.video.currentSrc === objectUrl) { cantPlay(); emit('video', 'meta'); } });

  let hunting = false; // a recording with no length in its header (some WebMs): seeking to its end makes the browser find it
  const meta = () => {
    const d = p.video.duration;
    if (!S.video.sample && S.video.state === 'reading' && d === Infinity && !hunting) { hunting = true; p.video.currentTime = 1e7; return; }
    if (hunting) { if (!Number.isFinite(d)) return; hunting = false; p.video.currentTime = 0; }
    // a file with no picture (audio only) or no length the browser can tell can't be watched or timed
    if (!S.video.sample && !(Number.isFinite(d) && d > 0 && p.video.videoWidth)) { cantPlay(); emit('video', 'meta'); return; }
    Object.assign(S.video, { duration: d || S.video.duration, width: p.video.videoWidth || 1280, height: p.video.videoHeight || 720, state: 'ready' });
    $('[data-file-line]', root).textContent = `${S.video.name}, ${mmss(S.video.duration)}${S.video.sample ? '' : ', playing from your computer'}`;
    interval.set(S.analysis.interval);
    emit('video', 'meta');
  };
  p.video.addEventListener('loadedmetadata', () => { hunting = false; meta(); });
  p.video.addEventListener('durationchange', () => { if (hunting) meta(); });

  // ---- what is it?
  /** @param {string} id @param {{ quiet?: boolean }} [o] */
  function preset(id, { quiet = false } = {}) {
    const pr = CONTENT_PRESETS.find((x) => x.id === id);
    if (!pr || locked()) return;
    const before = { analysis: { ...S.analysis }, style: { ...S.style }, overlay: { ...S.overlay } };
    S.analysis = { ...S.analysis, context: pr.context, preset: pr.id };
    const allowed = S.styles.presets.find((x) => x.name === pr.style)?.allowed !== false;
    if (allowed) S.style = { name: pr.style, custom_id: null };
    S.overlay = { ...S.overlay, ...pr.overlay, layout: pr.portrait ? 'portrait' : 'auto' };
    persist(); paint();
    emit('style'); emit('overlay');
    if (!quiet) note(`${pr.name}: told it what it's watching, moved the chat clear of the HUD${allowed ? ` and picked ${pr.style}` : ''}.`, { undo: () => {
      Object.assign(S, { analysis: before.analysis, style: before.style, overlay: before.overlay }); persist(); paint(); emit('style'); emit('overlay');
    } });
  }
  $$('[data-preset]', box).forEach((b) => b.addEventListener('click', () => preset(b.dataset.preset)));
  ctxIn.addEventListener('input', () => { S.analysis = { ...S.analysis, context: ctxIn.value.slice(0, 120), preset: null }; persist(); paintPresets(); });
  listen.addEventListener('change', () => { S.analysis.listen = listen.checked; persist(); });

  const locked = () => !!S.job && S.job.status !== 'failed';
  const paintPresets = () => $$('[data-preset]', box).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.preset === S.analysis.preset)));
  function paint() {
    paintPresets();
    ctxIn.value = S.analysis.context; listen.checked = S.analysis.listen; interval.set(S.analysis.interval);
    const lock = locked();
    $('[data-locked]', box).hidden = !lock;
    for (const el of [ctxIn, listen, interval.input, ...$$('[data-preset]', box)]) el.disabled = lock;
    $('[data-what-note]', box).textContent = lock ? 'Fixed for this video: it has already been watched.'
      : "Each one tells it what it's watching, puts the chat clear of that game's HUD and suggests a crowd.";
  }

  // ---- a video you made before (signed in)
  async function before() {
    const wrap = $('[data-before]', box), sel = /** @type {HTMLSelectElement} */ ($('[data-before-list]', box));
    if (!S.me) { wrap.hidden = true; return; }
    try {
      const { jobs = [] } = await S.api.listJobs(30);
      const ready = jobs.filter((/** @type {any} */ j) => j.status === 'ready' || j.status === 'analyzing' || j.status === 'queued');
      wrap.hidden = !ready.length;
      sel.replaceChildren(h('option', { value: '' }, `Pick one (${ready.length})`),
        ...ready.map((/** @type {any} */ j) => h('option', { value: j.id }, `${j.title || 'untitled'}, ${mmss(j.declared_s || 0)}, ${new Date(j.created_at * 1000).toLocaleDateString()}`)));
    } catch { wrap.hidden = true; }
  }
  $('[data-before-list]', box).addEventListener('change', async (/** @type {Event} */ e) => {
    const id = /** @type {HTMLSelectElement} */ (e.target).value;
    if (!id) return;
    if (S.dirty && !(await confirmIt('Open another video?', 'Your chat edits here aren\'t saved yet.', 'Open it anyway'))) return;
    await reopen(id);
    $('[data-before-note]', box).textContent = 'Now pick the file it was made from: it stays on your computer, so we need it again to show and save the video.';
  });

  // ---- the one first-run line: the walk, or Easy setup (with how far you got), until you hide it
  async function firstLine() {
    const line = $('[data-first-line]', box);
    if (saved.get('first_hidden')) { line.hidden = true; return; }
    line.hidden = false;
    if (!S.me) return;
    try {
      const st = await S.api.setup();
      const total = (st.steps?.length || 7) - 1, done = (st.state?.done || []).filter((/** @type {string} */ x) => x !== 'done').length; // "done" is the summary, not a step
      if (st.state?.finished_at || done >= total) { line.hidden = !!saved.get('toured'); return; }
      if (done) $('[data-first-text]', line).textContent = `Easy setup: ${done} of ${total} done.`;
    } catch { /* the line still offers both */ }
  }
  $('[data-first-hide]', box).addEventListener('click', () => { saved.set('first_hidden', true); $('[data-first-line]', box).hidden = true; say('Hidden. Show me around stays at the top of the face.'); });
  firstLine();

  if (S.video.file) { objectUrl = URL.createObjectURL(S.video.file); p.load(objectUrl); $('[data-file-name]', box).textContent = S.video.name; radio('file'); } // the face came round again

  on('job', paint);
  on('me', () => { before(); firstLine(); });
  on('video', () => {
    radio(S.video.sample ? 'sample' : 'file'); paint();
    if (!S.video.sample && !S.video.file) { // a video made before, reopened: its file has to be picked again
      $('[data-file-line]', root).textContent = `${S.video.name}, ${mmss(S.video.duration)}: pick its file (step 1) to see it under the chat`;
      $('[data-file-name]', box).textContent = 'pick the file it was made from';
    }
  });
  paint();
  return { preset, useFile, useSample, paint, stop: () => { if (objectUrl) URL.revokeObjectURL(objectUrl); } };
}
