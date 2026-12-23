// Feature coverage: every row of the feature inventory (docs/FEATURES.md)
// should have a home in the new site. tests/features.map/ says where each one lives: one file per FEATURES.md
// section ({ "section": "Make", "features": { "<feature>": ... } }, the feature exactly as --list prints it after
// "<section> / "). A value is a path under site/ (a page or component), a list of them, or 'outside:<path from the
// project root>' for what the server or engine keeps (server/app/..., slopchat/...). Merging is fine; losing one isn't.
//
//   node tests/features.mjs            print coverage per section (never fails)
//   node tests/features.mjs --list     ...and every feature that has no home yet
//   node tests/features.mjs --strict   fail unless every feature is mapped to a file that exists
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SITE = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const INVENTORY = `${ROOT}docs/FEATURES.md`;
const MAP = `${SITE}tests/features.map/`;
const args = new Set(process.argv.slice(2));

/** FEATURES.md -> [{ section, key }] in order; a name repeated inside a section gets " #2", " #3". */
export function parseInventory(md) {
  const out = [];
  let section = null, inTable = false;
  const seen = new Map();
  for (const line of md.split('\n')) {
    const h = line.match(/^## (.+)$/);
    if (h) { section = h[1].replace(/\s*\(.*\)\s*$/, '').trim(); inTable = false; continue; }
    if (!section || section === 'Totals') continue;
    if (/^\|\s*feature\s*\|/i.test(line)) { inTable = true; continue; }
    if (!inTable || /^\|(\s*:?-+:?\s*\|)+\s*$/.test(line)) continue; // the |---|---| row
    if (!line.startsWith('|')) { inTable = false; continue; }
    const name = line.split('|')[1].trim();
    if (!name) continue;
    const base = `${section} / ${name}`, n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    out.push({ section, key: n > 1 ? `${base} #${n}` : base });
  }
  return out;
}

/** A map value -> the files it names that don't exist. */
function missingTargets(value) {
  return [].concat(value).filter((t) => typeof t !== 'string' || !existsSync(t.startsWith('outside:') ? ROOT + t.slice(8) : SITE + t));
}

/** The section files, merged into one map of '<section> / <feature>' -> value; a key in two files is a problem. */
function readMap(problems) {
  const map = {};
  for (const f of readdirSync(MAP).filter((n) => n.endsWith('.json')).sort()) {
    const { section, features = {} } = JSON.parse(readFileSync(MAP + f, 'utf8'));
    for (const [name, v] of Object.entries(features)) {
      const key = `${section} / ${name}`;
      if (key in map) problems.push(`${key} (again in ${f})`);
      map[key] = v;
    }
  }
  return map;
}

function main() {
  const features = parseInventory(readFileSync(INVENTORY, 'utf8'));
  const twice = [], map = readMap(twice);
  const known = new Set(features.map((f) => f.key));
  const stale = Object.keys(map).filter((k) => !known.has(k));
  const broken = Object.entries(map).filter(([k, v]) => known.has(k) && missingTargets(v).length).map(([k, v]) => `${k} -> ${missingTargets(v).join(', ')}`);
  const homed = (f) => f.key in map && !missingTargets(map[f.key]).length;

  const sections = [...new Set(features.map((f) => f.section))];
  console.log('| section | features | have a home | coverage |\n|---|---:|---:|---:|');
  for (const s of sections) {
    const all = features.filter((f) => f.section === s), ok = all.filter(homed).length;
    console.log(`| ${s} | ${all.length} | ${ok} | ${((ok / all.length) * 100).toFixed(0)}% |`);
  }
  const ok = features.filter(homed).length;
  console.log(`| **all** | **${features.length}** | **${ok}** | **${((ok / features.length) * 100).toFixed(1)}%** |`);
  if (stale.length) console.log(`\nIn the map but not in FEATURES.md (renamed or removed?):\n${stale.map((k) => `  - ${k}`).join('\n')}`);
  if (broken.length) console.log(`\nMapped to files that don't exist:\n${broken.map((k) => `  - ${k}`).join('\n')}`);
  if (twice.length) console.log(`\nMapped twice:\n${twice.map((k) => `  - ${k}`).join('\n')}`);
  if (args.has('--list')) console.log(`\nNo home yet:\n${features.filter((f) => !homed(f)).map((f) => `  - ${f.key}`).join('\n')}`);
  if (args.has('--strict') && (ok < features.length || stale.length || broken.length || twice.length)) {
    console.log(`\nFAIL (--strict): ${features.length - ok} feature(s) without a home, ${stale.length} stale, ${broken.length} broken, ${twice.length} twice.`);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
