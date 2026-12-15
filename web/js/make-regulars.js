// "Meet your regulars": under "Your chat is ready", the regulars the engine cast (chat.plan.cast) dealt out as cards:
// stance, catchphrase, rival or bestie, their bet with a Paid off / Busted / Never settled stamp, any turn, and how
// many lines they got. Tap a card: the player jumps to their bet. While the video plays, whoever is typing lights up.
// Outcomes and landing times are stored by the engine (slopchat/showrunner.py settle_bets); a chat made before that
// has right / resolve_t, which mean the same thing. A chat without a plan (engine v1) gets no sheet.
import { h, icon, fmtTime } from "./ui.js";
import { reducedMotion } from "./onboarding.js";
import { inkOn, initial } from "./make-think.js";

const ROLE = { mod: ["shield", "Moderator"], member: ["star", "Member"] };
const STAMP = { paid_off: ["check", "Paid off"], busted: ["close", "Busted"], never_settled: ["clock", "Never settled"] };
const TALK_S = 2.5; // a regular who typed in the last 2.5 s is "typing"

export function betOutcome(bet) {
  if (!bet) return null;
  if (STAMP[bet.outcome]) return bet.outcome;
  return bet.resolve_t == null || bet.right == null ? "never_settled" : bet.right ? "paid_off" : "busted";
}

/** The sheet for a chat, or null when it has no cast. `onJump(t, user)` seeks the player. */
export function castSheet(chat, { onJump, deal = true } = {}) {
  const plan = chat?.plan;
  const cast = (plan?.cast || []).filter((c) => c?.user);
  if (!cast.length) return null;
  const crowd = Object.fromEntries((chat.crowd || []).map((u) => [u.name, u]));
  const lines = {};
  for (const m of chat.messages || []) if (Number.isFinite(m.t)) (lines[m.user] ||= []).push(m.t);
  for (const ts of Object.values(lines)) ts.sort((a, b) => a - b);

  const cards = cast.map((c) => {
    const who = crowd[c.user] || {}, col = /^#[0-9a-f]{6}$/i.test(who.avatar || "") ? who.avatar : "#7a7d8a";
    const n = lines[c.user]?.length || 0, bet = c.bet || null, st = betOutcome(bet);
    const betT = bet ? (bet.said_t ?? bet.t) : null, endT = bet ? (bet.settled_t ?? bet.resolve_t) : null;
    const turnT = c.turn ? (c.turn.said_t ?? c.turn.t) : null;
    const jumpT = betT ?? lines[c.user]?.[0] ?? 0;
    const role = ROLE[who.role];
    // The button's name is its own text, in the order you see it (WCAG 2.5.3, label in name): screen readers get
    // pauses (", " / ". ") and the extras that have no visible word (role, what pressing does) at the very end.
    const sep = (t = ", ") => h("span.sr-only", {}, t);
    const btn = h("button.cs-card", { type: "button", style: { "--ava": col, "--ink": inkOn(col) }, "data-user": c.user,
      onclick: () => { mark(btn); onJump?.(jumpT, c.user); } },
    h("span.cs-band", {},
      h("span.cs-ava", { "aria-hidden": "true", "data-i": initial(c.user) }, h("i.cs-talk")),
      h("span.cs-id", {}, h("b.cs-name", {}, c.user), sep(), h("span.cs-stance", {}, c.stance || "regular")),
      role ? h("span.cs-role", { title: role[1], "aria-hidden": "true" }, icon(role[0])) : null),
    h("span.cs-body", {},
      c.catchphrase ? [sep(". "), h("span.cs-catch", {}, `“${c.catchphrase}”`)] : null,
      c.pal ? [sep(". "), h("span.cs-pal", { "data-type": c.pal_type === "bestie" ? "bestie" : "rival" }, icon(c.pal_type === "bestie" ? "heart" : "zap"),
        `${c.pal_type === "bestie" ? "bestie" : "rival"} of `, h("b", {}, c.pal))] : null,
      bet ? [sep(". "), h("span.cs-bet", { "data-st": st },
        h("span.cs-bet-h", {}, h("em", {}, "Bet"), sep(" "), h("small", {}, fmtTime(betT)), sep(": ")),
        h("span.cs-bet-t", {}, bet.text), sep(". "),
        h("span.cs-stamp", {}, icon(STAMP[st][0]), STAMP[st][1], st !== "never_settled" && endT != null ? [sep(" "), h("small", {}, fmtTime(endT))] : null))] : null,
      c.turn ? [sep(". "), h("span.cs-turn", {}, icon("refresh"), "turns ", h("b", {}, c.turn.to), sep(" "), h("small", {}, fmtTime(turnT)))] : null,
      sep(". "),
      h("span.cs-foot", {}, h("span", {}, `${n} line${n === 1 ? "" : "s"}`), sep(". "), h("span.cs-go", {}, icon("play"), fmtTime(jumpT))),
      sep(`.${role ? ` ${role[1]}.` : ""} Press to jump there.`)));
    return h("li", {}, btn);
  });
  const nBits = plan.bits?.length || 0, nLore = plan.lore?.length || 0;
  const sec = h("section.cast-sheet", { "aria-labelledby": "cs-title" },
    h("div.cs-head", {}, h("h3", { id: "cs-title" }, "Your regulars"),
      h("p.small.muted", {}, `${cast.length === 1 ? "1 person" : `${cast.length} people`} cast before a single line was written`,
        nBits || nLore ? `, with ${nBits} running bit${nBits === 1 ? "" : "s"} and ${nLore} lore moment${nLore === 1 ? "" : "s"} between them` : "",
        ". Tap one to watch their bet.")),
    h("ul.cs-grid", { role: "list" }, cards));
  function mark(btn) { sec.querySelectorAll(".cs-card.is-on").forEach((x) => x.classList.remove("is-on")); btn.classList.add("is-on"); }
  // whoever typed in the last 2.5 s lights up (one binary search per card)
  const btns = [...sec.querySelectorAll(".cs-card")];
  sec.tick = (t, playing = true) => {
    for (const b of btns) {
      const ts = lines[b.dataset.user] || [];
      let lo = 0, hi = ts.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) lo = mid + 1; else hi = mid; }
      b.classList.toggle("is-talking", playing && lo > 0 && t - ts[lo - 1] < TALK_S);
    }
  };
  if (deal && !reducedMotion()) sec.classList.add("cs-deal");
  return sec;
}
