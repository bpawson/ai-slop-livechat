// "Your chat goes live": the first time a job's chat finishes, Make doesn't leave you at 0:00 with an empty panel. It
// jumps to the best bit (the moment the engine rated highest, where chat is busiest and the plan lands something),
// plays it, and says so: a LIVE pill on the player and a small "Starting at the best bit" card with a way back to the
// start. A star stays on the timeline there. If the browser refuses autoplay, or you prefer reduced motion, the video
// waits at the moment with a Play button instead.
import { h, icon, fmtTime } from "./ui.js";
import { reducedMotion } from "./onboarding.js";

const LEAD_S = 3;  // start a little before the moment, so it lands

/** The best place to start, from chat.story.moments (t, s = salience, h = hype, q = a line you said, x = screen text)
 * and the plan, or null. A chat without a story still gets one from how busy chat is and the plan's beats. */
export function bestMoment(chat) {
  const dur = chat?.duration || 0, msgs = (chat?.messages || []).filter((m) => Number.isFinite(m.t)).map((m) => m.t).sort((a, b) => a - b);
  if (!dur || msgs.length < 4) return null;
  const plan = chat.plan || {}, beats = (plan.bits || []).flatMap((b) => (b.beats || []).map((x, k, all) => ({ ...x, bit: b.bit, pay: k > 0 && k === all.length - 1 })));
  let rows = (chat.story?.moments || []).filter((m) => Number.isFinite(m.t));
  if (!rows.length) { // no story (an older chat): every 4 s, scored by chat alone
    rows = []; for (let t = 2; t < dur; t += 4) rows.push({ t, s: 0, h: 0 });
  }
  const count = (a, b) => { let lo = 0, hi = msgs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (msgs[m] < a) lo = m + 1; else hi = m; } let n = 0; for (let i = lo; i < msgs.length && msgs[i] < b; i++) n++; return n; };
  let best = null;
  for (const m of rows) {
    if (m.t < Math.min(8, dur * 0.1) || m.t > dur - Math.min(10, dur * 0.15)) continue; // not the cold open, not the outro
    const n = count(m.t, m.t + 8);
    const beat = beats.filter((b) => Math.abs(b.t - m.t) <= 4).sort((a, b) => b.pay - a.pay)[0];
    const lore = (plan.lore || []).find((l) => Math.abs(l.t - m.t) <= 6);
    const bets = (plan.cast || []).filter((c) => { const e = c.bet ? (c.bet.settled_t ?? c.bet.resolve_t) : null; return e != null && Math.abs(e - m.t) <= 4; }).length;
    const score = 3 * (m.s || 0) + (m.h || 0) + n / 2 + (beat ? (beat.pay ? 5 : 4) : 0) + (lore ? 3 : 0) + (m.q ? 2 : 0) + 2 * bets;
    if (!best || score > best.score) best = { t: m.t, score, n, quote: m.q || null, read: m.x || null, beat, lore, bets };
  }
  if (!best || best.n < 2) return null;
  const said = best.quote ? best.quote.split(/(?<=[.!?])\s+/).filter((x) => x.length > 6).slice(-2).join(" ") || best.quote : "";
  best.name = said ? `“${said}”` : best.lore ? best.lore.tag : best.read ? best.read.toLowerCase() : "chat's loudest moment";
  best.why = [fmtTime(best.t), `${best.n} messages in 8 s`, best.bets ? `${best.bets} bet${best.bets === 1 ? "" : "s"} settle` : "",
    best.beat ? `“${best.beat.bit}” ${best.beat.pay ? "pays off" : "lands"}` : ""].filter(Boolean).join(" · ");
  return best;
}

/**
 * Put the LIVE pill and the card on `player` and start at the best bit. `star(t)` marks it on the timeline.
 * Returns { best, remove } or null when there is no clear best bit (then nothing changes).
 */
export function goLive({ chat, label, player, video, star = () => {} }) {
  const best = bestMoment(chat);
  if (!best) return null;
  player.querySelector(".gl")?.remove();
  const start = Math.max(0, best.t - LEAD_S);
  const still = reducedMotion();
  const kicker = h("span.gl-k", {}, icon("star"), still ? "Ready at the best bit" : "Starting at the best bit");
  const play = h("button.btn.sm", { type: "button", hidden: true, onclick: () => { video.play().catch(() => {}); } }, icon("play"), "Play");
  const card = h("div.gl-card", { role: "status" }, kicker, h("b.gl-name", {}, best.name), h("span.gl-why", {}, best.why),
    h("span.gl-acts", {}, play,
      h("button.btn.sm", { type: "button", onclick: () => { video.currentTime = 0; if (!still) video.play().catch(() => {}); settle(true); } }, icon("refresh"), "From the start")));
  const pill = h("span.gl-pill", {}, h("i.gl-dot", { "aria-hidden": "true" }), h("b", {}, "Live"), h("span", {}, `your chat · ${label}`));
  const box = h("div.gl", {}, pill, card);
  if (!still) box.classList.add("gl-in");
  player.append(box);
  star(best.t);
  video.currentTime = start;
  const waitHere = () => { kicker.lastChild.textContent = "Ready at the best bit"; play.hidden = false; };
  if (still) waitHere(); // reduced motion: no entrance and no autoplay; the video waits at the moment
  else video.play().catch(waitHere); // the click on "Make the chat" usually counts as the gesture; if not, a Play button
  video.addEventListener("play", () => { play.hidden = true; }, { once: true });
  // the card has said its piece once the moment has played (or you take the player somewhere else)
  function settle(now = false) {
    if (!card.isConnected) return;
    video.removeEventListener("timeupdate", watch);
    box.classList.add("gl-settled");
    if (now || still) card.remove(); else { card.classList.add("gl-out"); setTimeout(() => card.remove(), 350); }
  }
  const watch = () => { if (video.currentTime > best.t + 10 || video.currentTime < start - 1) settle(); };
  const off = () => { if (box.classList.contains("gl-settled")) remove(); }; // the pill says LIVE only while it is
  video.addEventListener("timeupdate", watch);
  video.addEventListener("pause", off);
  video.addEventListener("ended", off);
  function remove() {
    video.removeEventListener("timeupdate", watch); video.removeEventListener("pause", off); video.removeEventListener("ended", off);
    box.remove();
  }
  return { best, remove, settle };
}
