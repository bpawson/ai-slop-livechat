// Step 4's changes and their undo: nudging, deleting, rewriting (and pins following), your own lines, pins and
// when they stop, search, and the history that knows whether anything is unsaved.
import { describe, it, expect } from 'vitest';
import * as op from '../../src/tool/edit/ops.js';
import { history } from '../../src/tool/edit/history.js';

const fresh = () => ({
  style: 'dynamic', duration: 45,
  crowd: [{ name: 'ann', role: 'regular' }, { name: 'bob', role: 'viewer', drive_by: true }, { name: 'real1', role: 'real' }, { name: 'cora', role: 'mod' }],
  messages: [{ t: 1, user: 'ann', text: 'first', kind: 'ai' }, { t: 5, user: 'bob', text: 'W', kind: 'filler' }, { t: 9, user: 'real1', text: 'hi from a viewer', kind: 'real' }],
  pinned: [],
});

describe('edit ops', () => {
  it('moves a line, keeps time order, stays inside the video', () => {
    const c = fresh(), m = c.messages[0];
    op.nudge(c, m, 6, 45);
    expect(c.messages.map((x) => x.t)).toEqual([5, 7, 9]);
    op.nudge(c, m, -100, 45); expect(m.t).toBe(0);
    op.nudge(c, m, 100, 45); expect(m.t).toBe(45);
  });
  it('deletes a line and its pin', () => {
    const c = fresh(), m = c.messages[1];
    op.pin(c, m, 45);
    op.remove(c, m);
    expect(c.messages).toHaveLength(2);
    expect(c.pinned).toEqual([]);
  });
  it('rewrites a line; its pin follows; a new chatter takes over', () => {
    const c = fresh(), m = c.messages[0];
    op.pin(c, m, 45);
    op.rewrite(c, m, { text: '  better  ', user: 'cora' });
    expect(m).toMatchObject({ text: 'better', user: 'cora' });
    expect(c.pinned[0]).toMatchObject({ text: 'better', user: 'cora' });
    op.rewrite(c, m, { text: '   ' });
    expect(m.text).toBe('better'); // an empty edit keeps the words
  });
  it('adds your own line as you (a 🎥) or as a chatter', () => {
    const c = fresh();
    const mine = op.addLine(c, { t: 3.33333, text: 'hello chat', as: '@you', name: 'me_irl' });
    expect(mine).toEqual({ t: 3.333, user: 'me_irl', text: 'hello chat', kind: 'creator' });
    expect(c.crowd.find((u) => u.name === 'me_irl')?.role).toBe('creator');
    const theirs = op.addLine(c, { t: 20, text: 'lol', as: 'ann' });
    expect(theirs.kind).toBe('ai');
    expect(c.messages.map((x) => x.t)).toEqual([1, 3.333, 5, 9, 20]);
    expect(op.addLine(c, { t: 0, text: 'x', as: '@you', name: '' }).user).toBe('you');
  });
  it('pins for 8 s by default, sets when a pin stops, and reads it back', () => {
    const c = fresh(), m = c.messages[2];
    op.togglePin(c, m, 45);
    expect(c.pinned[0]).toMatchObject({ t_start: 9, t_end: 17 });
    expect(op.pinHold(c.pinned[0], 45)).toBe(8);
    op.setPinEnd(c.pinned[0], 'end', 45);
    expect(op.pinHold(c.pinned[0], 45)).toBe('end');
    op.setPinEnd(c.pinned[0], 60, 45); expect(c.pinned[0].t_end).toBe(45);
    op.togglePin(c, m, 45);
    expect(c.pinned).toEqual([]);
  });
  it('finds by words or by chatter, any case', () => {
    const c = fresh();
    expect(op.find(c.messages, 'VIEWER')).toHaveLength(1);
    expect(op.find(c.messages, 'bob')).toHaveLength(1);
    expect(op.find(c.messages, '  ')).toHaveLength(3);
  });
  it('knows the line at the playhead', () => {
    const c = fresh();
    expect(op.lineAt(c.messages, 0)).toBe(0);
    expect(op.lineAt(c.messages, 6)).toBe(1);
    expect(op.lineAt(c.messages, 99)).toBe(2);
  });
  it('lists who you can type as: the room, regulars first, never real viewers', () => {
    expect(op.voices(fresh())).toEqual(['ann', 'cora', 'bob']);
  });
  it('checks a part to rewrite: 2 s to 2 min, inside the video', () => {
    expect(op.partProblem(10, 20, 45)).toBe('');
    expect(op.partProblem(10, 11, 45)).toMatch(/2 seconds/);
    expect(op.partProblem(0, 200, 300)).toMatch(/Two minutes/);
    expect(op.partProblem(-1, 10, 45)).toMatch(/inside/);
    expect(op.partProblem(NaN, 10, 45)).toMatch(/both/);
  });
});

describe('edit history', () => {
  it('undoes and redoes whole changes, and tracks unsaved', () => {
    const c = fresh(), h = history(c);
    expect(h.dirty).toBe(false);
    h.before(); op.remove(c, c.messages[0]);
    h.before(); op.addLine(c, { t: 2, text: 'mine', as: '@you', name: 'me' });
    expect(c.messages).toHaveLength(3);
    expect(h.dirty).toBe(true);
    expect(h.undo()).toBe(true);
    expect(c.messages.map((m) => m.text)).toEqual(['W', 'hi from a viewer']);
    expect(c.crowd.some((u) => u.name === 'me')).toBe(false);
    expect(h.undo()).toBe(true);
    expect(h.dirty).toBe(false); // back where it was saved
    expect(h.undo()).toBe(false);
    expect(h.redo()).toBe(true);
    expect(c.messages).toHaveLength(2);
    expect(h.canRedo).toBe(true);
    h.before(); op.nudge(c, c.messages[0], 1); // a new change drops the redo
    expect(h.canRedo).toBe(false);
  });
  it('starts clean after a save and for a new chat', () => {
    const c = fresh(), h = history(c);
    h.before(); op.remove(c, c.messages[0]);
    h.markSaved();
    expect(h.dirty).toBe(false);
    const other = fresh();
    h.reset(other);
    expect(h.canUndo).toBe(false);
    h.before(); op.remove(other, other.messages[0]);
    expect(h.dirty).toBe(true);
  });
  it('keeps an edit made while a save was on its way unsaved', () => {
    const c = fresh(), h = history(c);
    h.before(); op.remove(c, c.messages[0]);
    const sent = h.snapshot();                         // the save goes out with this
    h.before(); op.nudge(c, c.messages[0], 2, 45);    // and this lands before it comes back
    h.markSaved(sent);
    expect(h.dirty).toBe(true);
    expect(JSON.parse(sent).messages).toHaveLength(2);
    h.undo();                                          // back to exactly what was saved
    expect(h.dirty).toBe(false);
  });
});
