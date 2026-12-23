// @ts-check
// Reading a pasted block of comments the way the server does (server/app/integrations.py parse_paste), so the
// Community paste box can show what will be imported before anything is sent, and the demo imports the same rows.
// Line by line: "name: message", just a message (name "viewer"), or a row copied from a spreadsheet (Calc, Sheets
// and Excel paste cells TAB-separated: name, then message; a "name<TAB>message" header row names the columns and
// is dropped). A CSV with a header row (a message/text column, name optional) is read as CSV. A header with a likes
// column gives each row its likes as a third item (null when the cell isn't a number).

const NAME_COLS = ['name', 'author', 'user', 'username', 'display_name', 'displayname', 'viewer', 'from'];
const TEXT_COLS = ['message', 'text', 'comment', 'body', 'content', 'msg'];
const LIKE_COLS = ['likes', 'like', 'like_count', 'likecount', 'likes_count'];
const LINE = /^\s*([^:\n]{1,30}?)\s*:\s+(\S.*)$/;
const LIKE_NUM = /^(\d+(?:\.\d+)?)([km]?)$/;

/** @typedef {[string, string] | [string, string, number | null]} Row  name, message (and likes, with a likes column) */

/** A likes cell -> a whole number: "1,234", "1 234", "1.2K", "3M"; anything else (or empty) -> null. @param {string | undefined} cell */
export function likeCount(cell) {
  const m = String(cell ?? '').replace(/[\s,_]/g, '').toLowerCase().match(LIKE_NUM);
  return m ? Math.trunc(Number(m[1]) * ({ '': 1, k: 1000, m: 1000000 })[/** @type {'' | 'k' | 'm'} */ (m[2])]) : null;
}
export const PASTE_MAX_LINES = 500;

/** One CSV record per row, quotes and doubled quotes as RFC 4180 (and Python's csv module) read them. @param {string} text */
function csvRows(text) {
  /** @type {string[][]} */ const rows = [];
  let row = [''], q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { row[row.length - 1] += '"'; i++; }
      else if (c === '"') q = false;
      else row[row.length - 1] += c;
    } else if (c === '"' && row[row.length - 1] === '') q = true;
    else if (c === ',') row.push('');
    else if (c === '\n') { rows.push(row); row = ['']; }
    else row[row.length - 1] += c;
  }
  rows.push(row);
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** A header row's (name column, message column, likes column), or null if it isn't one. @param {string[]} cells @returns {Cols | null} */
function columns(cells) {
  const low = cells.map((c) => c.trim().toLowerCase());
  const ti = low.findIndex((c) => TEXT_COLS.includes(c));
  if (ti < 0) return null;
  const ni = low.findIndex((c) => NAME_COLS.includes(c)), li = low.findIndex((c) => LIKE_COLS.includes(c));
  return [ni < 0 ? null : ni, ti, li < 0 ? null : li];
}
/** @typedef {[number | null, number, number | null]} Cols */

/** @param {string} name @param {string} msg @param {string[]} cells @param {number | null} li @returns {Row} */
const row = (name, msg, cells, li) => (li === null ? [name, msg] : [name, msg, li < cells.length ? likeCount(cells[li]) : null]);

/**
 * @param {string} text
 * @param {'auto' | 'lines' | 'csv'} [format]
 * @returns {{ rows: Row[], extra: number }}  rows past PASTE_MAX_LINES are counted in `extra`, not returned
 */
export function parsePaste(text, format = 'auto') {
  text = String(text || '').replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  /** @type {Row[]} */ const rows = [];
  const first = text.split('\n').find((l) => l.trim()) || '';
  let useCsv = format === 'csv';
  if (format === 'auto' && first) { const hdr = csvRows(first)[0] || []; useCsv = hdr.length >= 2 && !!columns(hdr); }
  if (useCsv) {
    let data = csvRows(text);
    if (!data.length) return { rows, extra: 0 };
    const head = columns(data[0]);
    /** @type {Cols} */ let cols;
    if (head) { cols = head; data = data.slice(1); } else cols = data[0].length >= 2 ? [0, 1, null] : [null, 0, null];
    const [ni, ti, li] = cols;
    for (const r of data) rows.push(row((ni !== null && ni < r.length ? r[ni] : '').trim() || 'viewer', ti < r.length ? r[ti] : '', r, li));
  } else {
    /** @type {Cols} */ let cols = [0, 1, null];
    let seenRow = false;
    for (const ln of text.split('\n')) {
      if (!ln.trim()) continue;
      if (ln.includes('\t')) {
        const cells = ln.split('\t'), head = seenRow ? null : columns(cells);
        seenRow = true;
        if (head) { cols = head; continue; }
        const full = cells.filter((c) => c.trim());
        if (full.length === 1) { rows.push(['viewer', full[0].trim()]); continue; }
        const [ni, ti, li] = cols;
        rows.push(row((ni !== null && ni < cells.length ? cells[ni] : '').trim() || 'viewer', ti < cells.length ? cells[ti].trim() : '', cells, li));
        continue;
      }
      const m = ln.match(LINE);
      rows.push(m && !/http/i.test(m[1]) ? [m[1].trim(), m[2]] : ['viewer', ln]);
    }
  }
  return { rows: rows.slice(0, PASTE_MAX_LINES), extra: Math.max(0, rows.length - PASTE_MAX_LINES) };
}
