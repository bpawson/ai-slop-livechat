// The addresses other faces open Make with: #step-1 to #step-5 and ?crowd=<name> (src/tool/route.js).
import { describe, it, expect } from 'vitest';
import { stepFromHash, stepHash, crowdFromQuery, backHere, spotFromHash } from '../../src/tool/route.js';
import { DEMO_STYLES } from '../../src/lib/demo/fixtures.js';
import { FREE_PRESETS } from '../../src/lib/plans.js';

describe('#step-N', () => {
  it('opens steps 1 to 5 and nothing else', () => {
    for (const n of [1, 2, 3, 4, 5]) expect(stepFromHash(stepHash(n))).toBe(n);
    for (const h of ['', '#', '#step-0', '#step-6', '#step-2x', '#setup-make', 'step-2', '#STEP-2']) expect(stepFromHash(h)).toBeNull();
  });
});

describe('#spot-<id>', () => {
  it("reads Help's Show me links and nothing else", () => {
    expect(spotFromHash('#spot-crowd')).toBe('crowd');
    expect(spotFromHash('#spot-add-line')).toBe('add-line');
    for (const h of ['#spot-', '#spot-<b>', '#step-2', '#spot-a b', '']) expect(spotFromHash(h)).toBeNull();
  });
});

describe('?crowd=', () => {
  const free = DEMO_STYLES.map((s) => ({ ...s, allowed: FREE_PRESETS.includes(s.name) }));
  it('picks a crowd the account can use', () => {
    expect(crowdFromQuery('?crowd=brainrot', free)).toEqual({ pick: expect.objectContaining({ name: 'brainrot', label: 'Brain-rot' }) });
    expect(crowdFromQuery('?demo=1&crowd=Wholesome', free)).toEqual({ pick: expect.objectContaining({ name: 'wholesome' }) });
  });
  it('says when the crowd is locked for this account', () => {
    expect(crowdFromQuery('?crowd=cynical', free)).toEqual({ locked: expect.objectContaining({ name: 'cynical' }) });
    const all = DEMO_STYLES.map((s) => ({ ...s, allowed: true }));
    expect(crowdFromQuery('?crowd=cynical', all)).toEqual({ pick: expect.objectContaining({ name: 'cynical' }) });
  });
  it('ignores a missing or unknown name', () => {
    for (const q of ['', '?crowd=', '?crowd=nonsense', '?crowds=brainrot']) expect(crowdFromQuery(q, free)).toBeNull();
  });
});

describe('back from a sign-in link', () => {
  it('lands on the same step or setup screen, signed in, keeping the job', () => {
    expect(backHere('3', '')).toBe('/make/?signed_in=1#step-3');
    expect(backHere('setup-make', '?job=abc&demo=0')).toBe('/make/?job=abc&demo=0&signed_in=1#setup-make');
  });
});
