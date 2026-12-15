// "Watch it think": Make's progress while a chat is made. Six steps on one rail; the running step opens a dark
// monitor where what the AI just found pops in (your snapshots, the lines you said, the text it read off the screen,
// the story, the regulars and running jokes it cast, the newest lines), and a finished step shrinks to a one-line
// receipt with a tiny picture. Snapshots are the frames this device already extracted; the rest comes from the
// server's job.peek (server/app/worker.py update_peek), polled with the job as before.
// Screen readers hear step changes only (one polite line per change), never each find.
import { h, icon, fmtTime, slopTyping } from "./ui.js";
import { announce, reducedMotion } from "./onboarding.js";

const STAGES = {
  snap: { ico: "image", label: "Snapshots", idle: "on your device" },
  send: { ico: "upload", label: "Sending", idle: "snapshots + audio" },
  watch: { ico: "eye", label: "Watching & listening", idle: "on the server" },
  story: { ico: "film", label: "The story", idle: "the whole video, start to end" },
  cast: { ico: "crowd", label: "Casting the room", idle: "regulars, bets, running bits" },
  write: { ico: "chat", label: "Writing the chat", idle: "every line, timed" },
};
const STATE_TXT = { todo: "to do", active: "in progress", done: "done", error: "failed" };
const STRIP_MAX = 26, FEED_MAX = 9;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ellipsis = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// ink on an avatar colour, >= 4.5:1: white on dark colours, dark on light ones (the engine's lime #cddc39), and true
// black on the mid tones where neither white nor the page's near-black reaches it (#e91e63, #607d8b)
export const inkOn = (hex) => {
  const n = parseInt(String(hex || "#7a7d8a").slice(1), 16), l = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * l((n >> 16) & 255) + 0.7152 * l((n >> 8) & 255) + 0.0722 * l(n & 255);
  return 1.05 / (L + 0.05) >= 4.5 ? "#fff" : (L + 0.05) / 0.0555 >= 4.5 ? "#0f1115" : "#000";
};
export const initial = (name) => (String(name || "").replace(/^[^a-z0-9]+/i, "")[0] || "?").toUpperCase();
const ava = (c, small = false) => h(`span.cr-ava${small ? ".sm" : ""}`, { style: { "--ava": c.avatar || "#7a7d8a", color: inkOn(c.avatar) } }, initial(c.user));

// ---- what a find looks like ----
const thumb = (f) => h(`span.cr-th${f.loud ? ".loud" : ""}`, {}, h("img", { src: f.src, alt: "", width: 64, height: 36, decoding: "async" }),
  f.loud ? h("i", {}, icon("zap")) : null, h("small", {}, fmtTime(f.t)));
const quote = (q) => h("span.cr-q", {}, h("i", {}, icon("mic")), h("span", {}, `“${q.text}”`), h("small", {}, fmtTime(q.t)));
const hud = (r) => h("span.cr-hud", {}, h("span", {}, r.text), h("small", {}, fmtTime(r.t)));
const actBar = (acts, small = false) => h(`span.cr-acts${small ? ".sm" : ""}`, {}, acts.map((a, i) =>
  h("span.cr-act", { style: { flexGrow: String(Math.max(1, a.t1 - a.t0)) }, "data-n": String(i + 1) },
    small ? null : [h("b", {}, a.label), h("small", {}, `${fmtTime(a.t0)}–${fmtTime(a.t1)}`)])));
const castCard = (c) => h("span.cr-cast", { style: { "--ava": c.avatar || "#7a7d8a" } }, ava(c),
  h("span.cr-cast-t", {}, h("b", {}, c.user),
    h("span.cr-stance", {}, c.stance, c.pal ? h("span.cr-pal", {}, ` · ${c.pal_type || "rival"} of ${c.pal}`) : null),
    c.bet ? h("span.cr-bet", {}, h("em", {}, "Bets"), ` “${c.bet}”`) : null));
const seat = () => h("span.cr-cast.cr-seat", { "aria-hidden": "true" }, h("span.cr-ava"), h("span.cr-cast-t", {}, h("b", {}, "casting…")));
const bitChip = (b) => h("span.cr-bit", {}, h("b", {}, b.name),
  h("span.cr-beats", { "aria-hidden": "true" }, (b.beats || []).map((_, i, all) => h(`i${i === 0 ? ".on" : ""}${i === all.length - 1 ? ".pay" : ""}`))),
  b.beats?.length ? h("small", {}, `from ${fmtTime(b.beats[0])}`) : null);
const line = (m) => h("span.cr-line", { style: { "--c": m.avatar || "#7a7d8a" } }, h("i"), h("b", {}, m.user), h("span", {}, m.text));

/**
 * Mount the steps in `host` (the pipeline's #steps). `steps` is the subset to show, in order: a new chat shows all
 * six; a restyle starts at "cast" (the video is already analysed); a reopened job at "watch".
 * Returns the controller app.js drives from the places it already reported progress.
 */
export function thinkSteps(host, { steps = Object.keys(STAGES), duration = 0 } = {}) {
  const ol = h("ol.cr", { "aria-label": "What the AI is doing" });
  const rows = {};
  for (const id of steps) {
    const s = STAGES[id];
    const sum = h("span.cr-sum", {}, s.idle), st = h("span.sr-only.cr-st", {}, `, ${STATE_TXT.todo}`);
    const li = h("li.cr-row", { "data-stage": id, "data-state": "todo" },
      h("span.cr-dot", { "aria-hidden": "true" }, icon(s.ico)),
      h("div.cr-head", {}, h("b", {}, s.label), st, sum), h("span.cr-peek", { "aria-hidden": "true" }), h("div.cr-mon.ws-well"));
    rows[id] = { li, sum, st, peek: li.querySelector(".cr-peek"), mon: li.querySelector(".cr-mon"), seen: new Set(), box: null };
    ol.append(li);
  }
  host.replaceChildren(ol);
  host.hidden = false;

  // one polite line per step change (a change and its successor arrive together: say them as one)
  let pending = [], sayT = 0;
  const say = (msg) => { pending.push(msg); clearTimeout(sayT); sayT = setTimeout(() => { announce(pending.join(" ")); pending = []; }, 250); };

  const urls = [];                 // blob URLs of the thumbnails (revoked when the run is over)
  const frames = { n: 0, loud: 0, total: 0, fan: [] };
  let gen = null, lastPeek = null, castShownAt = 0;

  function state(id, to) {
    const r = rows[id]; if (!r || r.li.dataset.state === to) return false;
    r.li.dataset.state = to;
    r.st.textContent = `, ${STATE_TXT[to]}`;
    r.li.querySelector(".cr-dot").replaceChildren(icon(to === "done" ? "check" : to === "error" ? "warning" : STAGES[id].ico));
    if (to === "active") { r.li.setAttribute("aria-current", "step"); say(`${STAGES[id].label}…`); } else r.li.removeAttribute("aria-current");
    return true;
  }
  function summary(id, text, nodes = null) { const r = rows[id]; if (!r) return; r.sum.textContent = text; if (nodes) r.peek.replaceChildren(...nodes); }
  function done(id, text, nodes = [], { linger = false } = {}) {
    const r = rows[id]; if (!r) return;
    const was = r.li.dataset.state;
    summary(id, text, nodes);
    if (state(id, "done") && was !== "done") say(`${STAGES[id].label}: ${text}.`);
    r.li.toggleAttribute("data-open", linger); // a finished step may keep its monitor up until the next one has news
    if (!linger) { r.mon.replaceChildren(); r.box = null; r.seen.clear(); }
  }
  // a box inside a step's monitor (made once), and a find put in it once (keyed), popping in when it's new
  function box(id, cls) {
    const r = rows[id];
    if (!r.box || !r.box.isConnected || !r.box.matches(cls)) { r.box = h(`div${cls}`); r.mon.replaceChildren(r.box); r.seen.clear(); }
    return r.box;
  }
  function put(id, key, node, into, keep = 0) {
    const r = rows[id];
    if (r.seen.has(key)) return false;
    r.seen.add(key);
    if (!reducedMotion()) node.classList.add("cr-new");
    into.querySelectorAll(".cr-lit").forEach((x) => x.classList.remove("cr-lit"));
    node.classList.add("cr-lit");
    into.append(node);
    if (keep) while (into.children.length > keep) into.firstElementChild.remove();
    return true;
  }
  const active = (id) => rows[id]?.li.dataset.state === "active";
  const isDone = (id) => rows[id]?.li.dataset.state === "done";
  const close = (id) => { const r = rows[id]; if (r && r.li.hasAttribute("data-open")) { r.li.removeAttribute("data-open"); r.mon.replaceChildren(); r.box = null; } };

  const api = {
    el: ol,
    // ---- on this device ----
    listening() { if (!rows.snap) return; state("snap", "active"); summary("snap", "listening for the loud moments"); },
    frame(f, { loud = false, total = 0 } = {}) {
      if (!rows.snap) return;
      state("snap", "active");
      frames.n++; frames.total = total; if (loud) frames.loud++;
      const src = URL.createObjectURL(f.blob); urls.push(src);
      const item = { t: f.t, src, loud };
      if ((loud && frames.fan.filter((x) => x.loud).length < 5) || (!loud && frames.fan.length < 5)) frames.fan.push(item);
      summary("snap", `${frames.n} of ${total}${frames.loud ? ` · ${frames.loud} at loud moments` : ""}`);
      const strip = box("snap", ".cr-strip");
      while (strip.children.length >= STRIP_MAX) { // the newest 26 stay; a thumbnail that leaves gives its memory back
        const old = strip.firstElementChild, s = old.querySelector("img")?.src;
        old.remove();
        if (s && !frames.fan.some((x) => x.src === s)) { URL.revokeObjectURL(s); urls.splice(urls.indexOf(s), 1); }
      }
      put("snap", `${f.t}`, thumb(item), strip);
    },
    framesDone() {
      if (!rows.snap) return;
      const loud = frames.fan.filter((x) => x.loud), fan = (loud.length ? loud : frames.fan).slice(0, 5);
      done("snap", `${plural(frames.n, "snapshot")}${frames.loud ? `, ${frames.loud} grabbed at loud moments` : ""}`,
        fan.length ? [h("span.cr-fan", {}, fan.map((x) => thumb(x)))] : []);
    },
    sending(sent, total, note = "") {
      if (!rows.send) return;
      state("send", "active");
      summary("send", note || `${sent}/${total} files`);
      const bar = box("send", ".cr-sendbar");
      if (!bar.firstChild) bar.append(h("div.progress", { role: "progressbar", "aria-label": "Sending", "aria-valuemin": 0, "aria-valuemax": 100 }, h("i")));
      const pct = Math.round(100 * Math.min(1, sent / Math.max(1, total)));
      bar.firstChild.setAttribute("aria-valuenow", pct); bar.firstChild.firstChild.style.width = `${pct}%`;
    },
    sent(total) { if (rows.send) done("send", `${plural(total, "file")} sent`); },

    // ---- on the server: feed every polled job (and which generation we're waiting for) ----
    job(j, target = null) {
      const p = j.peek || {}, dur = duration || j.measured_s || j.declared_s || 0;
      lastPeek = p;
      gen = target?.n ?? gen;
      const outage = j.waiting?.reason === "openai";
      const paused = /paused/i.test(j.stage || "");
      // watching & listening
      if (rows.watch && !isDone("watch")) {
        if (j.status === "queued") { state("watch", "active"); summary("watch", outage ? "waiting for OpenAI, it retries by itself" : paused ? "waiting in line (high demand)" : "waiting for a free spot"); }
        else if (j.status === "analyzing") {
          state("watch", "active");
          const w = p.watch;
          if (!w) summary("watch", /transcrib/i.test(j.stage || "") ? "transcribing what you said" : "looking at your snapshots");
          else {
            summary("watch", `${dur ? `${fmtTime(Math.min(w.upto || 0, dur))} of ${fmtTime(dur)} watched · ` : ""}${plural(w.heard, "line")} heard · ${w.read} read on screen`);
            const feed = box("watch", ".cr-feed");
            const finds = [...(w.quotes || []).map((q) => ({ ...q, k: "q" })), ...(w.reads || []).map((r) => ({ ...r, k: "r" }))].sort((a, b) => a.t - b.t);
            for (const f of finds) put("watch", `${f.k}${f.t}${f.text}`, f.k === "q" ? quote(f) : hud(f), feed, FEED_MAX);
          }
        }
      }
      const analysed = j.status === "ready";
      const w = p.watch;
      if (rows.watch && !isDone("watch") && (analysed || (w && w.total && w.done >= w.total))) {
        const q = w?.quotes?.at(-1), r = w?.reads?.at(-1);
        done("watch", w ? `${plural(w.heard, "line")} heard, ${plural(w.read, "thing")} read on screen` : "done",
          [q ? quote({ ...q, text: ellipsis(q.text, 34) }) : null, r ? hud({ ...r, text: ellipsis(r.text, 26) }) : null].filter(Boolean));
      }
      // the story: one read of the whole video, right after the last batch
      if (rows.story && !isDone("story")) {
        if (j.status === "analyzing" && isDone("watch")) { state("story", "active"); summary("story", "reading it back as one story"); }
        if (p.story || analysed) {
          const acts = (p.story?.acts || []).filter((a) => a.label);
          const text = acts.length > 1 ? `${plural(acts.length, "act")}, “${acts[0].label}” to “${acts.at(-1).label}”` : "the whole video, start to end";
          done("story", text, acts.length > 1 ? [actBar(acts, true)] : [], { linger: !!p.story?.summary });
          if (p.story?.summary) rows.story.mon.replaceChildren(h("p.cr-summary", {}, p.story.summary), acts.length > 1 ? actBar(acts) : "");
        }
      }
      // casting the room: the showrunner's plan for this generation, before a line is written
      const blind = !("peek" in j); // a server without the peek: the steps still move, with no finds
      const cast = p.cast && (gen == null || p.cast.gen === gen) ? p.cast : blind && analysed ? { regulars: [], bits: [] } : null;
      const write = p.write && (gen == null || p.write.gen === gen) ? p.write : null;
      if (rows.cast && analysed && !isDone("cast")) {
        state("cast", "active");
        summary("cast", outage ? "waiting for OpenAI, it retries by itself" : paused ? "waiting in line (high demand)" : "names, grudges and bets, before anyone types");
        if (!cast) { const g = box("cast", ".cr-castgrid"); if (!g.children.length) g.append(seat(), seat(), seat()); }
      }
      if (rows.cast && cast && !isDone("cast")) {
        close("story");
        const regs = cast.regulars || [], bits = cast.bits || [];
        const grid = h("div.cr-castgrid"), bitsRow = h("div.cr-bits", {}, h("span.cr-lab", {}, "Running bits"));
        rows.cast.mon.replaceChildren(grid, bits.length ? bitsRow : "");
        rows.cast.seen.clear();
        regs.forEach((c, i) => { const n = castCard(c); if (!reducedMotion()) n.style.animationDelay = `${Math.min(i, 8) * 70}ms`; put("cast", c.user, n, grid); });
        bits.forEach((b) => put("cast", `b${b.name}`, bitChip(b), bitsRow));
        done("cast", [regs.length ? plural(regs.length, "regular") : "", bits.length ? plural(bits.length, "running bit") : "", cast.lore ? plural(cast.lore, "lore moment") : ""].filter(Boolean).join(", ") || "done",
          regs.length ? [h("span.cr-stack", {}, regs.slice(0, 8).map((c) => ava(c, true)))] : [], { linger: true });
        castShownAt = performance.now();
      }
      // writing the chat: each part's newest lines, in each chatter's colour
      if (rows.write && (cast || (!rows.cast && analysed)) && !isDone("write")) {
        state("write", "active");
        if (write) {
          summary("write", `part ${write.done} of ${write.total}`);
          if (write.lines?.length && performance.now() - castShownAt > 2500) close("cast"); // the cast had its moment
          const tick = box("write", ".cr-tick");
          if (write.lines?.length) tick.querySelector(".slop-typing")?.remove();
          for (const m of write.lines || []) put("write", `${write.done}|${m.user}|${m.text}`, line(m), tick, 4);
        } else {
          summary("write", outage ? "waiting for OpenAI, it retries by itself" : "the first lines are on their way");
          const tick = box("write", ".cr-tick");
          if (!tick.children.length) { const t = slopTyping("Writing the first lines…"); t.removeAttribute("role"); tick.append(t); } // (the steps speak once per change)
        }
      }
    },
    finish(target) {
      if (rows.cast && !isDone("cast")) done("cast", "done");
      close("story"); close("cast");
      if (rows.write) done("write", target?.message_count ? `${target.message_count.toLocaleString()} messages` : "done");
    },
    fail() {
      for (const id of Object.keys(rows)) if (active(id)) state(id, "error");
      say("Stopped.");
    },
    peek: () => lastPeek,
    destroy() { clearTimeout(sayT); urls.splice(0).forEach((u) => URL.revokeObjectURL(u)); },
  };
  return api;
}
