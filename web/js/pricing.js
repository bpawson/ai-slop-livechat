import { api, PUBLIC_PLANS, ApiError } from "./api.js";
import { $, h, renderHeader, getMe, startCheckout, openPortal, footer, toast, setAccount, icon } from "./ui.js";
import { cubeTurns } from "./scroll-cube.js";

// the plans turn into the fine print like two faces of a cube (data-turn="cube" on .pr-fine; css/app.css SCROLL
// MOMENTS). Nothing to measure, so it goes in at once; with reduced motion it adds nothing.
cubeTurns();

const qs = new URLSearchParams(location.search);
const YES = Symbol("included"), NO = Symbol("not included"); // compare-table cells: a mark plus words for screen readers

// each plan's colour + icon (the same on the landing page's plan cards)
const LOOK = {
  free: { area: "export", icon: "play" },
  creator: { area: "ai", icon: "star" },
  pro: { area: "look", icon: "zap" },
};

const fmtLen = (min) => (min >= 120 && min % 60 === 0 ? `${min / 60} hours` : `${min} min`);
// crowd preset ids -> names (slopchat/styles); the compare table names the crowds a plan limits you to
const CROWD_NAMES = { brainrot: "Brain-rot", dynamic: "Dynamic", cynical: "Cynical", devotional: "Devotional", wholesome: "Wholesome", sportscaster: "Sports-caster", backseat: "Backseat Pros", studyhall: "Study Hall" };
// "720p30" -> "720p, 30 fps", "2160p60" -> "4K, 60 fps"
const fmtExport = (q) => q.replace(/^(\d+)p(\d+)$/, (_, h, f) => `${h === "2160" ? "4K" : `${h}p`}, ${f} fps`);

// the 3-4 things that tell the plans apart; everything else is in the comparison table
function highlights(p) {
  const crowds = p.presets === "all" ? "All crowds" : `${p.presets.length} crowds`;
  const custom = p.custom_styles === "unlimited" ? "unlimited custom crowds" : p.custom_styles ? `${p.custom_styles} custom crowds` : null;
  const out = [`Videos up to ${fmtLen(p.max_video_minutes)}`, custom ? `${crowds} + ${custom}` : crowds,
    `${p.export.replace(/p(\d+)$/, "p $1 fps").replace("2160p", "4K")}${p.green_screen ? " + green-screen" : " export"}`];
  if (p.integrations?.includes("discord")) out.push("Discord, YouTube & webhook comments");
  else out.push(`${p.published_pages || 1} watch-with-chat page`);
  if (p.priority) out.push("Priority queue");
  return out;
}

async function main() {
  let me = null;
  try { me = await getMe(); } catch { /* signed out / offline */ }
  renderHeader({ active: "pricing.html", me });
  if (!me) setAccount(null);
  let cat;
  try { cat = await api.plans(); } catch { cat = { plans: Object.values(PUBLIC_PLANS), topup: { minutes: 150, price_usd: 10, valid_days: 365 } }; }

  if (cat.included_generations) { $("#faq-included").textContent = String(cat.included_generations); $("#hero-included").textContent = String(cat.included_generations); }
  if (cat.extra_generation_factor) $("#faq-extra").textContent = fraction(cat.extra_generation_factor);

  const n = $("#notice");
  if (qs.get("checkout") === "cancelled") { n.hidden = false; n.textContent = "Checkout cancelled. Nothing was charged."; }
  if (qs.get("checkout") === "demo") { n.hidden = false; n.className = "notice ok"; n.textContent = `Demo mode: this is where Stripe Checkout would open for “${qs.get("price")}”.`; }

  const cur = me?.plan;
  $("#plans").replaceChildren(...cat.plans.map((p) => {
    const featured = p.id === "creator";
    const look = LOOK[p.id] || LOOK.free;
    let cta;
    if (p.id === "free") cta = h("a.btn.lg.block.cta", { href: cur ? "/app.html" : "/start/" }, cur ? "Open the app" : "Start free");
    else if (cur === p.id) cta = h("button.btn.lg.block.cta", { type: "button", onclick: (e) => openPortal(e.currentTarget) }, "Your plan · manage");
    else if (cur && cur !== "free") cta = h("button.btn.lg.block.cta", { type: "button", onclick: (e) => openPortal(e.currentTarget) }, `Switch to ${p.name}`);
    else cta = h(`button.btn.lg.block.cta${featured ? ".primary" : ""}`, { type: "button", onclick: (e) => buy(p.id, e.currentTarget, me) }, `Get ${p.name}`);
    const mins = p.one_time_minutes ? `${p.one_time_minutes} minutes, once` : `${p.monthly_minutes} minutes a month`;
    return h(`article.plan-card.area-${look.area}${featured ? ".featured" : ""}`, { "aria-labelledby": `plan-${p.id}` },
      cur === p.id ? h("span.badge.gold.plan-ribbon", {}, icon("check"), "Your plan")
        : featured ? h("span.badge.brand.plan-ribbon", {}, "Most creators") : null,
      h("div.plan-top", {}, h("span.icon-tile", {}, icon(look.icon)),
        h("div", {}, h("h2", { id: `plan-${p.id}` }, p.name))),
      h("div.plan-price", {}, p.price_usd ? `$${p.price_usd}` : "$0", h("small", {}, p.price_usd ? "/ month" : "forever")),
      h("span.plan-mins", {}, icon("coins"), mins),
      h("ul.plan-feats", { "aria-label": `${p.name} includes` }, highlights(p).map((t) => h("li", {}, icon("check"), t))),
      cta);
  }));

  const t = cat.topup;
  const canTop = me?.limits?.can_buy_topup;
  $("#topup").replaceChildren(
    h("span.icon-tile", {}, icon("plus")),
    h("div", {}, h("h2", {}, `Top-up: ${t.minutes} minutes for $${t.price_usd}`),
      h("p", {}, `Creator and Pro. Valid ${Math.round(t.valid_days / 30)} months, used after your monthly minutes.`)),
    canTop ? h("button.btn.lime", { type: "button", onclick: (e) => startCheckout("topup", e.currentTarget) }, `Buy ${t.minutes} min`)
      : h("span.badge.tint", {}, icon("lock"), "Subscribers only"));

  const P = cat.plans;
  const rows = [
    ["Price", (p) => p.price_usd ? `$${p.price_usd}/mo` : "Free"],
    ["Minutes", (p) => p.one_time_minutes ? `${p.one_time_minutes} once` : `${p.monthly_minutes}/mo`],
    ["Max video length", (p) => fmtLen(p.max_video_minutes)],
    ["Crowd styles", (p) => p.presets === "all" ? `All ${Object.keys(CROWD_NAMES).length}` : `${p.presets.length}: ${p.presets.map((id) => CROWD_NAMES[id] || id).join(", ")}`],
    ["Custom styles", (p) => p.custom_styles === "unlimited" ? "Unlimited" : p.custom_styles || NO],
    ["Export quality", (p) => fmtExport(p.export)],
    ["Green-screen export", (p) => p.green_screen ? YES : NO],
    ["Real ✅ comments per chat", (p) => p.real_comments === "unlimited" ? "Unlimited" : p.real_comments ?? YES],
    ["Comment sources", (p) => p.integrations ? (p.integrations.includes("discord") ? "Drop page, paste, Discord, YouTube, webhook" : "Drop page, paste/CSV") : "Drop page"],
    ["Watch-with-chat pages", (p) => p.published_pages === "unlimited" ? "Unlimited" : p.published_pages ?? NO],
    ["Jobs at once", (p) => p.concurrent_jobs],
    ["Priority queue", (p) => p.priority ? YES : NO],
    ["AI SLOP LIVECHAT label", (p) => p.label_large ? "Large" : "Compact"],
  ];
  const cell = (v) => v === YES ? h("span.yes", {}, icon("check"), h("span.sr-only", {}, "Included"))
    : v === NO ? h("span.no", {}, icon("minus"), h("span.sr-only", {}, "Not included")) : String(v);
  $("#compare").replaceChildren(
    h("caption.sr-only", {}, `Plans compared feature by feature: ${P.map((p) => p.name).join(", ")}`),
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Feature"), P.map((p) => h("th", { scope: "col" }, p.name)))),
    h("tbody", {}, rows.map(([label, f]) => h("tr", {}, h("th", { scope: "row" }, label), P.map((p) => h("td", {}, cell(f(p))))))));
  // #compare (old links) opens the table
  const openCompare = () => { if (location.hash === "#compare" || location.hash === "#compare-details") $("#compare-details").open = true; };
  openCompare(); addEventListener("hashchange", openCompare);

  document.body.append(footer());

  // came back from sign-in with ?buy=creator
  const want = qs.get("buy");
  if (want && me && me.plan === "free" && ["creator", "pro"].includes(want)) startCheckout(want);
}

// 0.25 -> "a quarter", 0.2 -> "a fifth", else "35%"
function fraction(f) {
  const names = { 0.5: "half", 0.25: "a quarter", 0.2: "a fifth", 0.1: "a tenth" };
  return names[f] || `${Math.round(f * 100)}%`;
}

function buy(price, btn, me) {
  if (!me) { location.href = "login.html?next=" + encodeURIComponent(`/pricing.html?buy=${price}`); return; }
  startCheckout(price, btn);
}

main().catch((e) => toast(e instanceof ApiError ? e.friendly : e.message, "error"));
