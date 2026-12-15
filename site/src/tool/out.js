// @ts-check
// Step 5, get it out: one question, "What do you want?", five answers. Your video with the chat (MP4), just the
// chat on green, Shorts (shorts.js), a watch page (watch.js) and chat.json. Sizes and frames a second up to the
// plan's limit, the whole video or a part, a solid panel for a cleaner key, progress with Cancel, Download again,
// Try again, and long saves going straight to a file on disk where the browser can. Made in this browser.

import { S, on, limits, drawnOverlay, baseName } from './store.js';
import { parseGate, sizeOptions, shortSide, capSize, checkRange, fileName, chatFile, TO_DISK_S } from './export/sizes.js';
import { $, $$, h, bytes, roughly, note, say, download, errText, group } from './ui.js';
import { LOCKED } from './words.js';

/** @typedef {typeof import('./export/encode.js')} Encode */
/** @type {Promise<Encode> | null} */ let enc = null;
export const encoder = () => (enc ||= import('./export/encode.js'));

/** Each answer's "how": its own film and steps on the Plugins face. */
const HOW = { mp4: ['mp4', 'uploading the MP4'], green: ['green', 'keying it in OBS or an editor'], short: ['shorts', 'posting Shorts'], watch: ['watch', 'sharing a watch page'], json: ['json', 'what chat.json holds'] };

/** @param {HTMLElement} root @param {{ p: import('./player.js').Player, newVideo: () => Promise<boolean> }} o */
export function stepOut(root, { p, newVideo }) {
  const box = $('#step-5', root);
  const res = /** @type {HTMLSelectElement} */ ($('[data-res]', box)), fps = /** @type {HTMLSelectElement} */ ($('[data-fps]', box));
  const from = /** @type {HTMLInputElement} */ ($('[data-part-from]', box)), to = /** @type {HTMLInputElement} */ ($('[data-part-to]', box));
  const go = /** @type {HTMLButtonElement} */ ($('[data-save-out]', box)), prog = $('[data-out-prog]', box), result = $('[data-out-result]', box);
  /** @type {{ ok: boolean, why?: string, saveToDisk: boolean } | null} */ let sup = null;
  /** @type {{ cancel: () => Promise<void> } | null} */ let job = null;

  const kind = () => /** @type {'mp4' | 'green' | 'short' | 'watch' | 'json'} */ ($(`input[name="${group('mk-out')}"]:checked`, box)?.value || 'mp4');
  const part = () => /** @type {HTMLInputElement} */ ($(`input[name="${group('mk-range')}"]:checked`, box)).value === 'part';
  const src = () => ({ w: p.video.videoWidth || S.video.width || 1920, h: p.video.videoHeight || S.video.height || 1080 });

  function paint() {
    if (!box.isConnected) return; // this face has been turned away
    const k = kind(), L = limits(), g = parseGate(L.export), greenOk = !!L.green_screen;
    $$('[data-for]', box).forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(k); });
    const green = $('[data-out-opt="green"]', box);
    $('input', green).disabled = !greenOk; $('.mk-lockt', green).hidden = greenOk;
    if (k === 'green' && !greenOk) { /** @type {HTMLInputElement} */ ($('input[value="mp4"]', box)).checked = true; return paint(); }
    const { w, h: hh } = src(), prev = res.value;
    res.replaceChildren(...sizeOptions(w, hh, g).map((o) => h('option', { value: o.value, disabled: o.disabled }, o.label)));
    res.value = [...res.options].some((o) => o.value === prev && !o.disabled) ? prev : [...res.options].find((o) => !o.disabled)?.value || '480';
    const pf = fps.value;
    fps.replaceChildren(h('option', { value: '60', disabled: g.fps < 60 }, g.fps < 60 ? `60 (${LOCKED})` : '60'), h('option', { value: '30' }, '30'));
    fps.value = k === 'green' ? '30' : pf && +pf <= g.fps ? pf : String(Math.min(60, g.fps));
    fps.disabled = k === 'green';
    $('[data-range]', box).hidden = !part();
    const more = g.short < 2160 || !greenOk;
    $('[data-gate-note]', box).replaceChildren(`${S.me ? 'This account' : 'Free'} saves up to ${L.export || '720p30'}${greenOk ? '' : ', without green'}. `,
      ...(more ? ['More comes ', LOCKED, ': ', h('a', { href: '/pricing/' }, 'see Pricing'), '. '] : []), k === 'green' ? 'Green is always 30 frames a second, the steadiest to key.' : '');
    const need = (k === 'mp4' || k === 'short') && !S.video.file && !S.video.sample;
    const s = $('[data-support]', box);
    s.hidden = !((k === 'mp4' || k === 'green' || k === 'short') && sup && !sup.ok) && !need;
    s.textContent = need ? 'Pick the file this chat was made from (step 1): it stays on your computer.' : sup?.why || '';
    go.hidden = k === 'short' || k === 'watch';
    const how = HOW[k];
    $('[data-out-how]', box).replaceChildren('Where it goes from here: ', h('a', { href: `/plugins/#${how[0]}` }, how[1]), ' on Plugins.');
    go.textContent = { mp4: 'Save the MP4', green: 'Save the green MP4', short: '', watch: 'Make the watch page', json: 'Save chat.json' }[k];
    go.disabled = !S.chat || !!job || need || ((k === 'mp4' || k === 'green') && !!sup && !sup.ok) || k === 'watch';
    $('[data-out-note]', box).textContent = !S.chat ? 'Write the chat first (step 3).' : S.sampleChat ? "This is the crowd's sample chat for our clip. Write your own in step 3 for the real thing." : S.dirty ? 'Includes your edits that aren\'t saved yet.' : '';
  }
  $$(`input[name="${group('mk-out')}"], input[name="${group('mk-range')}"]`, box).forEach((r) => r.addEventListener('change', () => { paint(); rangeCheck(false); }));
  $$('[data-now]', box).forEach((b) => b.addEventListener('click', () => {
    const f = b.dataset.now === 'part-from' ? from : to;
    f.value = p.now().toFixed(1); rangeCheck(false);
    say(`${b.dataset.now === 'part-from' ? 'From' : 'To'} ${f.value} seconds.`);
  }));
  [from, to].forEach((f) => f.addEventListener('input', () => rangeCheck(false)));

  /** @param {boolean} loud show the problem even if it hasn't been shown yet */
  function rangeCheck(loud) {
    const r = checkRange({ part: part(), from: from.value, to: to.value, duration: p.duration() || S.video.duration });
    const e = $('[data-range-err]', box), bad = 'error' in r;
    const show = bad && (loud || e.dataset.shown === '1');
    e.hidden = !show; e.textContent = show ? /** @type {any} */ (r).error : ''; e.dataset.shown = show ? '1' : '';
    from.toggleAttribute('aria-invalid', show && /** @type {any} */ (r).field === 'from'); to.toggleAttribute('aria-invalid', show && /** @type {any} */ (r).field === 'to');
    if (bad && loud) (/** @type {any} */ (r).field === 'from' ? from : to).focus();
    return bad ? null : /** @type {any} */ (r).range;
  }

  async function save() {
    const k = kind(), crowd = S.chat?.style || 'chat';
    if (k === 'json') { download(chatFile(S.chat), fileName(baseName(), crowd, 'json')); say('chat.json saved.'); return; }
    if (k !== 'mp4' && k !== 'green') return;
    const range = rangeCheck(true);
    if (!range) return;
    const name = fileName(baseName(), crowd, k), E = await encoder();
    /** @type {any} */ let handle = null;
    if (range.end - range.start > TO_DISK_S && sup?.saveToDisk) { try { handle = await E.pickSaveFile(name); } catch (e) { if (/** @type {any} */ (e).name === 'AbortError') return; } }
    const g = parseGate(limits().export), { w, h: hh } = src(), cap = shortSide(res.value, w, hh, g);
    const overlay = drawnOverlay(), solid = /** @type {HTMLInputElement} */ ($('[data-solid]', box)).checked;
    const t0 = performance.now();
    prog.hidden = false; result.hidden = true;
    const bar = /** @type {HTMLProgressElement} */ ($('[data-out-bar]', box)), st = $('[data-out-status]', box);
    const onProgress = (/** @type {number} */ x) => {
      bar.value = Math.round(x * 100);
      const el = (performance.now() - t0) / 1000, left = x > 0.02 ? el / x - el : null;
      st.textContent = `${Math.round(x * 100)}%${left ? `, about ${roughly(left)} left` : ''}`;
    };
    const file = S.video.file || (S.video.sample ? await fetch('/media/clip.mp4').then((r) => r.blob()) : null);
    const run = k === 'mp4'
      ? E.withChat({ file: /** @type {Blob} */ (file), chat: S.chat, overlay, cap, maxFps: Math.min(g.fps, +fps.value || 30), range: part() ? range : null, handle, onProgress })
      : E.onGreen({ chat: S.chat, overlay, solid, ...capSize(w, hh, cap), range, handle, onProgress });
    job = run; S.saving = run; paint();
    $('[data-out-cancel]', box).focus();
    say('Saving started. Keep this tab open and in front.');
    try {
      const r = await run.promise, secs = ((performance.now() - t0) / 1000).toFixed(1);
      result.hidden = false;
      if (r.blob) {
        download(r.blob, name);
        const url = URL.createObjectURL(r.blob);
        result.replaceChildren(h('p', null, h('b', null, 'Saved. '), `${name}, ${r.width} x ${r.height}, ${bytes(r.blob.size)}, in ${secs} s. It's in your downloads.`),
          h('a.mk-btn', { href: url, download: name }, 'Download again'));
      } else result.replaceChildren(h('p', null, h('b', null, 'Saved. '), `${name}, ${r.width} x ${r.height}, straight to the file you picked.`));
      r.warnings.forEach((w2) => note(w2, { kind: 'warn' }));
      if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') /** @type {any} */ (window).__lastExport = { kind: k, width: r.width, height: r.height, size: r.blob?.size, seconds: +secs };
    } catch (e) {
      const E2 = await encoder();
      if (E2.wasCancelled(e)) note('Stopped. Nothing was saved.', { kind: 'warn' });
      else {
        result.hidden = false;
        result.replaceChildren(h('p', null, h('b', null, "It didn't save. "), `${errText(e)} Try a smaller size or a shorter part.`), h('button.mk-btn', { type: 'button', onclick: save }, 'Try again'));
      }
    } finally {
      job = null; S.saving = null; prog.hidden = true; paint();
      if (!box.contains(document.activeElement) || document.activeElement === document.body) ($('a, button', result) || go).focus();
    }
  }
  go.addEventListener('click', save);
  $('[data-out-cancel]', box).addEventListener('click', () => job?.cancel());
  $('[data-new-video]', box).addEventListener('click', () => newVideo());

  let checked = false;
  on('step', async (n) => { if (n !== 5 || checked) return; checked = true; sup = await (await encoder()).support(); paint(); });
  for (const t of /** @type {const} */ (['chat', 'me', 'video', 'edits', 'job'])) on(t, paint);
  p.video.addEventListener('loadedmetadata', () => { to.value = (p.duration() || 10).toFixed(1); paint(); });
  paint();
  return { paint, kind, stop: () => { job?.cancel(); } };
}
