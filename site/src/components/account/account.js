// @ts-check
// The Account face: plan and minutes with the billing buttons, the usage history (each video links to Community's
// Videos, the one list of your videos and their watch pages), the invite card, your data, sign-in and sign-out, and
// deleting the account. Also where Stripe sends people back after checkout (?checkout=success) and from the billing
// portal. Each card has an anchor: #plan #usage #referrals #data #signin #delete.

import { browserApi } from '../../lib/api.js';
import { hashId } from '../../lib/url.js';
import { buyOptions } from '../../lib/plans.js';
import { h, $, fill, scrollPanel, announce, copyButton, why, busy, day, when, mins } from './ui.js';
import { download } from '../../tool/ui.js';
import { getMe, signOut } from './session.js';
import { signInGate } from './signin.js';
import { brickMeter } from './meter.js';
import { usageWall } from './usage.js';
import { listSwitch } from './phys.js';
import offer from '../../content/offer.json';

const REASONS = /** @type {Record<string, string>} */ ({
  reserve: 'Video reserved', settle: 'Video analysed', settle_extra: 'Length adjustment (measured audio)',
  settle_refund: 'Length adjustment refund', refund_cancelled: 'Refund: upload cancelled', refund_failed: 'Refund: job failed',
  refund_expired: 'Refund: upload expired', refund: 'Refund', extra_generation: 'Extra crowd or restyle',
  'grant:free': 'Free minutes', 'grant:plan': 'Old plan minutes', 'grant:plan_upgrade': 'Old plan upgrade minutes', 'grant:pack': 'Minute pack',
  'grant:topup': 'Old top-up', 'grant:admin': 'Bonus minutes', 'grant:bonus': 'Referral bonus', expire: 'Minutes expired', refund_revoke: 'Refunded purchase',
});
/** @param {string} r */
const reason = (r) => REASONS[r] || (r.startsWith('forfeit') ? 'Minutes forfeited' : r.startsWith('grant:') ? 'Minutes added' : r.replace(/[_:]/g, ' '));

/** @param {HTMLElement} el  the face */
export function mountAccount(el) {
  const { api, demo } = browserApi();
  const qs = new URLSearchParams(location.search);
  const flash = $(el, '[data-flash]');
  /** @type {any} */ let me = null;
  /** @type {any} */ let catalog = null;
  let gone = false, poll = 0;
  /** @type {{ el: HTMLElement, stop: () => void } | null} */ let gate = null;
  /** @type {{ stop: () => void } | null} */ let wall = null;
  // the usage list's links only take the keyboard when the list is showing (the wall has its own way to each video)
  const keysToList = (/** @type {boolean} */ on) => { for (const a of el.querySelectorAll('[data-ledger] table a')) if (on) a.removeAttribute('tabindex'); else a.setAttribute('tabindex', '-1'); };
  const lists = listSwitch(el, keysToList);

  /** @param {string} msg @param {'' | 'do' | 'bad'} [kind] */
  const tell = (msg, kind = '') => { flash.className = `note ${kind}`.trim(); flash.textContent = msg; flash.hidden = false; };

  /** Checkout, top-up or pack: off to Stripe (the demo stays here and says so). @param {string} price @param {HTMLButtonElement} btn */
  async function checkout(price, btn) {
    if (demo) { tell('Demo: this is where the secure Stripe checkout would open.', 'do'); return; }
    await busy(btn, 'Opening checkout...', async () => {
      try { location.assign((await api.checkout(price)).url); } catch (e) { tell(`Couldn't start checkout: ${why(e)}`, 'bad'); }
    });
  }
  /** @param {HTMLButtonElement} btn */
  async function portal(btn) {
    if (demo) { tell("Demo: this is where Stripe's billing page would open.", 'do'); return; }
    await busy(btn, 'Opening billing...', async () => {
      try { location.assign((await api.portal()).url); } catch (e) { tell(`Couldn't open billing: ${why(e)}`, 'bad'); }
    });
  }

  function renderPlan() {
    const L = me.limits || {}, sub = me.subscription || {}, b = me.balance || {};
    const plans = /** @type {any[]} */ (catalog?.plans || []), name = (/** @type {string} */ id) => plans.find((p) => p.id === id)?.name || id[0].toUpperCase() + id.slice(1);
    const btn = (/** @type {string} */ label, /** @type {(b: HTMLButtonElement) => void} */ fn, cls = 'pick') =>
      h('button', { type: 'button', class: cls, onclick: (/** @type {Event} */ e) => fn(/** @type {HTMLButtonElement} */ (e.currentTarget)) }, label);
    const buy = buyOptions(catalog);
    const acts = buy.map((o, i) => btn(o.label, (b) => checkout(o.price, b), i ? 'go' : 'go yellow'));
    // an account that once had a subscription (before packs) can still reach its invoices
    if (sub.status && sub.has_billing_account) acts.push(btn('Billing and old invoices', portal));
    acts.push(h('a', { class: 'pick', href: '/pricing/' }, buy.length ? 'Compare prices' : 'Pricing'));
    const real = L.real_comments === 'unlimited' ? 'unlimited' : String(L.real_comments ?? 10);
    fill($(el, '[data-plan]'),
      h('div', { class: 'mins' }, h('b', {}, mins(b.total_minutes)), h('span', {}, 'video minutes left')),
      brickMeter({ left: Number(b.total_minutes) || 0, longest: Number(L.max_video_minutes) || 10, buckets: b.buckets || [] }),
      h('p', { class: 'planline' }, h('b', {}, L.name || name(me.plan))),
      me.service?.paused ? h('p', { class: 'note' }, 'New jobs are paused for a moment. Previews and exports still work.') : null,
      h('ul', { class: 'limits', 'aria-label': 'Your limits' },
        h('li', {}, h('b', {}, `${L.max_video_minutes ?? '?'} min`), 'longest video'),
        h('li', {}, h('b', {}, String(L.export || '720p30').replace('2160p', '4K ')), L.green_screen ? 'export and green screen' : 'export'),
        h('li', {}, h('b', {}, real), real === 'unlimited' ? 'real comments in a chat' : 'real comments per chat')),
      h('p', { class: 'small' }, `One video minute covers analysing a minute of video plus its first ${L.included_generations ?? 2} crowds. `,
        h('a', { href: '/help/#minutes' }, 'How minutes work')),
      buy.length ? null : h('p', { class: 'soon' }, `Minute packs: ${offer.packsSay}.`),
      h('div', { class: 'row' }, acts));
    $(el, '[data-kv]').replaceChildren(h('dt', {}, 'Email'), h('dd', {}, me.user?.email || ''), h('dt', {}, 'Member since'), h('dd', {}, day(me.user?.created_at)));
    $(el, '[data-email]').textContent = me.user?.email || '';
    $(el, '[data-delete-email]').textContent = me.user?.email || '';
  }

  async function loadUsage() {
    const box = $(el, '[data-ledger]');
    try {
      // the videos' names, from Community's list, so the wall can say which one (without them it says the id)
      const [u, js] = await Promise.all([api.usage(), api.listJobs(100).catch(() => null)]);
      if (gone) return;
      $(el, '[data-used30]').textContent = `${mins(u.used_minutes_30d)} minutes used in the last 30 days.`;
      const names = new Map(/** @type {any[]} */ (js?.jobs || []).filter((j) => j.title).map((j) => [String(j.id), String(j.title)]));
      wall?.stop();
      const w = usageWall({ ledger: u.ledger || [], reason, names, link: (id) => `/community/?video=${encodeURIComponent(id)}#jobs` });
      wall = w;
      box.replaceChildren(w.el, h('div', { class: 'tablewrap list' }, w.table));
      keysToList(el.dataset.view === 'list');
    } catch (e) { box.replaceChildren(h('p', { class: 'note bad' }, `Couldn't load your usage: ${why(e)}`)); }
  }

  async function loadReferrals() {
    const sec = $(el, '#referrals');
    let d;
    try { d = await api.referrals(); } catch { return; }
    if (!d?.enabled) return;
    const r = d.reward || {}, s = d.stats || {};
    const field = /** @type {HTMLInputElement} */ (h('input', { type: 'text', readOnly: true, value: d.link, 'aria-label': 'Your invite link', onfocus: (/** @type {Event} */ e) => /** @type {HTMLInputElement} */ (e.target).select() }));
    $(el, '[data-ref]').replaceChildren(
      h('ul', { class: 'limits', 'aria-label': 'What each creator who pays earns' }, h('li', {}, h('b', {}, `+${r.referrer_minutes} min`), 'for you'), h('li', {}, h('b', {}, `+${r.referee_minutes} min`), 'for them')),
      h('p', { class: 'small' }, `Paid when they make their first payment. Bonus minutes last ${Math.round((r.valid_days || 365) / 30)} months; up to ${r.monthly_cap} rewards a month.`),
      h('div', { class: 'copyrow' }, field, copyButton(() => d.link, { field, what: 'invite link' })),
      h('ul', { class: 'stats', 'aria-label': 'How your invites are going' },
        [[s.signed_up, 'signed up'], [s.pending, 'waiting to pay'], [s.rewarded, 'rewarded'], [s.minutes_earned, 'min earned']].map(([n, l]) => h('li', {}, h('b', {}, String(n ?? 0)), ` ${l}`)),
        s.rewards_left_this_month === 0 ? h('li', {}, 'monthly cap reached') : null));
    sec.hidden = false; $(el, '[data-toc-ref]').hidden = false;
  }

  /** @param {HTMLButtonElement} btn */
  async function exportData(btn) {
    await busy(btn, 'Getting your data...', async () => {
      try { download(await api.exportData(), `ai-slop-livechat-export-${new Date().toISOString().slice(0, 10)}.json`); announce('Your data is downloading.'); }
      catch (e) { tell(`Couldn't get your data: ${why(e)}`, 'bad'); }
    });
  }

  function wireDelete() {
    const dlg = /** @type {HTMLDialogElement} */ ($(el, '[data-delete-dlg]')), input = /** @type {HTMLInputElement} */ ($(el, '[data-delete-input]'));
    const go = /** @type {HTMLButtonElement} */ ($(el, '[data-delete-go]')), err = $(el, '[data-delete-err]');
    const matches = () => input.value.trim().toLowerCase() === String(me.user?.email || '').toLowerCase();
    const fieldErr = (/** @type {string} */ msg) => { err.textContent = msg; err.hidden = !msg; if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); };
    $(el, '[data-delete-open]').addEventListener('click', () => { input.value = ''; fieldErr(''); dlg.showModal(); input.focus(); });
    $(el, '[data-delete-keep]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => $(el, '[data-delete-open]').focus());
    input.addEventListener('input', () => { if (!err.hidden && matches()) fieldErr(''); });
    $(el, '[data-delete-export]').addEventListener('click', (e) => exportData(/** @type {HTMLButtonElement} */ (e.currentTarget)));
    $(el, '[data-delete-form]').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!matches()) { fieldErr(input.value.trim() ? "That doesn't match your account email. Type it exactly as shown." : 'Type your account email to confirm.'); input.focus(); return; }
      await busy(go, 'Deleting...', async () => {
        try {
          const r = await api.deleteAccount(input.value.trim());
          if (/** @type {any} */ (r)?.demo) { dlg.close(); tell("Demo: there's no real account to delete, so nothing was.", 'do'); return; }
          location.replace('/signin/?deleted=1');
        } catch (ex) { fieldErr(why(ex)); }
      });
    });
  }

  // Back from Stripe: the webhook lands a moment later, so wait for the minutes to go up (a pack never changes the plan).
  async function checkoutReturn() {
    if (qs.get('portal') === 'demo') tell('Demo: this is where the Stripe billing portal would open.', 'do');
    if (qs.get('checkout') !== 'success') return;
    tell('Payment received. Your minutes arrive in a few seconds...');
    const before = me.balance?.total_minutes ?? 0;
    for (let i = 0; i < 15 && !gone; i++) {
      await new Promise((r) => { poll = window.setTimeout(r, 2000); });
      try {
        const now = await api.me();
        const left = now.balance?.total_minutes ?? 0;
        if (left > before) {
          me = now; renderPlan(); loadUsage();
          tell(`Payment received: ${mins(left - before)} minutes added. You have ${mins(left)}. Go make some slop.`);
          history.replaceState(history.state, '', location.pathname + location.hash);
          return;
        }
      } catch { /* keep waiting */ }
    }
    if (!gone) tell("Payment received. If your minutes don't show up within a minute, reload this page or contact support.", 'do');
  }

  // the cards fill in after the face lands, so the browser's own #anchor jump misses them: do it once they're in
  function jump() {
    const id = hashId(location.hash), sec = id ? el.querySelector(`#${CSS.escape(id)}`) : null;
    if (!(sec instanceof HTMLElement) || sec.hidden) return;
    scrollPanel(sec);
    const head = /** @type {HTMLElement | null} */ (sec.querySelector('h2'));
    if (head) { head.tabIndex = -1; head.focus({ preventScroll: true }); }
  }

  // offline or the server down: the same line as every other part that can't load, with Try again
  async function boot() {
    const gateEl = $(el, '[data-gate]');
    $(el, '[data-loading]').hidden = false; gateEl.hidden = true; gateEl.replaceChildren();
    try { me = await getMe(); } catch (e) {
      if (gone) return;
      $(el, '[data-loading]').hidden = true;
      gateEl.append(h('div', { class: 'note bad', role: 'alert' }, `Couldn't load your account. ${why(e)} `, h('button', { type: 'button', class: 'pick', onclick: boot }, 'Try again')));
      gateEl.hidden = false;
      return;
    }
    if (gone) return;
    $(el, '[data-loading]').hidden = true;
    if (!me) {
      gate = signInGate({ next: '/account/' + location.search + location.hash, lede: 'Sign in to see your minutes, what you used them on and your data.',
        newHere: ['New here? The same form makes your free account. ', h('a', { href: '/make/' }, 'Make'), ' sets up the rest.'] });
      $(el, '[data-gate]').append(gate.el);
      $(el, '[data-gate]').hidden = false;
      return;
    }
    $(el, '[data-body]').hidden = false;
    for (const x of el.querySelectorAll('[data-signed-in]')) /** @type {HTMLElement} */ (x).hidden = false;
    $(el, '[data-signout]').addEventListener('click', signOut);
    $(el, '[data-export]').addEventListener('click', (e) => exportData(/** @type {HTMLButtonElement} */ (e.currentTarget)));
    wireDelete();
    catalog = await api.plans().catch(() => null);
    if (gone) return;
    renderPlan();
    checkoutReturn();
    await Promise.all([loadUsage(), loadReferrals()]);
    if (!gone) jump();
  }
  boot();

  $(el, '[data-lists]').append(lists.el);
  return () => { gone = true; clearTimeout(poll); gate?.stop(); wall?.stop(); lists.stop(); };
}
