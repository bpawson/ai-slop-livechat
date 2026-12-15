// memefx moved here from web/js/memefx, where the effects crew may still be polishing it during the
// rebuild. Until web/ is retired, this says when the two copies drift apart (then copy the new version
// over and keep the path lines below). Delete this file when the site takes over from web/.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { SITE } from './helpers.js';

const WEB = `${SITE}../web/js/memefx/`;
const OURS = `${SITE}src/effects/memefx/`;
const files = (dir, sub = '') => readdirSync(dir + sub, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(dir, `${sub}${e.name}/`) : [`${sub}${e.name}`])).sort();
// the only intended differences: where the textures are served, and how to import it
const PATH_LINE = /^.*(assets\/memefx|public\/memefx|\/memefx\/\$\{f\}|js\/memefx\/index\.js|effects\/memefx\/index\.js|lab\/transitions|dev\/memefx-test).*$/gm;
const norm = (s) => s.replace(PATH_LINE, '<path>');

describe.skipIf(!existsSync(WEB))('memefx copy', () => {
  it('has the same files as web/js/memefx', () => expect(files(OURS)).toEqual(files(WEB)));
  for (const f of existsSync(WEB) ? files(WEB) : []) {
    it(`${f} matches web/js/memefx apart from paths`, () => expect(norm(readFileSync(OURS + f, 'utf8'))).toBe(norm(readFileSync(WEB + f, 'utf8'))));
  }
});
