// @ts-check
// The account side: referrals, your data (export, delete), and the first-time setup (the old /start wizard, now the first part of
// Make) with its handle check, YouTube channel lookup and one-click Discord install. See server/API.md
// "Easy setup".

/** @typedef {import('./http.js').Request} Request */

/** @param {Request} req */
export const accountRoutes = (req) => ({
  /** -> {code, link, enabled, reward, stats, referred} */
  referrals: () => req('GET', '/api/referrals'),
  /** Everything we hold about the account, as one JSON file (a Blob). */
  exportData: () => req('GET', '/api/account/export', { as: 'blob' }),
  /** Closes the account: cancels any subscription, deletes content, signs out everywhere. @param {string} email typed to confirm */
  deleteAccount: (email) => req('POST', '/api/account/delete', { json: { email } }),
  /** -> {state, steps, presets, facts} */
  setup: () => req('GET', '/api/setup'),
  /** @param {{ step?: string, done?: string[], skipped?: string[], preset?: string, finished?: boolean }} patch -> {state} */
  saveSetup: (patch) => req('PUT', '/api/setup', { json: patch }),
  /** @param {string} h -> {handle, valid, available, message, alternatives?} */
  checkHandle: (h) => req('GET', `/api/setup/handle?h=${encodeURIComponent(h)}`),
  /** @param {string} input a channel link, an @handle or a video link */
  youtubeChannel: (input) => req('POST', '/api/setup/youtube-channel', { json: { input } }),
  /** -> {url} to send the browser to Discord @param {string} [returnTo] */
  discordOAuthStart: (returnTo = 'start') =>
    req('POST', '/api/creator/integrations/discord/oauth/start', { json: { return_to: returnTo } }),
});
