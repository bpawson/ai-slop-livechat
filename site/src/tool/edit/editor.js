// @ts-check
// Step 4, fix anything: the chat on screen, changed in place with undo and redo, saved to the server as a new
// version (free; Ctrl+S, or Autosave a few seconds after you stop), with Retry when a save fails. Find a line or a
// chatter, Follow the video, add your own line at the playhead (as yourself, a 🎥, or as one of the chatters), the
// pinned lines and when each stops, and "Have a part rewritten". The keys (keys.js) call the same actions.

import { S, emit, on, hasChat } from '../store.js';
import { $, h, mmss, note, say, errText } from '../ui.js';
import { saved } from '../room.js';
import { history } from './history.js';
import { lineList } from './lines.js';
import * as op from './ops.js';

const AUTOSAVE_MS = 4000;

/** @param {HTMLElement} root @param {{ p: import('../player.js').Player, setChat: (c: any) => void, loadGen: (n: number) => Promise<void>, go: (n: number) => void }} ctx */
export function editor(root, { p, setChat, loadGen, go }) {
  const box = $('#step-4', root);
  const find = /** @type {HTMLInputElement} */ ($('[data-find]', box)), follow = /** @type {HTMLInputElement} */ ($('[data-follow]', box));
  const auto = /** @type {HTMLInputElement} */ ($('[data-autosave]', box)), state = $('[data-save-state]', box);
  const undoB = $('[data-undo]', box), redoB = $('[data-redo]', box), saveB = $('[data-save]', box);
  let hist = history({ messages: [], pinned: [], crowd: [] });
  let timer = 0, saving = false, lastAt = -99;
  /** @type {any} */ let lastError = null;

  const end = () => S.video.duration || S.chat?.duration || 0;
  const list = lineList($('[data-lines]', box), {
    chat: () => S.chat, now: () => p.now(), seek: (t) => p.seek(t),
    act: (what, m) => ({ edit: () => list.edit(m), earlier: () => change(() => op.nudge(S.chat, m, -0.5, end())), later: () => change(() => op.nudge(S.chat, m, 0.5, end())),
      pin: () => change(() => op.togglePin(S.chat, m, end())), delete: () => del(m) })[what](),
    save: (m, text, user) => change(() => op.rewrite(S.chat, m, { text, user })),
  });

  /** Runs a change with undo, redraws, schedules autosave. @param {() => void} fn @param {string} [said] */
  function change(fn, said) {
    hist.before(); fn(); after();
    if (said) say(said);
  }
  function after() {
    setChat(S.chat);
    S.dirty = hist.dirty; emit('edits');
    paint(true);
    clearTimeout(timer);
    if (auto.checked && S.dirty && canSave()) timer = window.setTimeout(() => save(true), AUTOSAVE_MS);
  }
  /** @param {any} m */
  function del(m) {
    change(() => op.remove(S.chat, m));
    note(`Deleted ${m.user}'s line.`, { undo });
  }
  function undo() { if (hist.undo()) { after(); say('Undone.'); } }
  function redo() { if (hist.redo()) { after(); say('Redone.'); } }

  const canSave = () => !!S.job && !S.sampleChat && S.gen !== null;
  /** @param {boolean} [isAuto] */
  async function save(isAuto = false) {
    if (!S.dirty || saving) return;
    if (!canSave()) { state.textContent = "These edits stay in this tab: write the chat for your video (step 3) to save versions."; return; }
    saving = true; state.textContent = 'Saving...';
    const sent = hist.snapshot(); // what this save holds: an edit made while it's on its way isn't in it
    try {
      const r = await S.api.saveChat(S.job.id, S.gen, JSON.parse(sent), isAuto);
      S.gen = r.generation;
      if (r.job) S.job = r.job; else S.job = await S.api.getJob(S.job.id);
      hist.markSaved(sent); S.dirty = hist.dirty; lastError = null;
      emit('job'); emit('edits');
      state.textContent = `Saved as version ${S.gen}.`; // with a newer edit waiting, paint() says Changed instead
      if (!isAuto) say(`Saved as version ${S.gen}. Saving is free.`);
      if (S.dirty && auto.checked) { clearTimeout(timer); timer = window.setTimeout(() => save(true), AUTOSAVE_MS); }
    } catch (e) {
      lastError = e;
      state.replaceChildren(`Not saved: ${errText(e)} `, h('button.mk-btn.sm', { type: 'button', onclick: () => save(isAuto) }, 'Retry'));
    } finally { saving = false; paint(true); }
  }

  // ---- what's shown
  function visible() {
    const msgs = S.chat?.messages || [];
    if (find.value.trim()) return op.find(msgs, find.value).slice(0, 300);
    const t = p.now(), k = op.lineAt(msgs, t);
    return msgs.slice(Math.max(0, k - 12), k + 28);
  }
  /** @param {boolean} [force] */
  function paint(force = false) {
    const on = hasChat() || !!S.chat;
    $('[data-fix-empty]', box).hidden = on; $('[data-fix]', box).hidden = !on;
    $('[data-fix-empty-text]', box).textContent = S.busy ? 'It is writing the chat now (step 3).' : 'Nothing to fix yet: write the chat in step 3 first.';
    if (!on || S.step !== 4) return;
    const t = p.now();
    if (!force && (!follow.checked || list.editing || Math.abs(t - lastAt) < 0.8 || find.value.trim())) return;
    lastAt = t;
    const shown = visible();
    list.render(shown);
    if (follow.checked && !find.value.trim()) list.select(shown[op.lineAt(shown, t)] || null);
    const n = S.chat.messages.length, q = find.value.trim();
    $('[data-found]', box).textContent = q ? `${shown.length} found` : '';
    $('[data-lines-none]', box).hidden = !!shown.length;
    $('[data-lines-none]', box).textContent = q ? `Nothing matches "${q}".` : 'No lines here yet: play the video a bit.';
    $('[data-fix-count]', box).textContent = `${n} lines${S.sampleChat ? ' in the sample chat' : ''}${S.dirty ? ', changed' : ''}`;
    undoB.disabled = !hist.canUndo; redoB.disabled = !hist.canRedo; saveB.disabled = !S.dirty || saving;
    if (!lastError && !saving) state.textContent = !canSave() ? 'Edits to the sample stay in this tab.'
      : S.dirty ? (auto.checked ? 'Changed: it saves by itself in a moment.' : 'Changed, not saved yet.') : S.gen ? `Version ${S.gen}, everything saved.` : '';
    $('[data-add-at]', box).textContent = `at ${mmss(t)}`;
    paintWho();
  }
  find.addEventListener('input', () => paint(true));
  follow.addEventListener('change', () => paint(true));
  auto.checked = !!saved.get('autosave');
  auto.addEventListener('change', () => { saved.set('autosave', auto.checked); if (auto.checked) after(); });
  undoB.addEventListener('click', undo); redoB.addEventListener('click', redo); saveB.addEventListener('click', () => save(false));

  // ---- your own line
  const addForm = /** @type {HTMLFormElement} */ ($('[data-add]', box));
  const who = /** @type {HTMLSelectElement} */ ($('[data-who]', box)), myName = /** @type {HTMLInputElement} */ ($('[data-myname]', box)), line = /** @type {HTMLInputElement} */ ($('[data-line]', box));
  myName.value = saved.get('myname') || '';
  function paintWho() {
    const keep = who.value;
    const names = op.voices(S.chat);
    if (who.options.length === names.length + 1 && who.options[1]?.value === names[0]) return;
    who.replaceChildren(h('option', { value: '@you' }, 'As you (🎥)'), ...names.map((/** @type {string} */ u) => h('option', { value: u }, `As ${u}`)));
    who.value = keep && [...who.options].some((o) => o.value === keep) ? keep : '@you';
    myName.hidden = who.value !== '@you';
  }
  who.addEventListener('change', () => { myName.hidden = who.value !== '@you'; });
  myName.addEventListener('change', () => saved.set('myname', myName.value.trim()));
  addForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = line.value.trim();
    if (!text) { line.focus(); return; }
    /** @type {any} */ let m = null;
    change(() => { m = op.addLine(S.chat, { t: p.now(), text, as: who.value, name: myName.value }); }, `Added at ${mmss(p.now())}.`);
    line.value = '';
    list.select(m);
  });

  on('chat', () => paint(true));
  on('step', (n) => { if (n === 4) paint(true); });
  on('busy', () => paint(true));
  const off = p.on(() => paint());

  return {
    /** A new chat on screen (a new version, another crowd): fresh history. @param {any} chat */
    reset(chat) { hist.reset(chat); S.dirty = false; lastError = null; clearTimeout(timer); emit('edits'); },
    change, undo, redo, save,
    pin() { const m = list.selected; if (m) change(() => op.togglePin(S.chat, m, end()), op.pinOf(S.chat, m) ? 'Unpinned.' : 'Pinned.'); },
    del() { const m = list.selected; if (m) del(m); },
    /** @param {number} dt */ nudge(dt) { const m = list.selected; if (m) change(() => op.nudge(S.chat, m, dt, end()), `Moved to ${mmss(m.t)}.`); },
    newLine() { go(4); setTimeout(() => line.focus(), 0); },
    editSel() { if (list.selected) list.edit(list.selected); },
    get inList() { return $('[data-lines]', box).contains(document.activeElement); },
    loadGen,
    stop: () => { clearTimeout(timer); off(); },
  };
}
/** @typedef {ReturnType<typeof editor>} Editor */
