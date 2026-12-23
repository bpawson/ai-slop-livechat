// @ts-check
// Step 4's changes to a chat, as plain functions on the chat object: no DOM, so they're unit-tested. Each one
// changes the chat in place and keeps the lines in time order; history.js takes the snapshot before it runs.

/** @typedef {{ t: number, user: string, text: string, kind?: string, source?: string }} Msg */
/** @typedef {{ t_start: number, t_end: number, user: string, text: string }} Pin */

const r3 = (/** @type {number} */ t) => Math.round(t * 1000) / 1000;
/** @param {any} chat */
const sortLines = (chat) => chat.messages.sort((/** @type {Msg} */ a, /** @type {Msg} */ b) => a.t - b.t);

/** Moves a line by dt seconds (never before 0, never past the end). @param {any} chat @param {Msg} m @param {number} dt @param {number} [end] */
export function nudge(chat, m, dt, end = Infinity) {
  m.t = r3(Math.min(end, Math.max(0, m.t + dt)));
  sortLines(chat);
}

/** Takes a line out (and its pin). @param {any} chat @param {Msg} m */
export function remove(chat, m) {
  const k = chat.messages.indexOf(m);
  if (k >= 0) chat.messages.splice(k, 1);
  unpin(chat, m);
}

/** New text and, optionally, a different chatter. @param {any} chat @param {Msg} m @param {{ text: string, user?: string }} o */
export function rewrite(chat, m, { text, user }) {
  const p = pinOf(chat, m);
  const t = text.trim().slice(0, 200);
  if (t) m.text = t;
  if (user && user !== m.user) {
    m.user = user;
    const who = (chat.crowd || []).find((/** @type {any} */ u) => u.name === user);
    if (who?.role === 'creator') m.kind = 'creator'; else if (m.kind === 'creator') m.kind = 'ai';
  }
  if (p) Object.assign(p, { user: m.user, text: m.text });
}

/**
 * A line of your own at time t: as yourself (a 🎥, the name you give) or as one of the chatters.
 * @param {any} chat @param {{ t: number, text: string, as: string, name?: string }} o @returns {Msg}
 */
export function addLine(chat, { t, text, as, name }) {
  /** @type {Msg} */ let m;
  if (as === '@you') {
    const user = (name || '').trim().slice(0, 16) || 'you';
    chat.crowd ||= [];
    if (!chat.crowd.some((/** @type {any} */ u) => u.name === user)) chat.crowd.push({ name: user, role: 'creator', avatar: '#f5c400' });
    m = { t: r3(t), user, text: text.trim().slice(0, 180), kind: 'creator' };
  } else {
    m = { t: r3(t), user: as, text: text.trim().slice(0, 180), kind: 'ai' };
  }
  chat.messages.push(m);
  sortLines(chat);
  return m;
}

/** The pin showing this line, if there is one. @param {any} chat @param {Msg} m @returns {Pin | undefined} */
export const pinOf = (chat, m) => (chat.pinned || []).find((/** @type {Pin} */ p) => p.user === m.user && p.text === m.text);

/** Pins a line from its own time for `hold` seconds (8 by default), or to the end. @param {any} chat @param {Msg} m @param {number} end @param {number} [hold] */
export function pin(chat, m, end, hold = 8) {
  if (pinOf(chat, m)) return;
  chat.pinned ||= [];
  chat.pinned.push({ t_start: m.t, t_end: r3(Math.min(end, m.t + hold)), user: m.user, text: m.text });
  chat.pinned.sort((/** @type {Pin} */ a, /** @type {Pin} */ b) => a.t_start - b.t_start);
}
/** @param {any} chat @param {Msg | Pin} m */
export function unpin(chat, m) {
  chat.pinned = (chat.pinned || []).filter((/** @type {Pin} */ p) => !(p.user === m.user && p.text === m.text));
}
/** Pin on, pin off. @param {any} chat @param {Msg} m @param {number} end */
export const togglePin = (chat, m, end) => (pinOf(chat, m) ? unpin(chat, m) : pin(chat, m, end));

/** When a pin stops: a number of seconds after it starts, or the end of the video. @param {Pin} p @param {number | 'end'} hold @param {number} end */
export function setPinEnd(p, hold, end) {
  p.t_end = r3(hold === 'end' ? end : Math.min(end, p.t_start + hold));
}
/** How long a pin holds, as the select shows it. @param {Pin} p @param {number} end */
export const pinHold = (p, end) => (Math.abs(p.t_end - end) < 0.05 ? 'end' : Math.round(p.t_end - p.t_start));

/** Lines matching a search: in the text or the chatter's name, any case. @param {Msg[]} msgs @param {string} q */
export function find(msgs, q) {
  const s = q.trim().toLowerCase();
  return s ? msgs.filter((m) => m.text.toLowerCase().includes(s) || m.user.toLowerCase().includes(s)) : msgs;
}

/** The line nearest the playhead (the last one at or before it). @param {Msg[]} msgs @param {number} t */
export function lineAt(msgs, t) {
  let k = -1;
  for (let i = 0; i < msgs.length && msgs[i].t <= t + 0.05; i++) k = i;
  return Math.max(0, k);
}

/** Who you can type a line as: you, then the room's chatters, regulars first. @param {any} chat */
export function voices(chat) {
  const roles = (chat?.crowd || []).filter((/** @type {any} */ u) => u.role !== 'creator' && u.role !== 'real');
  return roles.sort((/** @type {any} */ a, /** @type {any} */ b) => +!!a.drive_by - +!!b.drive_by).map((/** @type {any} */ u) => u.name).slice(0, 40);
}

/** "Redo this part": the stretch has to be 2 s to 2 min, inside the video. @param {number} t0 @param {number} t1 @param {number} dur */
export function partProblem(t0, t1, dur) {
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return 'Fill in both times, in seconds.';
  if (t0 < 0 || t1 > dur + 0.05) return `Keep it inside the video (0 to ${Math.floor(dur)} s).`;
  if (t1 - t0 < 2) return 'Make it at least 2 seconds.';
  if (t1 - t0 > 120) return 'Two minutes at most.';
  return '';
}
