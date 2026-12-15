// @ts-check
// The owner panel (/admin/): the business at a glance for the accounts in ADMIN_EMAILS. Key numbers, 30 days of
// each series, the kill switches (pause free, pause everything, economy mode), "running it" (sign-ups, waitlist,
// alerts, backups) and the details, drawn as things by owner.js ("Show as a list" for text and tables). Refreshes
// once a minute while the tab is visible (a switch turns that off, remembered). ?demo=1 shows made-up numbers.

import { browserApi } from '../../lib/api.js';
import { h, $, fill, announce, confirmBox, why, busy } from './ui.js';
import { markBar, signOut } from './session.js';
import { signInGate } from './signin.js';
import { listSwitch } from './phys.js';
import { ownerView, num, bytes } from './owner.js';

const REFRESH_MS = 60_000, AUTO = 'slop_admin_auto';

/** @param {HTMLElement} el  the face */
export function mountAdmin(el) {
  const { api, demo } = browserApi();
  markBar();
  /** @type {any} */ let stats = null;
  let timer = 0, loadedAt = 0, loading = false, gone = false, wasRunning = /** @type {boolean | null} */ (null);
  const auto = /** @type {HTMLInputElement} */ ($(el, '[data-auto]')), refresh = /** @type {HTMLButtonElement} */ ($(el, '[data-refresh]'));
  try { auto.checked = localStorage.getItem(AUTO) !== 'off'; } catch { /* storage blocked: on */ }
  const fail = (/** @type {string} */ msg) => { const e = $(el, '[data-error]'); e.textContent = msg; e.hidden = !msg; };
  /** @type {{ stop: () => void } | null} */ let gate = null;
  /** Signed out: the sign-in form, as on Account and Community. Signed in as someone else: says so, with the way out. */
  const denied = (signedOut = false) => {
    $(el, '[data-loading]').hidden = true; $(el, '[data-panel-body]').hidden = true; $(el, '[data-bar]').hidden = true;
    if (signedOut) {
      if (gate) return;
      gate = signInGate({ next: '/admin/', lede: "The site owner's numbers and switches. Sign in with the owner's email." });
      $(el, '[data-gate]').append(/** @type {any} */ (gate).el); $(el, '[data-gate]').hidden = false;
    } else $(el, '[data-denied]').hidden = false;
  };
  $(el, '[data-denied-out]').addEventListener('click', signOut);
  const schedule = () => { clearTimeout(timer); if (auto.checked && !document.hidden && !gone) timer = window.setTimeout(() => load(), REFRESH_MS); };

  async function load({ manual = false } = {}) {
    if (loading || gone) return;
    loading = true; clearTimeout(timer);
    $(el, '[data-bar]').hidden = false; // the owner (or the demo): its refresh bar
    let s;
    try {
      await busy(refresh, 'Refreshing...', async () => { s = await api.adminStats(); });
    } catch (e) {
      loading = false;
      const st = /** @type {any} */ (e).status;
      if (st === 404 || st === 401 || st === 403) return denied(st === 401);
      $(el, '[data-loading]').hidden = true;
      fail(`Couldn't load the numbers: ${why(e)}${loadedAt ? ` Showing the ones from ${new Date(loadedAt).toLocaleTimeString()}.` : ''} Trying again in a minute.`);
      timer = window.setTimeout(() => load(), REFRESH_MS);
      return;
    }
    loading = false;
    if (gone) return;
    fail('');
    stats = s;
    $(el, '[data-loading]').hidden = true; $(el, '[data-panel-body]').hidden = false;
    render(stats);
    loadedAt = Date.now();
    const at = new Date(loadedAt);
    fill($(el, '[data-stamp]'), 'Updated ', h('time', { datetime: at.toISOString() }, at.toLocaleTimeString()));
    if (manual) announce(`Numbers updated at ${at.toLocaleTimeString()}.`);
    else if (wasRunning && !stats.worker?.running) announce('Warning: the worker stopped running.', 'assertive');
    wasRunning = !!stats.worker?.running;
    schedule();
  }

  const view = ownerView(el, { range: /** @type {HTMLInputElement} */ ($(el, '#day-pick')), out: $(el, '[data-day-out]') });
  const lists = listSwitch(el); // both forms are always drawn: the switch only changes which one shows
  $(el, '[data-lists]').append(lists.el);

  /** @param {any} d */
  function render(d) {
    view.render(d);
    const g = d.guard || {}, c = d.costs || {}, o = d.ops || {}, b = o.backups || {};
    // the switches: what the owner set, and what is really happening (an env var or the spend cap can override)
    const sw = d.switches || {}, e = g.economy || {};
    const setSw = (/** @type {string} */ k, /** @type {boolean} */ on, /** @type {string} */ effect) => {
      const btn = $(el, `[data-sw="${k}"]`); btn.setAttribute('aria-checked', String(!!on)); /** @type {HTMLElement} */ (btn.querySelector('.st')).textContent = on ? 'On' : 'Off';
      $(el, `[data-eff="${k}"]`).textContent = effect;
    };
    setSw('pause_free', sw.pause_free, `Right now: ${g.paused_free ? 'paused' : 'running'}${g.paused_free && !sw.pause_free ? ' (by an override, below)' : ''}`);
    setSw('pause_all', sw.pause_all, `Right now: ${g.paused_all ? 'paused' : 'running'}${g.paused_all && !sw.pause_all ? ' (by an override, below)' : ''}`);
    setSw('economy', sw.economy, `Right now: ${e.on ? 'on' : 'off'}, chat written by ${c.models?.chat || (e.on ? e.chat_model : 'the normal model')}${e.on && !sw.economy ? `, because ${e.reason}` : ''}`);
    const over = [];
    if (sw.env_pause_all) over.push('the PAUSE_ALL env var is set');
    if (sw.env_pause_free) over.push('the PAUSE_FREE env var is set');
    if (g.daily_cap_usd > 0 && g.spent_today_usd >= g.daily_cap_usd) over.push("today's spend cap is reached (until midnight UTC)");
    const eco = /** @type {Record<string, string>} */ ({ on: ' ECONOMY=on forces economy mode on.', auto: ' ECONOMY=auto turns economy mode on by itself while the cost alarm is over.' })[sw.env_economy] || '';
    $(el, '[data-sw-note]').textContent = (over.length ? `Also paused because ${over.join('; ')}. Those override these switches.` : 'Env vars (PAUSE_FREE, PAUSE_ALL) and the daily spend cap can also pause, and override these switches.') + eco;

    const off = b.offsite || {}, warn = [];
    if (o.email_problem) warn.push(`Email isn't working: ${o.email_problem}.`);
    if (b.last_error) warn.push(`The last backup failed: ${b.last_error.error}`);
    if (off.last_error) warn.push(`The off-site copy failed: ${off.last_error.error}`);
    for (const x of o.models_unavailable || []) warn.push(`OpenAI model ${x.model} (${x.role}) is unavailable, using a fallback: ${x.reason}`);
    const ow = $(el, '[data-ops-warn]'); ow.textContent = warn.join(' '); ow.hidden = !warn.length;
  }

  /** @param {'pause_free' | 'pause_all'} key */
  async function pause(key) {
    const next = !stats?.switches?.[key];
    if (next && key === 'pause_all' && !(await confirmBox({ title: 'Pause ALL generations?', yes: 'Pause everything',
      body: 'Every new job and restyle for every user, people with bought minutes too, gets a 503 until you switch this off. Work already queued waits.' }))) return;
    try { await api.adminPause({ [key]: next }); await load(); announce(`${key === 'pause_all' ? 'All' : 'Free'} generations ${next ? 'paused' : 'running again'}.`); }
    catch (e) { fail(`Couldn't change the switch: ${why(e)}`); }
    $(el, `[data-sw="${key}"]`).focus();
  }
  async function economy() {
    const next = !stats?.switches?.economy;
    try {
      const r = await api.adminEconomy(next); await load();
      const e = r?.economy || {};
      announce(next ? `Economy mode on. New chats use ${e.chat_model || 'the cheaper model'}.` : e.on ? `Your switch is off, but economy mode stays on: ${e.reason}.` : 'Economy mode off.');
    } catch (e) { fail(`Couldn't change economy mode: ${why(e)}`); }
    $(el, '[data-sw="economy"]').focus();
  }
  const opsNote = (/** @type {string} */ msg, bad = false) => { const n = $(el, '[data-ops-note]'); n.textContent = msg; n.classList.toggle('bad', bad); announce(msg, bad ? 'assertive' : 'polite'); };

  $(el, '[data-sw="pause_free"]').addEventListener('click', () => pause('pause_free'));
  $(el, '[data-sw="pause_all"]').addEventListener('click', () => pause('pause_all'));
  $(el, '[data-sw="economy"]').addEventListener('click', economy);
  refresh.addEventListener('click', () => load({ manual: true }));
  auto.addEventListener('change', () => { try { localStorage.setItem(AUTO, auto.checked ? 'on' : 'off'); } catch { /* not remembered */ } announce(auto.checked ? 'Refreshing every minute.' : 'Not refreshing by itself.'); schedule(); });
  $(el, '[data-test-alert]').addEventListener('click', (e) => busy(/** @type {HTMLButtonElement} */ (e.currentTarget), 'Sending...', async () => {
    try {
      const r = await api.adminTestAlert();
      opsNote(r.delivery === 'email' ? `Test alert sent to ${num(r.recipients)} address${r.recipients === 1 ? '' : 'es'}. Check the inbox (and spam).`
        : r.delivery === 'console' ? 'Dev mode without RESEND_API_KEY: the test alert went to the server log.' : 'No recipient: set ADMIN_EMAILS (or ALERT_EMAILS).', r.delivery === 'no_recipients');
      await load();
    } catch (x) { opsNote(`Couldn't send the test alert: ${why(x)}`, true); }
  }));
  $(el, '[data-backup]').addEventListener('click', (e) => busy(/** @type {HTMLButtonElement} */ (e.currentTarget), 'Backing up...', async () => {
    try { const r = await api.adminBackup(); opsNote(`Backup made: ${r.file} (${bytes(r.bytes)})${r.offsite === 'ok' ? ', copied off-site' : ''}.`); } catch (x) { opsNote(why(x), true); }
    await load();
  }));
  $(el, '[data-waitlist]').addEventListener('click', (e) => busy(/** @type {HTMLButtonElement} */ (e.currentTarget), 'Copying...', async () => {
    try {
      const r = await api.adminWaitlist();
      if (!r.count) return opsNote('The waitlist is empty.');
      const text = r.entries.map((/** @type {any} */ x) => x.email).join(', ');
      try { await navigator.clipboard.writeText(text); opsNote(`Copied ${num(r.count)} email${r.count === 1 ? '' : 's'}. Paste them into INVITE_EMAILS to let them in.`); }
      catch { fill($(el, '[data-ops-note]'), 'Copy these: ', h('input', { type: 'text', readOnly: true, value: text, 'aria-label': 'Waitlist emails', onfocus: (/** @type {Event} */ ev) => /** @type {HTMLInputElement} */ (ev.target).select() })); }
    } catch (x) { opsNote(`Couldn't load the waitlist: ${why(x)}`, true); }
  }));
  const onVis = () => { if (document.hidden) clearTimeout(timer); else if (auto.checked && Date.now() - loadedAt > REFRESH_MS) load(); else schedule(); };
  document.addEventListener('visibilitychange', onVis);

  async function boot() {
    if (demo) { $(el, '[data-demo]').hidden = false; await load(); return; } // made-up numbers, no owner needed
    let s;
    $(el, '[data-loading]').hidden = false; fail('');
    try { s = await api.session(); } catch (e) {
      if (gone) return;
      $(el, '[data-loading]').hidden = true;
      const e2 = $(el, '[data-error]');
      fill(e2, `Couldn't load the owner panel. ${why(e)} `, h('button', { type: 'button', class: 'pick', onclick: boot }, 'Try again'));
      e2.hidden = false;
      return;
    }
    if (gone) return;
    if (!s.signed_in) return denied(true);
    if (!s.user?.is_admin) return denied();
    await load();
  }
  boot();
  return () => { gone = true; gate?.stop(); clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); view.stop(); lists.stop(); };
}
