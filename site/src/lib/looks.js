// @ts-check
// Your saved chat looks on the account (server/app/looks.py): they follow you to every device you sign in on.
// Signed out, src/tool/look-mine.js keeps them in the browser instead. See server/API.md "Your looks".

/** @typedef {import('./http.js').Request} Request */
/** A saved look: its name, the look settings it keeps, when it was saved (unix seconds). @typedef {{ name: string, o: Record<string, any>, at: number }} AccountLook */

/** @param {string} name */
const enc = (name) => encodeURIComponent(name);

/** @param {Request} req */
export const lookRoutes = (req) => ({
  /** -> {looks, max} */
  looks: () => req('GET', '/api/looks'),
  /**
   * Saves a look by name (the same name, case aside, is replaced; with 12 kept the oldest makes room).
   * -> {looks, max, saved, replaced, dropped}
   * @param {string} name @param {Record<string, any>} o @param {number} [at] unix seconds, for an undone delete
   */
  putLook: (name, o, at) => req('PUT', `/api/looks/${enc(name)}`, { json: at === undefined ? { o } : { o, at } }),
  /** -> {looks, max} @param {string} name */
  deleteLook: (name) => req('DELETE', `/api/looks/${enc(name)}`),
  /**
   * The browser's looks, offered once after sign-in: the same look is skipped, a taken name gets a number.
   * -> {looks, max, added, results} (results[i]: 'added' | 'same' | 'no_room')
   * @param {AccountLook[]} looks
   */
  importLooks: (looks) => req('POST', '/api/looks/import', { json: { looks } }),
});
