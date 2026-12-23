// @ts-check
// Demo routes for the integrations: a fake Discord link, fake YouTube comments, paste import and a webhook.
// Everything imported lands in the same pending queue the server would put it in.

import { ApiError } from '../http.js';
import { SOURCES } from './context.js';
import { parsePaste } from '../paste.js';

/** @typedef {import('./context.js').DemoContext} DemoContext */

/** [comment, its likes]: YouTube keeps a like count on every comment */
const YT_FAKE = [['first time catching the upload this early', 3], ['the ending had me screaming', 412], ["bro really said 'trust the process' 💀", 1280], ['part 2 when??', 96], ['my favourite series on this app', 7],
  ['that jump at the start was insane', 233], ['the editing on this one is crazy good', 18], ['chat is gonna lose it at the boss', 54], ['I watched this 3 times', 0], ['underrated channel fr', 2050],
  ["who's here from the short?", 11], ['the commentary is the best part', 140]];
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** @param {DemoContext} ctx */
export function demoIntegrationRoutes(ctx) {
  const { store, sleep, now, gate } = ctx;
  /**
   * Adds imported rows as pending comments (no moderation in the demo).
   * @param {import('../paste.js').Row[]} rows name, text and likes (when the source counts them)
   * @param {string} source @param {number | null} [postId] @param {object} [extra] more fields on every comment
   */
  const add = (rows, source, postId = null, extra = {}) => {
    const st = store.get();
    let imported = 0, skipped = 0;
    for (const [name, text, likes = null] of rows) {
      const t = String(text || '').replace(/\s+/g, ' ').trim();
      if (!t || t.length > 180) { skipped++; continue; }
      st.comments.unshift({ id: st.nextId++, name: String(name || 'viewer').replace(/^@/, '').replace(/[^\w.\- ]/g, '').trim().replace(/ /g, '_').slice(0, 22) || 'viewer',
        text: t, post_id: postId, status: 'pending', created_at: now(), decided_at: null, used_at: null, used_in_job: null, source, likes, ...extra });
      imported++;
    }
    store.save();
    return { imported, skipped };
  };

  return {
    async integrations() {
      const I = ctx.integ(), st = store.get();
      const counts = Object.fromEntries(SOURCES.map((k) => [k, st.comments.filter((/** @type {any} */ c) => (c.source || 'dropbox') === k).length]));
      return { allowed: ctx.allowed(), discord: { configured: true, code_pending_until: I.code_until && I.code_until > now() ? I.code_until : null, ...I.discord },
        youtube: { configured: true, available: true, max_comments: 500 }, paste: { max_lines: 500 }, webhook: I.webhook,
        blocked_authors: I.blocked.length, comment_counts_by_source: counts };
    },
    async discordInfo() {
      return { configured: true, app_id: '000000000000000000', invite_url: 'https://discord.com/oauth2/authorize?client_id=000000000000000000&scope=applications.commands',
        commands: [
          { name: 'slop', description: "Comment for the creator's next video. Text + display name may show with a ✅ badge.", managers_only: false },
          { name: 'slop-teaser', description: "See the creator's latest post (only you see the reply)", managers_only: false },
          { name: 'slop-link', description: 'Link this server to an AI Slop Livechat creator (one-time code from their Community page)', managers_only: true },
          { name: 'slop-channel', description: 'Choose where /slop works in this server', managers_only: true },
          { name: 'slop-unlink', description: 'Unlink this server from its AI Slop Livechat creator', managers_only: true }] };
    },
    async discordLinkCode() {
      gate('discord'); await sleep(250);
      const c = Array.from({ length: 8 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
      const code = `${c.slice(0, 4)}-${c.slice(4)}`, I = ctx.integ();
      I.code_until = now() + 600; store.save();
      return { code, expires_at: I.code_until, expires_in: 600, command: `/slop-link code:${code}` };
    },
    /** @param {{ restrict_channel?: boolean, label?: string }} s */
    async discordSettings(s) {
      const I = ctx.integ();
      if (!I.discord.linked) throw new ApiError(404, 'No Discord server is linked.');
      if (s.restrict_channel !== undefined) I.discord.restrict_channel = !!s.restrict_channel;
      if (s.label !== undefined) I.discord.label = String(s.label).trim().slice(0, 40) || null;
      store.save();
      return { discord: { configured: true, ...I.discord } };
    },
    async discordUnlink() { const I = ctx.integ(); I.discord = { linked: false }; I.code_until = null; store.save(); return { ok: true, unlinked: 1 }; },
    /** @param {{ url: string, post_id?: number | null }} body */
    async youtubeImport({ url, post_id = null }) {
      gate('youtube'); await sleep(700);
      const m = String(url || '').match(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([A-Za-z0-9_-]{11})/) || String(url || '').trim().match(/^([A-Za-z0-9_-]{11})$/);
      if (!m) throw new ApiError(422, "That doesn't look like a YouTube video link.");
      const I = ctx.integ(), vid = m[1];
      if (I.youtubeSeen.includes(vid)) return { ok: true, video_id: vid, fetched: 14, pages: 1, more_available: false, received: 14, imported: 0, flagged: 0, duplicates: 13, skipped: 1, skip_reasons: { too_long: 1 } };
      I.youtubeSeen.push(vid);
      const r = add(YT_FAKE.map(([t, likes], i) => [`@fan${100 + i}`, String(t), +likes]), 'youtube', post_id, { can_block: true });
      return { ok: true, video_id: vid, fetched: 14, pages: 1, more_available: false, received: 14, imported: r.imported, flagged: 1, duplicates: 0, skipped: 1, skip_reasons: { too_long: 1 } };
    },
    /** @param {{ text: string, post_id?: number | string | null }} body */
    /** Read the way the server reads it (lib/paste.js): lines, spreadsheet rows or a CSV. @param {{ text: string, format?: string, post_id?: number | string | null }} body */
    async pasteImport({ text, format = 'auto', post_id = null }) {
      await sleep(300);
      const { rows, extra } = parsePaste(text, /** @type {any} */ (format));
      if (!rows.length) throw new ApiError(422, 'Nothing to import: paste one comment per line ("name: message" or just the message).');
      const r = add(rows, 'paste', post_id ? +post_id : null);
      return { ok: true, lines: rows.length + extra, truncated: extra, received: rows.length, imported: r.imported, flagged: 0, duplicates: 0, skipped: r.skipped + extra, skip_reasons: {} };
    },
    async webhookCreate() {
      gate('webhook'); await sleep(200);
      const token = 'slopwh_demo' + Math.random().toString(36).slice(2, 14) + Math.random().toString(36).slice(2, 14), I = ctx.integ();
      I.webhook = { active: true, hint: token.slice(-4), created_at: now(), last_used_at: null }; store.save();
      return { url: `${ctx.origin}/api/integrations/webhook/${token}`, token, ...I.webhook };
    },
    async webhookRevoke() { const I = ctx.integ(); I.webhook = { active: false }; store.save(); return { ok: true, revoked: true, webhook: I.webhook }; },
    async clearBlocks() { const I = ctx.integ(), n = I.blocked.length; I.blocked = []; store.save(); return { ok: true, removed: n }; },
  };
}
