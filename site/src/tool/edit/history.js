// @ts-check
// Undo and redo for the chat editor, and whether there's anything unsaved. Snapshots of the editable parts (lines,
// pins, the crowd), capped, so a long session can't eat memory. No DOM: unit-tested.

const CAP = 200;
/** @param {any} chat */
const snap = (chat) => JSON.stringify({ messages: chat.messages, pinned: chat.pinned || [], crowd: chat.crowd || [] });

/** @param {any} chat the chat being edited (changed in place by ops.js) */
export function history(chat) {
  /** @type {string[]} */ let back = [];
  /** @type {string[]} */ let fwd = [];
  let saved = snap(chat);
  const put = (/** @type {string} */ s) => { const d = JSON.parse(s); chat.messages = d.messages; chat.pinned = d.pinned; chat.crowd = d.crowd; };
  return {
    /** Call before a change: remembers the chat as it is now. */
    before() { back.push(snap(chat)); if (back.length > CAP) back.shift(); fwd = []; },
    undo() { const s = back.pop(); if (s === undefined) return false; fwd.push(snap(chat)); put(s); return true; },
    redo() { const s = fwd.pop(); if (s === undefined) return false; back.push(snap(chat)); put(s); return true; },
    get canUndo() { return back.length > 0; },
    get canRedo() { return fwd.length > 0; },
    /** Something changed since the last save. */
    get dirty() { return snap(chat) !== saved; },
    /** The chat as it is now, to hand to markSaved once a save of it lands. */
    snapshot: () => snap(chat),
    /** That version of the chat is saved (by default, the chat as it is now). Edits made while the save was on its
     *  way still count as unsaved. @param {string} [s] */
    markSaved(s = snap(chat)) { saved = s; },
    /** A different chat (another version): forget the old history. @param {any} c */
    reset(c) { chat = c; back = []; fwd = []; saved = snap(c); },
  };
}
