// Owner panel (/admin.html): GET /api/admin/stats + the pause switches (POST /api/admin/pause) and the economy-mode
// switch (POST /api/admin/economy; margin protection: cost per video-minute, alarm, margins at full usage), plus the "Running it"
// box: sign-ups mode, waitlist (GET /api/admin/waitlist), owner alerts (POST /api/admin/test-alert) and backups
// (POST /api/admin/backup).
// The server is the guard (ADMIN_EMAILS; everyone else gets 404); this page only shows "not authorised".
// Self-contained fetch helper following api.js conventions: same-origin, credentials, JSON, string `detail` errors.
import { announce, confirmDialog, icon, hydrateIcons, illustration } from "./ui.js";

const $ = (s) => document.querySelector(s);
const REFRESH_MS = 60_000;
const AUTO_KEY = "slop_admin_auto";

class HttpError extends Error {
  constructor(status, detail) { super(detail); this.status = status; }
}

async function req(method, path, json) {
  const init = { method, credentials: "same-origin", headers: {} };
  if (json !== undefined) { init.body = JSON.stringify(json); init.headers["Content-Type"] = "application/json"; }
  let res;
  try { res = await fetch(path, init); } catch { throw new HttpError(0, "Can't reach the server."); }
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  if (!res.ok) throw new HttpError(res.status, typeof data?.detail === "string" ? data.detail : `Request failed (${res.status})`);
  return data;
}

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v; else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
}

const NF = (d) => new Intl.NumberFormat(undefined, { maximumFractionDigits: d });
const num = (v, d = 0) => (v == null || Number.isNaN(Number(v)) ? "–" : NF(d).format(Number(v)));
const USD = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = (v) => (v == null || Number.isNaN(Number(v)) ? "–" : USD.format(Number(v)));
// per-minute costs need a third decimal ($0.021)
const USD3 = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: 3, maximumFractionDigits: 3 });
const usd3 = (v) => (v == null || Number.isNaN(Number(v)) ? "–" : USD3.format(Number(v)));
const sum = (a) => (a || []).reduce((x, y) => x + (Number(y) || 0), 0);
const RTF = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const ago = (ts) => {
  if (!ts) return "";
  const s = ts - Date.now() / 1000, a = Math.abs(s);
  if (a < 60) return "just now";
  if (a < 3600) return RTF.format(Math.round(s / 60), "minute");
  if (a < 86400) return RTF.format(Math.round(s / 3600), "hour");
  return RTF.format(Math.round(s / 86400), "day");
};
const DTF = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const TF = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
const dayName = (iso) => { try { return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)); } catch { return iso; } };

let stats = null, timer = 0, loadedAt = 0, loading = false, staleTimer = 0, prevWorker = null;

main();

async function main() {
  hydrateIcons(document);
  $("#refresh").addEventListener("click", () => load({ manual: true }));
  let s;
  try { s = await req("GET", "/api/auth/session"); } catch (e) { return fail(e.message); }
  if (!s.signed_in) return denied("Sign in with the owner account to see this page.", true);
  if (!s.user?.is_admin) return denied("This account isn't an owner account (ADMIN_EMAILS).");
  $("#tg-free").addEventListener("click", () => toggle("pause_free"));
  $("#tg-all").addEventListener("click", () => toggle("pause_all"));
  $("#tg-eco").addEventListener("click", toggleEconomy);
  $("#test-alert").addEventListener("click", testAlert);
  $("#backup-now").addEventListener("click", backupNow);
  $("#copy-waitlist").addEventListener("click", copyWaitlist);
  const auto = $("#auto");
  try { auto.checked = localStorage.getItem(AUTO_KEY) !== "off"; } catch { /* storage blocked */ }
  auto.addEventListener("change", () => {
    try { localStorage.setItem(AUTO_KEY, auto.checked ? "on" : "off"); } catch { /* */ }
    announce(auto.checked ? "Auto-refresh on, every minute." : "Auto-refresh off.");
    schedule();
  });
  // no polling in a background tab; catch up when it comes back
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(timer);
    else if ($("#auto").checked && Date.now() - loadedAt > REFRESH_MS) load(); else schedule();
  });
  $("#refresh-bar").hidden = false;
  await load();
}

function denied(text, signin = false) {
  $("#loading").hidden = true; $("#panel").hidden = true; $("#denied").hidden = false; $("#refresh-bar").hidden = true;
  $("#denied-text").textContent = text; $("#signin").hidden = !signin;
  if (!$("#denied .illo")) $("#denied").prepend(illustration("mascot-lost", { decorative: true, size: "sm", eager: true, className: "denied-art" }));
  $("#denied h2").focus();
}

function fail(msg) { const e = $("#error"); e.textContent = msg; e.hidden = !msg; }

function schedule() {
  clearTimeout(timer);
  if ($("#auto").checked && !document.hidden) timer = setTimeout(() => load(), REFRESH_MS);
}

async function load({ manual = false } = {}) {
  if (loading) return;
  loading = true;
  clearTimeout(timer);
  const btn = $("#refresh");
  btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Refreshing…";
  try {
    stats = await req("GET", "/api/admin/stats");
  } catch (e) {
    if (e.status === 404 || e.status === 401 || e.status === 403) { loading = false; return denied("Not authorised.", e.status === 401); }
    $("#loading").hidden = true;
    fail(`Couldn't load stats: ${e.message}${loadedAt ? ` Showing numbers from ${TF.format(new Date(loadedAt))}.` : ""} Retrying in a minute.`);
    $("#stamp").classList.add("stale");
    timer = setTimeout(() => load(), REFRESH_MS);
    return;
  } finally {
    loading = false;
    btn.disabled = false; btn.removeAttribute("aria-busy"); btn.textContent = "Refresh now";
  }
  fail("");
  const first = !loadedAt;
  const workerWasRunning = loadedAt ? prevWorker : null;
  $("#loading").hidden = true; $("#panel").hidden = false;
  render(stats);
  loadedAt = Date.now();
  stamp();
  // only speak when asked, or when something needs attention (not on every quiet auto-refresh)
  if (manual) announce(`Stats updated at ${TF.format(new Date(loadedAt))}.`);
  else if (!first && workerWasRunning && !stats.worker?.running) announce("Warning: the worker stopped running.", "assertive");
  prevWorker = !!stats.worker?.running;
  schedule();
}

function stamp() {
  const s = $("#stamp");
  s.classList.remove("stale");
  s.replaceChildren("Updated ", el("time", { datetime: new Date(loadedAt).toISOString(), title: DTF.format(new Date(loadedAt)) }, TF.format(new Date(loadedAt))));
  clearTimeout(staleTimer);
  staleTimer = setTimeout(() => { if (!$("#auto").checked) s.classList.add("stale"); }, REFRESH_MS * 5);
}

async function toggle(key) {
  const sw = stats?.switches || {};
  const next = !sw[key];
  const btn = key === "pause_all" ? $("#tg-all") : $("#tg-free");
  if (next && key === "pause_all") {
    const ok = await confirmDialog("Every new job and restyle for every user, paid plans included, gets a 503 until you switch this off. Work already queued waits.",
      { title: "Pause ALL generations?", confirmLabel: "Pause everything", danger: true });
    if (!ok) return;
  }
  btn.setAttribute("aria-busy", "true");
  try {
    await req("POST", "/api/admin/pause", { [key]: next });
    await load();
    const what = key === "pause_all" ? "All generations" : "Free generations";
    announce(`${what} ${next ? "paused" : "resumed"}.`);
  } catch (e) { fail(`Couldn't change the switch: ${e.message}`); }
  finally { btn.removeAttribute("aria-busy"); btn.focus(); }
}

async function toggleEconomy() {
  const next = !stats?.switches?.economy;
  const btn = $("#tg-eco");
  btn.setAttribute("aria-busy", "true");
  try {
    const st = await req("POST", "/api/admin/economy", { on: next });
    await load();
    const e = st?.economy || {};
    announce(next ? `Economy mode on. New chats use ${e.chat_model || "the cheaper model"}.`
      : e.on ? `Your economy switch is off, but economy mode stays on: ${e.reason}.` : "Economy mode off. New chats use the normal models.");
  } catch (e) { fail(`Couldn't change economy mode: ${e.message}`); }
  finally { btn.removeAttribute("aria-busy"); btn.focus(); }
}

// ---------------------------------------------------------------- render
function render(d) {
  const u = d.users || {}, m = d.money || {}, us = d.usage || {}, g = d.guard || {}, w = d.worker || {};
  const subs = u.subscribers || {};
  const capFrac = g.daily_cap_usd ? (g.spent_today_usd || 0) / g.daily_cap_usd : 0;
  const neg = (m.margin_30d_usd_est ?? 0) < 0;
  // [label (string|Node), value, sub, state, flag text, area, icon]
  const tiles = [
    ["Users", num(u.total), `+${num(u.new_24h)} in 24 h · +${num(u.new_7d)} in 7 days`, "", null, "real", "users"],
    ["Active users, 7 days", num(u.active_7d), `${num(us.active_users_30d)} in 30 days`, "", null, "real", "user"],
    ["Paying users", num(us.paying_users), Object.entries(subs).map(([k, v]) => `${num(v)} ${k}`).join(" · ") || "none yet", "", null, "real", "star"],
    [el("abbr", { title: "Monthly recurring revenue" }, "MRR"), usd(m.mrr_usd), "list price × active subscriptions", "", null, "export", "coins"],
    ["Revenue, 30 days", usd(m.revenue_30d_usd_est), "gross estimate", "", null, "export", "coins"],
    ["API spend, 30 days", usd(m.api_usd_30d), m.api_usd_per_video_minute_30d != null ? `${usd(m.api_usd_per_video_minute_30d)} per video minute` : "", "", null, "ai", "sparkle"],
    ["Margin, 30 days", usd(m.margin_30d_usd_est), "revenue − API spend", neg ? "bad" : "ok", neg ? "⚠ Losing money" : null, "export", "check-circle"],
    ["Spend today", usd(g.spent_today_usd), `of ${usd(g.daily_cap_usd)} daily cap${g.daily_cap_usd ? ` (${num(capFrac * 100)}%)` : ""}`, capFrac >= 0.8 ? "bad" : "", capFrac >= 1 ? "⚠ Cap reached" : capFrac >= 0.8 ? "⚠ Over 80% of cap" : null, "ai", "zap"],
    costTile(d.costs),
    ["Video minutes, 30 days", num(us.video_minutes_30d, 1), `${num(d.jobs?.video_minutes_24h, 1)} in 24 h`, "", null, "look", "film"],
    ["Worker", w.running ? "Running" : "Stopped", `${num(w.active)} active · ${num(w.queued)} queued`, w.running ? "" : "bad", w.running ? null : "⚠ Not running", "editor", "settings"],
    ...opsTiles(d.ops),
  ];
  $("#kpis").replaceChildren(...tiles.map(([k, v, s, cls, flag, area, ico]) =>
    el("div", { class: `kpi area-${area} ${cls || ""}` }, el("dt", {}, icon(ico), k), el("dd", { class: "v" }, v), s ? el("dd", { class: "s" }, s) : null, flag ? el("dd", { class: "flag" }, flag) : null)));

  const dd = d.daily || {};
  const days = dd.days || [];
  const series = [ // [name, values, format, aggregate, area]
    ["Sign-ups", dd.signups, num, "", "real"], ["Active users", dd.active_users, num, "max", "real"], ["Video minutes", dd.video_minutes, (v) => num(v, 1), "", "look"],
    ["Jobs", dd.jobs, num, "", "look"], ["Jobs failed", dd.jobs_failed, num, "", "ai"], ["API spend", dd.api_usd, usd, "", "ai"], ["Revenue (est.)", dd.revenue_usd, usd, "", "export"],
  ];
  $("#sparks").replaceChildren(...series.map(([name, arr, f, agg, area]) => {
    arr = (arr || []).map((v) => Number(v) || 0);
    const total = agg === "max" ? Math.max(0, ...arr) : sum(arr);
    const s = summarize(name, arr, days, f, agg);
    const id = `sp-${name.replace(/\W+/g, "-").toLowerCase()}`;
    return el("figure", { class: `spark area-${area}`, "aria-labelledby": `${id}-c`, "aria-describedby": `${id}-d` },
      el("figcaption", { id: `${id}-c` }, el("span", { class: "name" }, name),
        el("span", {}, "today ", el("b", {}, f(arr.at(-1) ?? 0)), " · ", agg === "max" ? "peak " : "total ", el("b", {}, f(total)))),
      sparkline(arr, days, f),
      el("p", { class: "trend", "aria-hidden": "true" }, s.short),
      el("p", { class: "sr-only", id: `${id}-d` }, s.long));
  }));

  renderSwitches(g, d.switches);
  renderOps(d.ops);

  const j = d.jobs || {};
  setRows("#jobs", [
    ...Object.entries(j.by_status || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => [`Status: ${k}`, num(v)]),
    ["Created, 24 h", num(j.created_24h)], ["Failed, 24 h", num(j.failed_24h)], ["Generations, 24 h", num(j.generations_24h)],
    ["Generations failed, 24 h", num(j.generations_failed_24h)],
    ...Object.entries(us.generations_7d_by_status || {}).map(([k, v]) => [`Generations ${k}, 7 days`, num(v)])]);

  const sales = d.sales || {};
  setRows("#money", [
    ["MRR (list price)", usd(m.mrr_usd)], ["Revenue, 30 days (est.)", usd(m.revenue_30d_usd_est)], ["API spend, 30 days", usd(m.api_usd_30d)],
    ["API spend, 7 days (jobs)", usd(d.spend?.api_usd_7d)], ["Margin, 30 days (est.)", usd(m.margin_30d_usd_est)],
    [`API cost per video-minute, last ${num(d.costs?.days ?? 3)} days`, usd3(d.costs?.usd_per_min)],
    ["Cost alarm at", d.costs?.threshold > 0 ? `${usd3(d.costs.threshold)}/min` : "off"],
    ["Plan invoices, 30 days", num(sales.plan_invoices_30d)], ["Top-ups, 30 days", num(sales.topups_30d)], ["Stripe events, 24 h", num(d.stripe_events_24h)],
  ]);

  renderMargins(d.costs);
  renderLimits(d.openai);

  const c = d.comments || {}, p = d.published || {}, r = d.referrals || {};
  const cs = c.by_status || {};
  setRows("#growth", [
    ["Comments pending", num(cs.pending ?? 0)], ["Comments approved", num(cs.approved ?? 0)], ["Comments rejected", num(cs.rejected ?? 0)],
    ["Comments, 24 h", num(c.created_24h)], ["Creators with pending comments", num(c.creators_with_pending)],
    ["Watch pages live", num(p.total)], ["Watch pages new, 7 days", num(p.new_7d)], ["Creators publishing", num(p.creators)],
    ...Object.entries(r.by_status || {}).map(([k, v]) => [`Referrals ${k}`, num(v)]),
    ["Referrals rewarded, 30 days", num(r.rewarded_30d)], ["Bonus minutes, 30 days", num(r.bonus_minutes_30d, 1)],
  ]);

  const errs = d.top_errors_7d || [];
  const t = $("#errors"), cap = t.caption;
  t.replaceChildren(cap, ...(errs.length
    ? [el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Error"), el("th", { scope: "col", class: "n" }, "Count"), el("th", { scope: "col", class: "n" }, "Last seen"))),
      el("tbody", {}, ...errs.map((e) => el("tr", {}, el("td", { class: "e" }, e.error), el("td", { class: "n" }, num(e.count)),
        el("td", { class: "n" }, e.last_at ? el("time", { datetime: new Date(e.last_at * 1000).toISOString(), title: DTF.format(new Date(e.last_at * 1000)) }, ago(e.last_at)) : "–")))) ]
    : [el("tbody", {}, el("tr", {}, el("td", { class: "e" }, "No errors in the last 7 days. ✓")))]));
}

// ---------------------------------------------------------------- running it (sign-ups, alerts, backups)
const SIGNUP_LABEL = { open: "Open", invite: "Invite only", closed: "Closed" };
const DELIVERY = { email: "emailed", console: "logged (dev)", failed: "email FAILED", no_recipients: "no recipient" };
const bytes = (n) => (n == null ? "–" : n < 1024 * 1024 ? `${num(n / 1024, 1)} KB` : `${num(n / 1024 / 1024, 1)} MB`);
const backupStale = (b) => b?.enabled && (!b.last_at || Date.now() / 1000 - b.last_at > 36 * 3600);

function opsTiles(o) {
  if (!o) return [];
  const su = o.signups || {}, wl = o.waitlist || {}, b = o.backups || {};
  const failing = !!b.last_error, stale = backupStale(b);
  return [
    ["New accounts", SIGNUP_LABEL[su.mode] || su.mode || "–", `${num(wl.count)} on the waitlist (+${num(wl.new_7d)} in 7 days)`, "", null, "real", "sign-up"],
    ["Last backup", b.last_at ? ago(b.last_at) : b.enabled ? "Never" : "Off", b.last_at ? `${bytes(b.last_bytes)} · ${b.offsite?.enabled ? "copied off-site" : "on the volume only"}` : "BACKUPS=on to enable",
      failing || stale ? "bad" : "", failing ? "⚠ Backup failing" : stale ? "⚠ Over 36 h old" : null, "editor", "download"],
  ];
}

function renderOps(o) {
  if (!o) return;
  const su = o.signups || {}, wl = o.waitlist || {}, al = o.alerts || {}, b = o.backups || {}, off = b.offsite || {};
  const warn = [];
  if (o.email_problem) warn.push(`Email isn't working: ${o.email_problem}.`);
  if (b.last_error) warn.push(`Last backup failed: ${b.last_error.error}`);
  if (off.last_error) warn.push(`Off-site copy failed: ${off.last_error.error}`);
  for (const m of o.models_unavailable || []) warn.push(`OpenAI model ${m.model} (${m.role}) is unavailable, using a fallback: ${m.reason}`);
  const w = $("#ops-warn");
  w.textContent = warn.join(" "); w.hidden = !warn.length;
  const when = (t) => (t ? el("time", { datetime: new Date(t * 1000).toISOString(), title: DTF.format(new Date(t * 1000)) }, ago(t)) : "never");
  setRows("#ops", [
    ["Sign-ups (SIGNUPS)", `${SIGNUP_LABEL[su.mode] || su.mode}${su.mode === "invite" ? ` · ${num(su.invites)} invited` : ""}`],
    ["Waitlist", `${num(wl.count)} (+${num(wl.new_7d)} in 7 days)`],
    ["Owner alerts", al.enabled ? `on · ${num(al.recipients)} recipient${al.recipients === 1 ? "" : "s"}` : "OFF (ALERTS=off)"],
    ["Weekly summary email", al.weekly_summary ? "on (Mondays 08:00 UTC)" : "off (WEEKLY_SUMMARY=on)"],
    ["Backups", b.enabled ? `nightly after ${String(b.hour_utc ?? 3).padStart(2, "0")}:00 UTC · keeps ${num(b.keep?.daily)} daily + ${num(b.keep?.weekly)} weekly` : "OFF (BACKUPS=on)"],
    ["Last backup", b.last_at ? el("span", {}, when(b.last_at), ` · ${bytes(b.last_bytes)}`) : "never"],
    ["Backups on the volume", `${num(b.count?.daily)} daily · ${num(b.count?.weekly)} weekly`],
    ["Off-site copy", off.enabled ? (off.last_at ? el("span", {}, "last ", when(off.last_at)) : "not yet") : "not set up (BACKUP_S3_*)"],
    ["Client IP from", { railway: "Railway edge (X-Real-IP)", xff: "X-Forwarded-For (local proxy)", off: "direct connection" }[o.proxy] || o.proxy],
  ]);
  const rec = al.recent || [];
  const t = $("#alerts"), cap = t.caption;
  t.replaceChildren(cap, ...(rec.length
    ? [el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Alert"), el("th", { scope: "col" }, "Delivery"), el("th", { scope: "col", class: "n" }, "When"))),
      el("tbody", {}, ...rec.map((a) => el("tr", {},
        el("td", { class: "e" }, el("b", {}, a.label), " · ", a.subject, a.repeats ? ` (+${num(a.repeats)} repeats)` : ""),
        el("td", { class: a.delivery === "failed" ? "bad-v" : a.delivery === "no_recipients" ? "warn" : "" }, DELIVERY[a.delivery] || a.delivery),
        el("td", { class: "n" }, when(a.at)))))]
    : [el("tbody", {}, el("tr", {}, el("td", { class: "e" }, "No owner alerts yet. ✓ Use “Send test alert” to check they reach you.")))]));
}

async function busy(btn, fn) {
  btn.disabled = true; btn.setAttribute("aria-busy", "true");
  try { return await fn(); }
  finally { btn.disabled = false; btn.removeAttribute("aria-busy"); }
}

function opsNote(msg, bad = false) {
  const n = $("#ops-note");
  n.textContent = msg; n.classList.toggle("bad-text", bad);
  announce(msg, bad ? "assertive" : "polite");
}

async function testAlert() {
  await busy($("#test-alert"), async () => {
    try {
      const r = await req("POST", "/api/admin/test-alert");
      opsNote(r.delivery === "email" ? `Test alert sent to ${num(r.recipients)} address${r.recipients === 1 ? "" : "es"}. Check the inbox (and spam).`
        : r.delivery === "console" ? "Dev mode without RESEND_API_KEY: the test alert was written to the server log."
          : "No recipient: set ADMIN_EMAILS (or ALERT_EMAILS).", r.delivery === "no_recipients");
      await load();
    } catch (e) { opsNote(`Couldn't send the test alert: ${e.message}`, true); }
  });
}

async function backupNow() {
  await busy($("#backup-now"), async () => {
    opsNote("Backing up…");
    try {
      const r = await req("POST", "/api/admin/backup");
      opsNote(`Backup made: ${r.file} (${bytes(r.bytes)})${r.offsite === "ok" ? ", copied off-site" : ""}.`);
      await load();
    } catch (e) { opsNote(e.message, true); await load(); }
  });
}

async function copyWaitlist() {
  await busy($("#copy-waitlist"), async () => {
    try {
      const r = await req("GET", "/api/admin/waitlist");
      if (!r.count) return opsNote("The waitlist is empty.");
      const text = r.entries.map((e) => e.email).join(", ");
      try { await navigator.clipboard.writeText(text); opsNote(`Copied ${num(r.count)} email${r.count === 1 ? "" : "s"}. Paste them into INVITE_EMAILS to let them in.`); }
      catch { window.prompt("Waitlist emails (copy them):", text); }
    } catch (e) { opsNote(`Couldn't load the waitlist: ${e.message}`, true); }
  });
}

// ---------------------------------------------------------------- margin protection (cost per video-minute)
function costTile(c) {
  const days = num(c?.days ?? 3);
  const label = `API cost per video-minute (last ${days} days)`;
  if (!c) return [label, "–", "", "", null, "ai", "sparkle"];
  const alarm = c.threshold > 0 ? `alarm at ${usd3(c.threshold)}` : "alarm off";
  if (c.usd_per_min == null) return [label, "–", `no minutes used yet · ${alarm}`, "", null, "ai", "sparkle"];
  const sub = c.enough_data ? `${alarm} · ${num(c.minutes)} min used` : `${alarm} · rough: ${num(c.minutes)} of ${num(c.min_minutes)} min needed`;
  return [label, usd3(c.usd_per_min), sub, c.over ? "bad" : "", c.over ? "⚠ Above the alarm" : null, "ai", "sparkle"];
}

function renderMargins(c) {
  const t = $("#margins"), cap = t.caption, note = $("#margins-note");
  const rows = (c?.margins || []).filter((m) => m.margin_pct != null);
  const free = (c?.margins || []).find((m) => m.id === "free");
  if (!rows.length) {
    note.textContent = `Shows once customers have used minutes in the last ${num(c?.days ?? 3)} days.`;
    t.replaceChildren(cap, el("tbody", {}, el("tr", {}, el("td", { class: "e" }, "No minutes used yet."))));
    return;
  }
  note.textContent = `If every customer used all their minutes at ${usd3(c.usd_per_min)}/min (last ${num(c.days)} days), before payment fees and tax.${c.enough_data ? "" : " Rough: little data so far."} Breaks even at ${rows.map((m) => `${usd3(m.break_even_usd_per_min)} (${m.name})`).join(", ")}.`;
  t.replaceChildren(cap,
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Plan"), el("th", { scope: "col", class: "n" }, "AI cost"),
      el("th", { scope: "col", class: "n" }, "You keep"))),
    el("tbody", {}, ...rows.map((m) => el("tr", {},
      el("th", { scope: "row" }, m.name, el("span", { class: "sub" }, ` ${usd(m.price_usd)} · ${num(m.minutes)} min`)),
      el("td", { class: "n" }, usd(m.api_usd)),
      el("td", { class: `n ${m.margin_usd < 0 ? "bad-v" : ""}` }, usd(m.margin_usd), el("span", { class: "sub" }, ` ${num(m.margin_pct)}%${m.margin_usd < 0 ? " · losing money" : ""}`)))),
    free ? el("tr", {}, el("th", { scope: "row" }, "Free", el("span", { class: "sub" }, ` ${num(free.minutes)} min, once`)), el("td", { class: "n" }, usd(free.api_usd)),
      el("td", { class: "n" }, el("span", { class: "sub" }, "per sign-up"))) : null));
}

// ---------------------------------------------------------------- OpenAI rate limits (admin_stats.openai_limits)
// One row per AI model: what the server may send at once right now (the shared limiter halves it on OpenAI's 429s and
// grows it back), what is in flight, and the last hour's 429s / time held back. Words, not colour, carry the state.
const dur = (s) => { s = Math.round(Number(s) || 0); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}` : `${num(s / 3600, 1)} h`; };
const LIMIT_STATE = { ok: "running freely", limited: "rate limited by OpenAI", at_ceiling: "at this server's cap" };
const ADVICE_CLASS = { ok: "ok", info: "info", warn: "" }; // .notice without a modifier is the gold "warning" one
const ADVICE_MARK = { ok: "✓ ", info: "ℹ ", warn: "⚠ " };

function renderLimits(o) {
  const t = $("#limits"), cap = t.caption, adv = $("#limits-advice");
  const rows = o?.models || [];
  adv.className = `notice limits-advice ${ADVICE_CLASS[o?.level] ?? ""}`;
  adv.textContent = o ? `${ADVICE_MARK[o.level] || ""}${o.advice}` : "Not available.";
  $("#limits-note").textContent = `Per AI model: how many requests this server may send at once right now, out of its cap of ${num(o?.ceiling ?? 32)} (OPENAI_MAX_CONCURRENCY). OpenAI's “slow down” answers (HTTP 429) halve it and it grows back by itself; “held back” is how long new requests waited because of them. WORKER_CONCURRENCY is ${num(o?.worker_concurrency)} (videos worked on at once). Counted since the server last started.`;
  if (!rows.length) {
    t.replaceChildren(cap, el("tbody", {}, el("tr", {}, el("td", { class: "e" }, "No OpenAI requests since the server last started."))));
    return;
  }
  t.replaceChildren(cap,
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Model"), el("th", { scope: "col", class: "n" }, "Allowed at once now"),
      el("th", { scope: "col", class: "n" }, "In flight"), el("th", { scope: "col", class: "n" }, "Rate limits (429), last hour"),
      el("th", { scope: "col", class: "n" }, "Held back, last hour"))),
    el("tbody", {}, ...rows.map((m) => el("tr", {},
      el("th", { scope: "row" }, m.model, el("span", { class: `sub ${m.status === "limited" ? "warn" : ""}` }, `${m.status === "limited" ? "⚠ " : ""}${LIMIT_STATE[m.status] || m.status} · ${num(m.requests)} requests`)),
      el("td", { class: "n" }, `${num(m.allowed_now)} of ${num(m.ceiling)}`, m.allowed_now < m.ceiling ? el("span", { class: "sub" }, "cut by rate limits") : null),
      el("td", { class: "n" }, num(m.in_flight), el("span", { class: "sub" }, `peak ${num(m.peak_1h)} in the hour`)),
      el("td", { class: `n ${m.throttled_1h ? "warn" : ""}` }, m.throttled_1h ? num(m.throttled_1h) : "none"),
      el("td", { class: `n ${m.paused_1h_s ? "warn" : ""}` }, m.paused_1h_s ? dur(m.paused_1h_s) : "none",
        m.paused_now_s ? el("span", { class: "sub" }, `paused now, ${dur(m.paused_now_s)} left`) : null)))));
}

// key/value table: the key is a row header so each value is read with its label
function setRows(sel, pairs) {
  const t = $(sel), cap = t.caption;
  t.replaceChildren(cap, el("thead", { class: "sr-only" }, el("tr", {}, el("th", { scope: "col" }, "Metric"), el("th", { scope: "col", class: "n" }, "Value"))),
    el("tbody", {}, ...pairs.map(([k, v]) => el("tr", {}, el("th", { scope: "row" }, k), el("td", { class: "n" }, v)))));
}

function renderSwitches(g, sw = {}) {
  const set = (id, on, effPaused, effId) => {
    const b = $(id);
    b.setAttribute("aria-checked", String(!!on));
    b.querySelector(".st").textContent = on ? "On" : "Off";
    $(effId).replaceChildren("Right now: ", el("b", { class: effPaused ? "paused" : "" }, effPaused ? "⏸ paused" : "▶ running"),
      effPaused && !on ? " (by an override below)" : "");
  };
  set("#tg-free", sw.pause_free, g.paused_free, "#eff-free");
  set("#tg-all", sw.pause_all, g.paused_all, "#eff-all");
  // economy mode: the switch shows the owner's own "on"; the line under it says what is really happening and why
  const e = g.economy || {}, b = $("#tg-eco"), models = stats?.costs?.models || {};
  b.setAttribute("aria-checked", String(!!sw.economy));
  b.querySelector(".st").textContent = sw.economy ? "On" : "Off";
  $("#eff-eco").replaceChildren("Right now: ", el("b", { class: e.on ? "on" : "" }, e.on ? "on" : "off"),
    ` · chat written by ${models.chat || (e.on ? e.chat_model : "the normal model")}`,
    e.on && !sw.economy ? ` · why: ${e.reason}` : "");
  if (stats?.costs?.economy_saving) $("#desc-eco").textContent = `New chats written by ${e.chat_model || "a smaller model"}${e.vision_model ? ` (vision ${e.vision_model})` : ""}: ${stats.costs.economy_saving}, noticeably plainer.`;
  const why = [];
  if (sw.env_pause_all) why.push("PAUSE_ALL env var is set");
  if (sw.env_pause_free) why.push("PAUSE_FREE env var is set");
  if (g.daily_cap_usd > 0 && g.spent_today_usd >= g.daily_cap_usd) why.push("today's spend cap is reached (until midnight UTC)");
  else if (g.daily_cap_usd > 0 && g.paused_free && !sw.pause_free && !sw.env_pause_free) why.push("free tier paused by the spend cap fraction");
  const eco = { on: " ECONOMY=on forces economy mode on.", auto: " ECONOMY=auto turns economy mode on by itself while the cost alarm is over, and off again below 80% of it." }[sw.env_economy] || "";
  $("#sw-note").textContent = (why.length ? `⚠ Also paused because: ${why.join("; ")}. Those override these switches.`
    : "Env vars (PAUSE_FREE / PAUSE_ALL) and the daily spend cap can also pause, and override these switches.") + eco;
}

// one-sentence text alternative for a sparkline: totals, today, peak day, week-over-week trend
function summarize(name, arr, days, f, agg) {
  if (!arr.length) return { short: "No data.", long: `${name}: no data for the last 30 days.` };
  const peak = Math.max(...arr), pi = arr.lastIndexOf(peak);
  const last7 = sum(arr.slice(-7)), prev7 = sum(arr.slice(-14, -7));
  let trend;
  if (!last7 && !prev7) trend = "flat at zero for two weeks";
  else if (!prev7) trend = `up from zero the week before`;
  else {
    const pct = Math.round(((last7 - prev7) / prev7) * 100);
    trend = pct === 0 ? "same as the week before" : `${pct > 0 ? "up" : "down"} ${Math.abs(pct)}% on the week before`;
  }
  const total = agg === "max" ? `peak ${f(peak)}` : `total ${f(sum(arr))}`;
  const arrow = !last7 && !prev7 ? "→" : last7 > prev7 ? "▲" : last7 < prev7 ? "▼" : "→";
  return {
    short: `${arrow} Last 7 days ${f(last7)}, ${trend}`,
    long: `${name}, last ${arr.length} days: ${total}; today ${f(arr.at(-1))}; ${peak ? `highest ${f(peak)} on ${dayName(days[pi])}` : "never above zero"}. Last 7 days ${f(last7)}, ${trend}.`,
  };
}

// inline SVG sparkline: area + line, last point marked; hover a point for its day/value. Decorative for assistive tech:
// the figure's description carries the summary sentence.
function sparkline(values, days, f) {
  const NS = "http://www.w3.org/2000/svg", W = 200, H = 44, pad = 3;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
  const n = values.length;
  if (!n) return svg;
  const max = Math.max(...values, 0) || 1;
  const x = (i) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v) => H - pad - (Math.max(0, v) / max) * (H - 2 * pad);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const area = document.createElementNS(NS, "path");
  area.setAttribute("d", `M0,${H} L${pts.join(" L")} L${W},${H} Z`);
  area.setAttribute("fill", "currentColor"); area.setAttribute("fill-opacity", ".16"); // the series' area colour (CSS color)
  const line = document.createElementNS(NS, "polyline");
  line.setAttribute("points", pts.join(" ")); line.setAttribute("fill", "none");
  line.setAttribute("stroke", "currentColor"); line.setAttribute("stroke-width", "1.6"); line.setAttribute("vector-effect", "non-scaling-stroke");
  svg.append(area, line);
  values.forEach((v, i) => { // hover targets (mouse only; the numbers are in the text summary)
    const r = document.createElementNS(NS, "rect");
    r.setAttribute("x", (x(i) - W / n / 2).toFixed(1)); r.setAttribute("y", "0");
    r.setAttribute("width", (W / n).toFixed(1)); r.setAttribute("height", String(H)); r.setAttribute("fill", "transparent");
    const t = document.createElementNS(NS, "title"); t.textContent = `${days[i] ? dayName(days[i]) : ""}: ${f(v)}`;
    r.append(t); svg.append(r);
  });
  return svg;
}
