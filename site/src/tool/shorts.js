// @ts-check
// Step 5, Shorts: the moments chat goes off, found from the chat itself (speed, spam waves, real viewers, your own
// lines), each as an upright card: its picture, start and end (with "use the playhead"), where the crop sits, a
// caption, Play, Save and Remove (with Undo). Size, fit, chat position and "on green" apply to all of them.

import { S, on, limits, drawnOverlay, baseName } from './store.js';
import { suggestMoments, hookFor, MIN_LEN, MAX_LEN, DEFAULT_LEN } from './moments.js';
import { paintVertical, drawHook, shortOverlay } from './export/vertical.js';
import { parseGate, shortSize, fileName } from './export/sizes.js';
import { ChatOverlay } from '../components/chat/overlay.js';
import { GREEN, greenOverlay } from '../components/chat/green.js';
import { encoder } from './out.js';
import { LOCKED } from './words.js';
import { $, h, mmss, bytes, roughly, note, say, download, errText, group } from './ui.js';

const CW = 135, CH = 240;
const r1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;

/** @param {HTMLElement} root @param {{ p: import('./player.js').Player }} o */
export function shorts(root, { p }) {
  const box = $('[data-for="short"]', root);
  const size = /** @type {HTMLSelectElement} */ ($('[data-sh-size]', box)), place = /** @type {HTMLSelectElement} */ ($('[data-sh-place]', box));
  const green = /** @type {HTMLInputElement} */ ($('[data-sh-green]', box)), cards = $('[data-sh-cards]', box);
  /** @type {any[]} */ let items = [];
  /** @type {any} */ let chatRef = null, playing = null, ov = null, ovKey = '';
  let raf = 0, busy = false;
  const fit = () => /** @type {HTMLInputElement} */ ($(`input[name="${group('mk-fit')}"]:checked`, box)).value;
  const dur = () => p.duration() || S.video.duration;

  function gates() {
    const g = parseGate(limits().export), big = g.short >= 1080, prev = size.value;
    size.replaceChildren(h('option', { value: '1080', disabled: !big }, big ? '1080 x 1920' : `1080 x 1920 (${LOCKED})`), h('option', { value: '720' }, '720 x 1280'));
    size.value = prev && !(prev === '1080' && !big) ? prev : big ? '1080' : '720';
    const ok = !!limits().green_screen;
    green.disabled = !ok; if (!ok) green.checked = false;
    $('.mk-lockt', green.parentElement).hidden = ok;
  }

  function find(force = false) {
    if (!S.chat) { items = []; render(); return; }
    if (!force && S.chat === chatRef && items.length) return;
    chatRef = S.chat;
    items = suggestMoments(S.chat, dur()).map((m) => ({ ...m, cropX: 0.5 }));
    $('[data-sh-note]', box).textContent = items.length ? `${items.length} moment${items.length === 1 ? '' : 's'}, loudest first.`
      : dur() < MIN_LEN ? 'This video is shorter than 15 seconds: save it whole instead.' : 'Nothing stands out. Clip one from the playhead.';
    render();
  }

  /** The chat drawn upright at the card's size, made again only when the look changes. @param {number} W @param {number} H */
  function overlayFor(W, H) {
    const base = drawnOverlay(), key = `${W}x${H}|${place.value}|${green.checked}|${JSON.stringify(base)}`;
    if (!ov || ovKey !== key || ov.chat !== S.chat) {
      ov?.destroy();
      const o = shortOverlay(base, place.value);
      ov = new ChatOverlay(S.chat, green.checked ? greenOverlay(o) : o); ov.resize(W, H); ovKey = key;
      ov.ready().then(() => paintAll());
    }
    return ov;
  }
  /** @param {any} it @param {HTMLCanvasElement} cv @param {number} t */
  function paint(it, cv, t) {
    const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d')), W = cv.width, H = cv.height, o = overlayFor(W, H), v = p.video;
    if (green.checked) { g.fillStyle = GREEN; g.fillRect(0, 0, W, H); o.draw(g, t); drawHook(g, W, H, it.hook); return; }
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (v.readyState >= 2) paintVertical(g, W, H, v.videoWidth, v.videoHeight, (...a) => g.drawImage(v, ...a), { fit: fit(), cropX: it.cropX, hook: it.hook }, o, t);
    else { o.draw(g, t); drawHook(g, W, H, it.hook); }
  }
  const paintAll = () => items.forEach((it) => it.cv && paint(it, it.cv, playing === it ? p.now() : Math.min(it.end - 0.1, Math.max(it.start, it.peak))));

  function render() {
    stopPlay();
    cards.replaceChildren(...items.map((it, k) => h('div', { role: 'listitem' }, card(it, k))));
    $('[data-sh-add]', box).hidden = !S.chat;
    paintAll();
  }
  /** @param {any} it @param {number} k */
  function card(it, k) {
    it.cv = h('canvas', { width: CW, height: CH, role: 'img', 'aria-label': `Upright picture of ${mmss(it.start)} to ${mmss(it.end)}` });
    const len = h('span.small');
    const sync = () => {
      const L = it.end - it.start;
      len.textContent = `${Math.round(L)} s${L < MIN_LEN ? ', shorter than 15 s' : L > MAX_LEN ? ', longer than a Short can be' : ''}`;
      title.textContent = `${mmss(it.start)} to ${mmss(it.end)}`;
    };
    const title = h('b');
    /** @param {'start' | 'end'} key */
    const numField = (key) => {
      const inp = h('input', { type: 'number', min: 0, step: 0.5, value: it[key], 'aria-label': `${key === 'start' ? 'Starts at' : 'Ends at'} (seconds), clip ${k + 1}`,
        onchange: () => { it[key] = r1(Math.max(0, Math.min(dur(), +inp.value || 0))); if (it.end <= it.start + 1) it.end = Math.min(dur(), it.start + MIN_LEN); inp.value = it[key]; sync(); paint(it, it.cv, it.start); } });
      return h('span.mk-num', null, inp, h('button.mk-btn.sm', { type: 'button', 'aria-label': `${key === 'start' ? 'Start' : 'End'} clip ${k + 1} at the playhead`,
        onclick: () => { inp.value = p.now().toFixed(1); inp.dispatchEvent(new Event('change')); say(`${key === 'start' ? 'Starts' : 'Ends'} at ${mmss(+inp.value)}.`); } }, 'Playhead'));
    };
    const crop = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: it.cropX, 'aria-label': `Crop position, clip ${k + 1}`,
      oninput: () => { it.cropX = +crop.value; paint(it, it.cv, playing === it ? p.now() : it.start); } });
    const hook = h('input', { type: 'text', maxlength: 90, value: it.hook, 'aria-label': `Caption, clip ${k + 1}`, placeholder: 'Caption on top (optional)',
      oninput: () => { it.hook = hook.value; paint(it, it.cv, playing === it ? p.now() : it.start); } });
    const play = h('button.mk-btn.sm', { type: 'button', onclick: () => (playing === it ? stopPlay() : startPlay(it, play)) }, 'Play');
    const prog = h('div.mk-prog', { hidden: true }, h('progress', { max: 100, value: 0, 'aria-label': `How far clip ${k + 1} is` }), h('span.small'));
    const out = h('div.mk-result', { role: 'status', hidden: true });
    const saveB = h('button.go.yellow', { type: 'button', onclick: () => save(it, prog, out, saveB) }, green.checked ? 'Save it on green' : 'Save the Short');
    sync();
    return h('article.mk-card', { 'aria-label': `Clip ${k + 1}` }, it.cv, h('div.mk-card-b', null,
      h('p.mk-row', null, title, len, it.heat != null ? h('span.small', null, `chat heat ${it.heat}`) : null),
      it.reasons?.length ? h('p.small', null, it.reasons.join(', ')) : null,
      h('p.mk-row', null, h('span.small', null, 'From'), numField('start'), h('span.small', null, 'to'), numField('end')),
      fit() === 'crop' && !green.checked ? h('label.mk-field', null, 'Crop', crop) : null,
      h('label.mk-field', null, 'Caption', hook),
      h('p.mk-row', null, play, saveB, h('button.mk-btn.sm', { type: 'button', 'aria-label': `Remove clip ${k + 1}`, onclick: () => remove(it) }, 'Remove')),
      prog, out));
  }
  /** @param {any} it @param {HTMLElement} btn */
  function startPlay(it, btn) {
    stopPlay(); playing = it; btn.textContent = 'Pause';
    p.seek(it.start); p.play();
    const loop = () => { if (playing !== it) return; if (p.now() >= it.end || p.video.ended) { stopPlay(); return; } paint(it, it.cv, p.now()); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
  }
  function stopPlay() { if (!playing) return; cancelAnimationFrame(raf); playing = null; p.pause(); $$btn('Pause').forEach((b) => { b.textContent = 'Play'; }); paintAll(); }
  const $$btn = (/** @type {string} */ t) => [...cards.querySelectorAll('button')].filter((b) => b.textContent === t);
  /** @param {any} it */
  function remove(it) {
    const k = items.indexOf(it); if (k < 0) return;
    items.splice(k, 1); render();
    note(`Removed the ${mmss(it.start)} clip.`, { undo: () => { items.splice(Math.min(k, items.length), 0, it); render(); } });
  }
  $('[data-sh-add]', box).addEventListener('click', () => {
    const t = p.now(), start = Math.max(0, Math.min(t, dur() - MIN_LEN)), end = Math.min(dur(), start + DEFAULT_LEN);
    items.push({ start: r1(start), end: r1(end), peak: Math.floor(t), heat: null, reasons: ['your pick'], hook: hookFor(S.chat.messages.filter((/** @type {any} */ m) => m.t >= start && m.t < end), t), cropX: 0.5 });
    render(); say(`Added a clip from ${mmss(start)}.`);
  });
  $('[data-sh-again]', box).addEventListener('click', () => { find(true); say($('[data-sh-note]', box).textContent); });
  for (const el of [size, place, green, ...box.querySelectorAll(`input[name="${group('mk-fit')}"]`)]) el.addEventListener('change', render);

  /** @param {any} it @param {HTMLElement} prog @param {HTMLElement} out @param {HTMLButtonElement} btn */
  async function save(it, prog, out, btn) {
    if (busy || S.saving) { note('Another video is saving. Wait for it, or stop it.', { kind: 'warn' }); return; }
    const E = await encoder(), sup = await E.support();
    if (!sup.ok) { note(sup.why || "This browser can't save videos.", { kind: 'bad' }); return; }
    const range = { start: Math.max(0, it.start), end: Math.min(dur(), it.end) };
    const g = parseGate(limits().export), dims = shortSize(+size.value >= 1080 && g.short >= 1080 ? 1080 : 720), overlay = shortOverlay(drawnOverlay(), place.value);
    const name = fileName(baseName(), S.chat.style, green.checked ? 'short-green' : 'short', range.start);
    stopPlay(); busy = true; btn.disabled = true; prog.hidden = false; out.hidden = true;
    const t0 = performance.now(), bar = /** @type {HTMLProgressElement} */ ($('progress', prog)), st = $('span', prog);
    const onProgress = (/** @type {number} */ x) => { bar.value = Math.round(x * 100); const el = (performance.now() - t0) / 1000; st.textContent = `${Math.round(x * 100)}%${x > 0.03 ? `, about ${roughly(el / x - el)} left` : ''}`; };
    const file = S.video.file || (await fetch('/media/clip.mp4').then((r) => r.blob()));
    const run = green.checked ? E.onGreen({ chat: S.chat, overlay, solid: true, ...dims, range, hook: it.hook, onProgress })
      : E.short({ file, chat: S.chat, overlay, size: dims, maxFps: Math.min(60, g.fps), range, fit: fit(), cropX: it.cropX, hook: it.hook, onProgress });
    S.saving = run;
    const cancel = h('button.mk-btn.sm', { type: 'button', onclick: () => run.cancel() }, 'Cancel');
    prog.append(cancel); cancel.focus();
    try {
      const r = await run.promise;
      if (r.blob) download(r.blob, name);
      out.hidden = false;
      out.replaceChildren(h('p.small', null, h('b', null, 'Saved. '), `${r.width} x ${r.height}${r.blob ? `, ${bytes(r.blob.size)}` : ''}.`), ...(r.blob ? [h('a.mk-btn.sm', { href: URL.createObjectURL(r.blob), download: name }, 'Download again')] : []));
    } catch (e) {
      if (E.wasCancelled(e)) note('Stopped. Nothing was saved.', { kind: 'warn' });
      else { out.hidden = false; out.replaceChildren(h('p.small', null, errText(e)), h('button.mk-btn.sm', { type: 'button', onclick: () => save(it, prog, out, btn) }, 'Try again')); }
    } finally { busy = false; S.saving = null; btn.disabled = false; prog.hidden = true; cancel.remove(); }
  }

  on('chat', () => find(false)); on('me', () => { gates(); render(); }); on('overlay', paintAll);
  on('step', (n) => { if (n === 5) { gates(); find(false); } else stopPlay(); });
  gates();
  if (S.step === 5) find(false); // loaded as step 5 came up (make.js): that step event has been and gone
  return { stop: () => { stopPlay(); ov?.destroy(); } };
}
