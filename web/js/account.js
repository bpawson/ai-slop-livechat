// Account (/account/): the one home for plan & minutes, billing (upgrade, top-up, portal), usage history, published
// watch pages, referrals, data export, delete account and sign out. Each card has an anchor: #plan #usage #pages
// #referrals #data #signin #delete (Community's old #usage links land on #usage).
// Also where Stripe sends people back after checkout (/account?checkout=success) and from the billing portal.
import { api, ApiError, DEMO } from "./api.js";
import { editorApi } from "./api-editor.js";
import { publishApi } from "./publish.js";
import { mountReferralCard } from "./referral.js";
import { guardEmailForms, setFieldError } from "./form-errors.js";
import { showModal, icon, illustration, statChip, copyButton, confirmDialog, announce, slopTyping, emptyState } from "./ui.js";
import { $, h, toast, toastError, renderHeader, getMe, signInForm, footer, fmtDate, fmtMin, startCheckout, openPortal,
  PLAN_NAMES, setAccount, logout } from "./ui.js";

const qs = new URLSearchParams(location.search);
let ME = null;

const REASONS = {
  reserve: "Video reserved", settle: "Video analysed", settle_extra: "Length adjustment (measured audio)",
  settle_refund: "Length adjustment refund", refund_cancelled: "Refund: upload cancelled", refund_failed: "Refund: job failed",
  refund_expired: "Refund: upload expired", refund: "Refund", extra_generation: "Extra crowd / restyle",
  "grant:free": "Free minutes", "grant:plan": "Plan minutes", "grant:plan_upgrade": "Plan upgrade minutes",
  "grant:topup": "Top-up", "grant:admin": "Bonus minutes", "grant:bonus": "Referral bonus", expire: "Minutes expired", refund_revoke: "Refunded purchase",
};
const reason = (r) => REASONS[r] || (r.startsWith("forfeit") ? "Minutes forfeited" : r.startsWith("grant:") ? "Minutes added" : r.replace(/[_:]/g, " "));
const day = (ts) => ts ? new Date(ts * 1000).toLocaleDateString(undefined, { dateStyle: "medium" }) : "";
const STATUS = { active: "Active", trialing: "Trial", past_due: "Payment failed", canceled: "Cancelled", incomplete: "Payment pending", unpaid: "Unpaid" };

// API calls that api.js doesn't have yet (same conventions: same-origin cookie, {detail} errors)
async function call(method, path, json) {
  const init = { method, credentials: "same-origin", headers: {} };
  if (json !== undefined) { init.body = JSON.stringify(json); init.headers["Content-Type"] = "application/json"; }
  let res;
  try { res = await fetch(path, init); } catch { throw new ApiError(0, "network"); }
  if (!res.ok) {
    let d = null;
    try { d = await res.json(); } catch { /* not json */ }
    throw new ApiError(res.status, typeof d?.detail === "string" ? d.detail : `Request failed (${res.status})`, d);
  }
  return res;
}

boot().catch(toastError);

async function boot() {
  let me = null;
  try { me = await getMe(); } catch (e) { toastError(e); }
  renderHeader({ active: "account", me });
  document.body.append(footer());
  $("#acct-loading").hidden = true;
  if (!me) {
    $("#gate").hidden = false;
    guardEmailForms($("#gate"));
    $("#gate").append(h("div.acct-gate", {},
      illustration("mascot-wave", { decorative: true, eager: true, float: true }),
      h("h1", { style: { fontSize: "clamp(1.8rem, 4vw, 2.4rem)", margin: "0 0 8px" } }, "Your account"),
      h("p.muted", { style: { margin: "0 0 18px" } }, "Sign in to see your plan, minutes and usage."),
      signInForm({ next: "/account/" + location.search + location.hash, title: "Sign in to your account", compact: true }),
      h("p.small.muted", { style: { marginTop: "16px" } }, "New here? ", h("a", { href: "/start/" }, "Easy setup"), " creates your account.")));
    return;
  }
  ME = me;
  $("#acct").hidden = false;
  wire();
  render(me);
  checkoutReturn();
  await Promise.all([
    loadUsage(),
    loadPages(),
    mountReferralCard($("#referrals"), { load: api.referrals }).then(() => { $("#toc-referrals").hidden = $("#referrals").hidden || !$("#referrals").children.length; }),
  ]);
  jumpToHash();
}

// The cards render after the page loads, so the browser's own #anchor jump misses them: do it once they're in.
function jumpToHash() {
  const id = location.hash.slice(1);
  const sec = id && document.getElementById(id);
  if (!sec || sec.hidden || !$("#acct").contains(sec)) return;
  const head = sec.querySelector("h2");
  sec.scrollIntoView({ block: "start", behavior: "instant" });
  if (head) { head.tabIndex = -1; head.focus({ preventScroll: true }); }
}

function flash(msg, kind = "ok") { const f = $("#flash"); f.className = `notice ${kind}`; f.textContent = msg; f.hidden = false; }

async function checkoutReturn() {
  if (qs.get("portal") === "demo") { flash("Demo mode: this is where the Stripe billing portal would open.", "brand"); history.replaceState(null, "", location.pathname + location.hash); }
  if (qs.get("checkout") !== "success") return;
  flash("Payment received. Your minutes arrive in a few seconds…");
  const before = ME.balance?.total_minutes ?? 0, plan = ME.plan;
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const me = await api.me();
      if ((me.balance?.total_minutes ?? 0) > before || me.plan !== plan) {
        ME = me; setAccount(me); render(me); loadUsage();
        flash(`You're on ${PLAN_NAMES[me.plan] || me.plan} with ${fmtMin(me.balance.total_minutes)} minutes. Go make some slop.`);
        history.replaceState(null, "", location.pathname + location.hash);
        return;
      }
    } catch { /* keep polling */ }
  }
  flash("Payment received. If your minutes don't show up within a minute, refresh this page or contact support.", "brand");
}

function render(me) {
  const L = me.limits || {}, sub = me.subscription || {}, b = me.balance || {};
  $("#acct-sub").textContent = me.user?.email || "";
  $("#acct-initial").textContent = ((me.user?.email || "?").trim()[0] || "?").toUpperCase();

  const status = sub.status ? (STATUS[sub.status] || sub.status) : null;
  const renew = sub.current_period_end && me.plan !== "free" ? `${sub.status === "canceled" ? "Ends" : "Renews"} ${day(sub.current_period_end)}` : null;
  const buckets = (b.buckets || []).filter((x) => x.remaining_minutes > 0);
  const btns = [];
  if (me.plan === "free") {
    btns.push(h("button.btn.primary", { type: "button", onclick: (e) => startCheckout("creator", e.currentTarget) }, "Upgrade to Creator · $9/mo"),
      h("a.btn", { href: "/pricing.html" }, "Compare plans"));
  }
  if (L.can_buy_topup) btns.push(h("button.btn.lime", { type: "button", onclick: (e) => startCheckout("topup", e.currentTarget) }, "Buy 150 min · $10"));
  if (sub.has_billing_account) btns.push(h("button.btn", { type: "button", onclick: (e) => openPortal(e.currentTarget) }, "Manage billing & invoices"));
  if (me.plan !== "free") btns.push(h("a.btn.ghost", { href: "/pricing.html" }, "Compare plans"));

  const total = b.total_minutes ?? 0;
  const cap = Math.max(total, L.monthly_minutes || L.one_time_minutes || total || 1);
  const ring = h("div.mins-ring", {}, h("div", {}, h("b", {}, fmtMin(total)), h("span", {}, "video-minutes", h("br"), "left")));
  ring.style.setProperty("--p", String(Math.round(Math.min(100, (total / cap) * 100))));
  const chips = h("ul.stat-chips", { "aria-label": "Your plan's limits" },
    h("li", {}, statChip({ icon: "video", value: `${L.max_video_minutes ?? "?"} min`, label: "longest video", area: "export" })),
    h("li", {}, statChip({ icon: "download", value: (L.export || "720p30").replace("2160p", "4K "), label: L.green_screen ? "export + green-screen" : "export", area: "export" })),
    h("li", {}, statChip({ icon: "users", value: L.real_comments === "unlimited" ? "∞" : String(L.real_comments ?? 10), label: L.real_comments === "unlimited" ? "real ✅ comments (unlimited)" : "real ✅ per chat", area: "real" })));
  $("#plan-body").replaceChildren(...[
    h("div.mins-card", {}, ring, h("div.mins-side", {}, chips)),
    sub.status === "past_due" ? h("p.notice.bad", {}, "Your last payment failed. Update your card in billing so your plan keeps running.") : null,
    me.service?.paused ? h("p.notice", {}, "New jobs are paused for a moment. Previews and exports still work.") : null,
    buckets.length ? h("ul.buckets", {}, buckets.map((x) => h("li", {},
      h("span", {}, `${{ free: "Free", plan: "Plan", topup: "Top-up", admin: "Bonus", bonus: "Referral bonus" }[x.kind] || x.kind} minutes`),
      h("b", {}, fmtMin(x.remaining_minutes)),
      h("span.faint", {}, x.expires_at ? `until ${day(x.expires_at)}` : "no expiry")))) : null,
    h("dl.kv", {},
      h("dt", {}, "Plan"), h("dd", {}, `${PLAN_NAMES[me.plan] || me.plan}${status ? ` · ${status}` : ""}${renew ? ` · ${renew}` : ""}`),
    ),
    h("p.small.muted", {}, "One video-minute covers analysing a minute of video plus its first ",
      String(L.included_generations ?? 2), " crowds. ", h("a", { href: "/help/#minutes" }, "How minutes work")),
    h("div.row.acct-plan-acts", {}, btns)].filter(Boolean));

  $("#signin-kv").replaceChildren(
    h("dt", {}, "Email"), h("dd", {}, me.user?.email || ""),
    h("dt", {}, "Member since"), h("dd", {}, day(me.user?.created_at)));
  $("#delete-email-hint").textContent = me.user?.email || "";
}

async function loadUsage() {
  try {
    const u = await api.usage();
    $("#usage-30d").textContent = `${fmtMin(u.used_minutes_30d)} min used in the last 30 days`;
    $("#ledger").replaceChildren(
      h("thead", {}, h("tr", {}, ["When", "What", "Minutes", "Video"].map((x) => h("th", { scope: "col" }, x)))),
      h("tbody", {}, u.ledger.length ? u.ledger.map((l) => h("tr", {},
        h("td.small", {}, fmtDate(l.at)), h("td", {}, reason(l.reason)),
        h("td.mono", { class: l.minutes < 0 ? "neg" : "pos" }, `${l.minutes > 0 ? "+" : ""}${l.minutes}`),
        h("td.small", {}, l.job_id ? h("a", { href: `/app.html?job=${encodeURIComponent(l.job_id)}` }, l.job_id.slice(0, 8)) : ""))) :
        h("tr", {}, h("td", { colspan: 4 }, "Nothing yet. Your first video will show up here."))));
  } catch (e) { toastError(e); }
}

// Published watch pages (/w/{slug}): GET /api/published. Hidden on a server without watch pages.
async function loadPages() {
  const body = $("#pages-body");
  body.replaceChildren(slopTyping("Loading your watch pages…"));
  let r;
  try { r = await editorApi.published(); } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 405)) { $("#pages").hidden = true; $("#toc-pages").hidden = true; return; }
    const why = e instanceof ApiError ? e.friendly : String(e?.message || e);
    body.replaceChildren(emptyState({ face: "could-not-load", title: "Couldn't load your watch pages", body: why,
      action: h("button.btn.sm", { type: "button", onclick: loadPages }, "Try again") }));
    announce(`Couldn't load your watch pages. ${why}`, "assertive");
    return;
  }
  const pages = (r.pages || []).slice().sort((a, b) => (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0));
  $("#pages-used").textContent = r.limit === "unlimited" ? `${pages.length} live` : `${r.used ?? pages.length} of ${r.limit} live`;
  if (!pages.length) {
    body.replaceChildren(emptyState({ face: "nothing-yet", title: "No watch pages yet", body: "Make a chat, then press Publish next to it.",
      action: h("a.btn.sm", { href: "/app.html" }, icon("sparkle"), "Open Make") }));
    return;
  }
  body.replaceChildren(h("ul.acct-pages", { "aria-label": "Your watch pages" }, pages.map((p) => {
    const url = p.url || new URL(p.path || `/w/${p.slug}`, location.origin).href;
    const name = p.title || "Untitled watch page";
    return h("li.acct-page", {},
      h("div", {}, h("b", {}, name),
        h("span.mono.muted", {}, url.replace(/^https?:\/\//, "")),
        h("span.small.muted", {}, ` · ${p.message_count ?? 0} messages · updated ${fmtDate(p.updated_at || p.created_at)}`)),
      h("div.acct-page-acts", {},
        h("a.btn.sm", { href: url, target: "_blank", rel: "noopener" }, icon("external"), "Open", h("span.sr-only", {}, ` ${name} (new tab)`)),
        copyButton(() => url, { label: "Copy link", className: "btn sm", ariaLabel: `Copy link to ${name}` }), // starts with the visible words
        p.job_id ? h("a.btn.sm.ghost", { href: `/app.html?job=${encodeURIComponent(p.job_id)}` }, "Edit in Make", h("span.sr-only", {}, `: ${name}`)) : null,
        h("button.btn.sm.ghost.danger", { type: "button", onclick: (e) => unpublish(p, name, e.currentTarget) }, "Unpublish", h("span.sr-only", {}, ` ${name}`))));
  })));
}

async function unpublish(p, name, btn) {
  const ok = await confirmDialog(`The link stops working for everyone right away. The chat in Make isn't affected, and you can publish it again later.`,
    { title: `Unpublish “${name}”?`, confirmLabel: "Unpublish", cancelLabel: "Keep it", danger: true });
  if (!ok) return;
  if (DEMO) { toast("Demo mode: nothing is published, so there's nothing to take down.", "warn"); return; }
  btn.disabled = true;
  try { await publishApi.unpublish(p.slug); toast("Unpublished."); announce("Watch page unpublished."); await loadPages(); $("#h-pages").tabIndex = -1; $("#h-pages").focus(); }
  catch (e) { toast(e?.message || String(e), "error"); btn.disabled = false; }
}

async function exportData(btn) {
  if (btn) btn.disabled = true;
  try {
    let blob, name = `ai-slop-livechat-export-${new Date().toISOString().slice(0, 10)}.json`;
    if (DEMO) {
      const [me, usage] = await Promise.all([api.me(), api.usage()]);
      blob = new Blob([JSON.stringify({ format: "ai-slop-livechat-export/1", demo: true, account: me.user, minutes: usage.balance, ledger: usage.ledger }, null, 2)], { type: "application/json" });
    } else {
      const res = await call("GET", "/api/account/export");
      const m = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") || "");
      if (m) name = m[1];
      blob = await res.blob();
    }
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: name, hidden: true });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast("Your data is downloading.");
  } catch (e) { toastError(e); } finally { if (btn) btn.disabled = false; }
}

function wire() {
  $("#signout").addEventListener("click", logout);
  $("#export").addEventListener("click", (e) => exportData(e.currentTarget));
  $("#delete-export").addEventListener("click", (e) => exportData(e.currentTarget));
  const dlg = $("#delete-dlg"), input = $("#delete-email"), go = $("#delete-go"), err = $("#delete-error");
  // The button stays enabled (a disabled button can't say why); submitting checks the email and explains inline.
  const matches = () => input.value.trim().toLowerCase() === (ME.user?.email || "").toLowerCase();
  $("#delete-open").addEventListener("click", () => { input.value = ""; err.hidden = true; setFieldError(input, ""); showModal(dlg, input); });
  input.addEventListener("input", () => { if (input.getAttribute("aria-invalid") === "true" && matches()) setFieldError(input, ""); });
  dlg.addEventListener("close", () => { if (!dlg.contains(document.activeElement) && document.activeElement !== document.body) return; $("#delete-open").focus(); });
  // Enter in the field means "delete" (the form's first submit button is the ✕, which would just close it)
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#delete-form").requestSubmit(go); } });
  $("#delete-form").addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "delete") return; // cancel / close buttons
    e.preventDefault();
    if (!matches()) {
      setFieldError(input, input.value.trim() ? "That doesn't match your account email. Type it exactly as shown above." : "Type your account email to confirm.");
      input.focus();
      return;
    }
    go.disabled = true; go.textContent = "Deleting…"; err.hidden = true;
    try {
      if (DEMO) { dlg.close(); toast("Demo mode: there's no real account to delete.", "warn"); return; }
      await call("POST", "/api/account/delete", { email: input.value.trim() });
      location.replace("/login.html?deleted=1");
    } catch (ex) {
      err.textContent = ex instanceof ApiError ? ex.friendly : String(ex); err.hidden = false;
    } finally { go.textContent = "Delete my account"; go.disabled = false; }
  });
}
