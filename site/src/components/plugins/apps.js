// @ts-check
// Build time only: the picker's apps (src/content/apps.json) joined to the plugin rows they open (plugins.json, via
// faces/plugins.js). Every row has exactly one how on the page, in the order the apps first open them; a row no
// app opens still gets its how, last, so nothing is lost when plugins.json grows.
import content from '../../content/apps.json';
import { rows, row } from '../faces/plugins.js';

/** @typedef {import('../faces/plugins.js').Row} Row */
/** @typedef {{ id: string, label: string, lead: string, rows: string[], film?: string }} App */

export const title = content.title;
export const apps = /** @type {App[]} */ (content.apps).map((a) => {
  const missing = a.rows.filter((id) => !rows.some((r) => r.id === id));
  if (missing.length) throw new Error(`apps.json: ${a.id} opens ${missing.join(', ')}, which plugins.json doesn't have`);
  return a;
});

/** each row's how, once, in the order the apps open them */
export const hows = /** @type {Row[]} */ ([...new Set([...apps.flatMap((a) => a.rows), ...rows.map((r) => r.id)])].map(row));

/** the app a row's address (/plugins/#green) opens: the first one that has it @param {string} id */
export const appOf = (id) => apps.find((a) => a.rows.includes(id))?.id || apps[0].id;
