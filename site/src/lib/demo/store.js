// @ts-check
// The demo's state: jobs, the creator's profile, posts, comments, integrations and saved looks, kept in localStorage so
// a refresh doesn't lose them. Private windows (storage blocked) still work, just without persistence.

const STATE_KEY = 'slop_demo_state_v2';

/** @param {number} now unix seconds */
export function demoIntegrations(now) {
  return {
    discord: { linked: true, label: 'Slop Squad', guild_id_hint: '…4821', channel_name: 'slop-chat', restrict_channel: true, linked_at: now - 5 * 86400 },
    webhook: { active: true, hint: 'x9Qa', created_at: now - 7 * 86400, last_used_at: now - 3600 },
    youtubeSeen: [], blocked: [],
  };
}

/** @param {number} now unix seconds */
function freshState(now) {
  return {
    jobs: {}, minutes: 500,
    profile: { handle: 'demo-creator', display_name: 'Demo Creator', bio: 'I make gaming videos. The chat in them is AI slop (clearly labelled). Leave a comment here and it might show up for real ✅', avatar_url: null, avatar_color: '#f5c400', dropbox_open: true, show_comments: true, page_url: '/c/demo-creator' },
    posts: [
      { id: 1, title: 'New video Friday: the amusement park run', body: 'Drop your predictions. Best ones show up in the chat.', created_at: now - 86400, open: true },
      { id: 2, title: 'Premiere next week', body: 'What should I try next? Wrong answers only.', created_at: now - 3 * 86400, open: true },
    ],
    comments: [
      { id: 1, name: 'test_viewer_2', text: 'bet you get a shotgun kill in the first minute', post_id: 1, status: 'pending', created_at: now - 4000 },
      { id: 2, name: 'test_viewer_3', text: 'stephanie the coach is gonna carry again lol', post_id: 1, status: 'pending', created_at: now - 3500 },
      { id: 3, name: 'test_viewer_4', text: 'please go to the amusement park this time', post_id: 1, status: 'approved', created_at: now - 3000 },
      { id: 4, name: 'test_viewer_5', text: 'top 10 or riot', post_id: null, status: 'pending', created_at: now - 2000 },
      { id: 5, name: 'spam_bot', text: 'free robux at my site', post_id: null, status: 'rejected', created_at: now - 1000 },
      { id: 6, name: 'discord_dan', text: 'the boss has a second phase, calling it now', post_id: 1, status: 'pending', created_at: now - 900, source: 'discord', can_block: true },
      { id: 7, name: 'yt_regular', text: "this series is peak, don't stop", post_id: null, status: 'pending', created_at: now - 600, source: 'youtube', can_block: true, likes: 318 },
      { id: 8, name: 'form_fan', text: 'hi from the newsletter form', post_id: null, status: 'approved', created_at: now - 300, source: 'webhook' },
      { id: 9, name: 'canyon_enjoyer', text: 'more canyon fights please', post_id: 1, status: 'pending', created_at: now - 120, mod_note: 'flagged: violence (gaming?)' },
    ],
    nextId: 100,
    integrations: demoIntegrations(now),
  };
}

/**
 * @param {Storage | undefined} storage  localStorage (or a stand-in); may be missing or throw
 * @param {() => number} now             unix seconds
 */
export function createStore(storage, now) {
  /** @type {any} */
  let s;
  try { s = JSON.parse(/** @type {Storage} */ (storage).getItem(STATE_KEY) || 'null') || freshState(now()); } catch { s = freshState(now()); }
  return {
    /** @returns {any} */
    get: () => s,
    save: () => { try { /** @type {Storage} */ (storage).setItem(STATE_KEY, JSON.stringify(s)); } catch { /* storage blocked */ } },
    reset: () => { s = freshState(now()); },
  };
}
