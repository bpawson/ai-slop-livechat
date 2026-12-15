// Referral card for the Account page: the user's link, what it pays, and how it's going.
//   import { mountReferralCard } from "./referral.js";
//   mountReferralCard(document.querySelector("#referrals"), { load: api.referrals });   // any empty element
// `load` is optional (api.js's call, which has a demo mock); without it the card fetches /api/referrals itself.
// GET /api/referrals -> {code, link, enabled, reward: {referrer_minutes, referee_minutes, valid_days, monthly_cap},
//                        stats: {signed_up, pending, rewarded, blocked, minutes_earned, rewards_left_this_month}, referred}

import { icon, illustration, iconTile } from "./visual.js";

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (k in e && typeof v !== "string") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
}

export async function mountReferralCard(root, { load = null } = {}) {
  if (!root) return;
  let d;
  try {
    if (load) d = await load();
    else {
      const res = await fetch("/api/referrals", { credentials: "same-origin" });
      if (!res.ok) { root.hidden = true; return; }
      d = await res.json();
    }
  } catch { root.hidden = true; return; }
  if (!d.enabled) { root.hidden = true; return; }
  const r = d.reward, s = d.stats;
  const link = el("input", { type: "text", readOnly: true, value: d.link, "aria-label": "Your referral link", onfocus: (e) => e.target.select() });
  const copy = el("button", { class: "btn sm", type: "button", "aria-label": "Copy your referral link", onclick: async (e) => {
    const b = e.currentTarget;
    try { await navigator.clipboard.writeText(d.link); b.lastChild.textContent = "Copied"; status.textContent = "Referral link copied."; setTimeout(() => { b.lastChild.textContent = "Copy"; }, 2500); }
    catch { link.focus(); link.select(); status.textContent = "Couldn't copy automatically: the link is selected, press Ctrl+C (or Cmd+C)."; }
  } }, icon("copy"), el("span", {}, "Copy"));
  const status = el("span", { class: "sr-only", role: "status" });
  const reward = (ico, value, label) => el("li", { class: "stat-chip" }, iconTile(ico), el("div", {}, el("b", {}, value), el("span", {}, label)));
  const stat = (n, label) => el("li", {}, el("b", {}, String(n)), label);
  root.replaceChildren(el("section", { class: "card area-real", "aria-labelledby": "ref-h" },
    el("div", { class: "ref-card" },
      el("div", {},
        el("div", { class: "acct-card-head" }, iconTile("heart"), el("h2", { id: "ref-h" }, "Invite creators, get minutes")),
        el("ul", { class: "stat-chips ref-rewards", "aria-label": "Rewards per creator who pays" },
          reward("coins", `+${r.referrer_minutes} min`, "for you"), reward("users", `+${r.referee_minutes} min`, "for them")),
        el("p", { class: "small muted" }, `Paid when they make their first payment. Bonus minutes last ${Math.round(r.valid_days / 30)} months; up to ${r.monthly_cap} rewards a month.`),
        el("div", { class: "ref-link" }, link, copy, status),
        el("ul", { class: "ref-stats", "aria-label": "How your invites are going" },
          stat(s.signed_up, "signed up"), stat(s.pending, "waiting to pay"), stat(s.rewarded, "rewarded"), stat(s.minutes_earned, "min earned"),
          s.rewards_left_this_month === 0 ? el("li", {}, icon("info"), "monthly cap reached") : null)),
      illustration("real-viewers", { decorative: true }))));
}
