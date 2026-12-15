// @ts-check
// The owner panel (/admin/): the business numbers and the switches (server/app/admin.py, admin_stats.py). Every
// route answers 404 to anyone who isn't in ADMIN_EMAILS (the panel asks /api/auth/session first: is_admin).

/** @typedef {import('./http.js').Request} Request */

/** @param {Request} req */
export const ownerRoutes = (req) => ({
  /** -> {users, money, usage, guard, worker, switches, daily, jobs, sales, costs, openai, comments, published, referrals, top_errors_7d, ops, ...} */
  adminStats: () => req('GET', '/api/admin/stats'),
  /** @param {{ pause_free?: boolean, pause_all?: boolean }} patch */
  adminPause: (patch) => req('POST', '/api/admin/pause', { json: patch }),
  /** @param {boolean} on -> {economy: {on, reason, chat_model, ...}} */
  adminEconomy: (on) => req('POST', '/api/admin/economy', { json: { on } }),
  /** -> {delivery: email | console | no_recipients, recipients} */
  adminTestAlert: () => req('POST', '/api/admin/test-alert'),
  /** -> {file, bytes, offsite} */
  adminBackup: () => req('POST', '/api/admin/backup'),
  /** -> {count, entries: [{email, created_at}]} */
  adminWaitlist: () => req('GET', '/api/admin/waitlist'),
});
