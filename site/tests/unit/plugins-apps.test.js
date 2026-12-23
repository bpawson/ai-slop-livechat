// The Plugins picker's apps (src/content/apps.json) against the plugin rows (plugins.json): every app opens real
// rows, every row has exactly one how, and every address lands somewhere.
import { describe, expect, it } from 'vitest';
import { apps, hows, appOf } from '../../src/components/plugins/apps.js';
import { rows, films } from '../../src/components/faces/plugins.js';

describe('the picker', () => {
  it('has a how for every plugin row, once', () => {
    expect(hows.map((r) => r.id).sort()).toEqual(rows.map((r) => r.id).sort());
  });
  it("names each app's film from the films plugins.json knows, on a row that has it", () => {
    for (const a of apps.filter((x) => x.film)) {
      expect(films.some((f) => f.id === a.film)).toBe(true);
      expect(a.rows.some((id) => rows.find((r) => r.id === id)?.films?.includes(/** @type {string} */ (a.film)))).toBe(true);
    }
  });
  it('opens every row from its address, and app ids never hide a row', () => {
    for (const r of rows) expect(apps.find((a) => a.id === appOf(r.id))?.rows).toContain(r.id);
    // an app named like a row must open that row first, or /plugins/#<id> would mean two things
    for (const a of apps.filter((x) => rows.some((r) => r.id === x.id))) expect(appOf(a.id)).toBe(a.id);
  });
});
