// Home's scroll moments. The page imports this after its first paint (web/index.html) and calls
//   homeScroll({ panel: HERO_OV, hero })   panel: where the hero's chat panel sits on its screen (the overlay settings);
//                                          hero: the player's hooks for the sharp zoomed chat (web/index.html heroHooks)
// Its CSS is the "scroll moments" block of Home's <style>; the cube turn (js/scroll-cube.js) is shared with Pricing.
//
//   1 · into the stream   hero -> How it works. Past the hero, the hero holds still and its player grows into the whole
//                         window, the camera pushes into the live chat, the stream dims, a "4 new messages" line appears in
//                         it, and How it works rises carrying that same line as its edge.
//   2 · the sideways turn  "Made for videos that were never live" pins and scrolling down slides six small streams past
//                         sideways, one per kind of video; the one in the middle goes LIVE and its chat lands a beat late.
//   3 · both ways          "What leaves your computer" splits: your computer's steps rise while our server's fall, and
//                         each time a pair meets something hops over the seam.
//   4 · the cube turn      js/scroll-cube.js (data-turn="cube" on #pricing).
//   5 · the chat wall      "Put your real viewers in the chat" opens on a wall of the crowds' lines running both ways;
//                         the demo's real viewers' gold lines meet on one row.
//
// Every motion is CSS keyframes on a view timeline (js/scroll-timeline.js: compositor-run, exactly reversible, with a
// hand-scrubbed fallback where view timelines don't exist). This file builds the parts, measures the page once (and on
// resize) and writes what it measured as CSS variables. The lines of 2 and 5 are assets/landing/scroll.json
// (tools/build_scroll_lines.py: real engine output and the demo's made-up viewers, every line strict-safe).
// Reduced motion (the OS setting or the site's own switch): none of this runs, and the page is exactly as before.
import { reducedMotion, markFallback, addTimelineScope, scrubber, docTop, afterFocusScroll } from "./scroll-timeline.js";
import { cubeTurns } from "./scroll-cube.js";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ico = (id) => `<svg class="ico" aria-hidden="true"><use href="assets/icons.svg#${id}"/></svg>`;
const LABEL = `<span class="ai-label" aria-hidden="true">${ico("i-sparkle")}AI slop livechat</span>`;
const prefixed = (p) => (an) => an.animationName?.startsWith(p);
const debounce = (fn, ms = 150) => { let t = 0; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };
// a tall stretch that pins: on a laptop-sized window only (2 and 3 fall back to their normal flow below this)
const PIN = matchMedia("(min-width: 700px) and (min-height: 560px)");

export function homeScroll({ panel, hero } = {}) {
  if (reducedMotion() || document.documentElement.dataset.scrollMoments) return;
  document.documentElement.dataset.scrollMoments = "1";
  markFallback();
  intoStream(panel || { width: 0.34, top: 0.2, bottom: 0.9, margin: 0.015 }, hero);
  bothWays();
  cubeTurns();
  fetch("assets/landing/scroll.json").then((r) => (r.ok ? r.json() : null)).then((lines) => {
    if (!lines) return;
    sideways(lines.kinds || []);
    chatWall(lines);
    window.lpRejump?.(); // the page has its full height again
  }).catch(() => {});
  window.lpRejump?.();
}

// ---- 1 · into the stream ---------------------------------------------------------------------------------------
// p = 0 at the start of the hold, 1 at its end (Home's <style> has the keyframes):
//   0-36   the player grows to cover the window      36-62  the camera pushes into the chat panel
//   52-60  a strip of How it works' ground opens across the middle of the chat, carrying a copy of its edge ("4 new
//          messages" and the crowd's names), which pops in a little big and settles; it never moves up or down
//   from ~55  How it works rises from the foot over the stream (it overlaps the hold by --stream-m); at 90 its top
//          reaches the strip, exactly where the copy is, and the copy hands over to the edge itself in one frame
// The chat stays sharp all the way in: the player's own canvas is 1920 px wide, so as soon as the camera moves the
// page draws the chat panel again (hero.drawChat) into a canvas sized for the closest the camera gets, on this screen.
function intoStream(panel, hero) {
  const heroEl = document.querySelector("main > .lp-hero"), how = document.getElementById("how");
  const frame = heroEl?.querySelector(".lp-frame"), screen = heroEl?.querySelector(".screen");
  if (!heroEl || !frame || !screen || !how) return;
  const root = document.documentElement, main = heroEl.parentElement;
  const run = document.createElement("div");
  run.className = "stream-run";
  heroEl.before(run); run.append(heroEl);
  main.classList.add("stream-main");
  addTimelineScope(main, ["--stream"]); // How it works reads the runway's timeline too (its edge waits for the copy)
  heroEl.querySelectorAll(".lp-hero-grid > div:first-child, .deck, .clip-desc, .lp-mascot, .screen .play, .screen .tc")
    .forEach((el) => el.classList.add("stream-away"));

  // the sharp chat: the panel alone, drawn by the page at the camera's closest size
  const zoom = hero?.drawChat ? document.createElement("canvas") : null;
  if (zoom) { zoom.className = "stream-zoom"; zoom.setAttribute("aria-hidden", "true"); screen.append(zoom); run.classList.add("has-zoom"); }
  const zctx = zoom?.getContext("2d");

  // the strip: How it works' ground across the middle of the window, holding a copy of its own edge (js/edges.js draws
  // it, the crowd's names and all), so the line that hands over is exactly the line that is there
  const end = document.createElement("div");
  end.className = "stream-end"; end.setAttribute("aria-hidden", "true");
  end.innerHTML = '<div class="stream-strip"></div>';
  heroEl.append(end);
  const ARROW = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 2.5v10M3.5 8.5 8 13l4.5-4.5"/></svg>';
  let ownWatch = null;
  const syncLine = () => {
    const own = how.querySelector(":scope > .edge");
    own?.classList.add("stream-hide");
    const copy = own ? own.cloneNode(true)
      : Object.assign(document.createElement("div"), { className: "edge edge--divider", innerHTML: `<div class="ed"><span class="ed-pill">${esc(how.dataset.edgeText || "New messages")}${ARROW}</span></div>` });
    copy.classList.remove("stream-hide", "is-pre", "is-in", "is-swap"); // the copy is simply there: no entrance of its own
    end.querySelector(":scope > .edge")?.remove();
    end.append(copy);
    if (own && ownWatch?.el !== own) { // follow the edge itself: a crowd swap rewrites it (js/edges.js setEdgeCrowd)
      ownWatch?.mo.disconnect();
      const mo = new MutationObserver(() => requestAnimationFrame(syncLine));
      mo.observe(own, { childList: true, subtree: true, characterData: true });
      ownWatch = { el: own, mo };
    }
  };
  syncLine();
  new MutationObserver(syncLine).observe(how, { childList: true });

  // While the hero is part-way through the move its buttons are faded: the header's "Try it free" takes over (the
  // page's ctas() listens for this). A sentinel just past the hold's start says when.
  const sentinel = document.createElement("i");
  sentinel.className = "stream-sentinel"; sentinel.setAttribute("aria-hidden", "true");
  run.append(sentinel);
  new IntersectionObserver(([e]) => {
    const held = e.boundingClientRect.top < innerHeight;
    if (root.classList.contains("stream-held") === held) return;
    root.classList.toggle("stream-held", held);
    document.dispatchEvent(new Event("lp-hero-held"));
  }).observe(sentinel);

  const m = { heroH: 0, R: 1, s0: 0 };
  // the hero holds with its foot on the window's foot, so the last thing in the hero can always be seen (Home has no
  // phone bottom bar since 2026-11-04: the header's "Try it free" is on screen at every width)
  function measure() {
    const vw = innerWidth, vh = innerHeight, phone = vw < 700;
    const heroH = heroEl.offsetHeight, R = Math.round(vh * (phone ? 1.15 : 1.5));
    const view = vh, M = Math.round(view / 2 + R * 0.1); // How it works' top meets the strip at p = 0.9
    // where the frame sits while the hero holds (offsets ignore the move's own transforms)
    const top = Math.min(0, view - heroH);
    let x = 0, y = 0;
    for (let el = frame; el && el !== heroEl; el = el.offsetParent) { x += el.offsetLeft; y += el.offsetTop; }
    x += heroEl.offsetLeft; y += top;
    const sx = screen.offsetLeft + frame.clientLeft, sy = screen.offsetTop + frame.clientTop, sw = screen.offsetWidth, sh = screen.offsetHeight;
    // 1 · cover: the screen covers the window, centred
    const s1 = Math.max(vw / sw, view / sh) * 1.02;
    const cx = vw / 2 - x - s1 * (sx + sw / 2), cy = view / 2 - y - s1 * (sy + sh / 2);
    // 2 · inside the chat: the panel fills the window's width (on a phone that is a pan across to the chat column, which
    // is already about as tall as the screen). The panel is the overlay's own box on the screen, as the Look tab set it.
    const o = { ...panel, ...(hero?.overlay?.() || {}) };
    const pl = o.side === "left" ? (o.margin ?? 0.015) : 1 - (o.margin ?? 0.015) - o.width;
    const pw = o.width * sw, ph = (o.bottom - o.top) * sh;
    const s2 = phone ? (vw / pw) * 0.97 : (vw * 0.92) / pw;
    const zx = vw / 2 - x - s2 * (sx + (pl + o.width / 2) * sw), zy = view / 2 - y - s2 * (sy + ((o.top + o.bottom) / 2) * sh);
    Object.assign(m, { heroH, R });
    const set = { "--stream-h": `${heroH}px`, "--stream-r": `${R}px`, "--stream-m": `${M}px`,
      "--stream-a": `${heroH}px`, "--stream-b": `${heroH + R}px`,
      "--stream-s1": s1.toFixed(4), "--stream-cx": `${cx.toFixed(1)}px`, "--stream-cy": `${cy.toFixed(1)}px`,
      "--stream-s2": s2.toFixed(4), "--stream-zx": `${zx.toFixed(1)}px`, "--stream-zy": `${zy.toFixed(1)}px`,
      "--stream-ground": getComputedStyle(how).backgroundColor };
    for (const [k, v] of Object.entries(set)) main.style.setProperty(k, v);
    sentinel.style.top = `${heroH + Math.round(R * 0.08)}px`;
    // the sharp chat's canvas: over the panel, with a backing store as big as the panel at the camera's closest (on a
    // phone that is the cover, on a laptop the push into the chat), in device pixels: up to 3x, 4096 px a side, 8.5 MP
    if (zoom) {
      Object.assign(zoom.style, { left: `${pl * 100}%`, top: `${o.top * 100}%`, width: `${o.width * 100}%`, height: `${(o.bottom - o.top) * 100}%` });
      let k = Math.max(s1, s2) * Math.min(3, devicePixelRatio || 1);
      k = Math.min(k, 4096 / pw, 4096 / ph, Math.sqrt(8.5e6 / (pw * ph)));
      const zw = Math.round(pw * k), zh = Math.round(ph * k);
      if (zoom.width !== zw || zoom.height !== zh) { zoom.width = zw; zoom.height = zh; }
      if (on) hero.drawChat(zctx, zoom.width, zoom.height);
    }
    // keyframes read the variables when they are resolved: restart the one that uses them so a resize takes the new ones
    frame.style.animation = "none"; void frame.offsetWidth; frame.style.animation = "";
    m.s0 = docTop(run) + heroH - vh;
    update(); watch();
  }
  const update = scrubber(run, [run, how], () => ({ s0: docTop(run) + m.heroH - innerHeight }),
    (an, mm) => (prefixed("stream-")(an) ? [mm.s0, mm.s0 + m.R] : null));

  // the camera is on while the hold runs: the player shows its MP4 look and the sharp chat is drawn every frame
  let on = false, raf = 0;
  const draw = () => { raf = 0; if (!on) return; hero.drawChat(zctx, zoom.width, zoom.height); raf = requestAnimationFrame(draw); };
  function watch() {
    if (!zoom) return;
    const p = (scrollY - m.s0) / m.R, want = p > 0 && p < 1.02;
    if (want === on) return;
    on = want;
    hero.look?.(on);
    if (on) { hero.drawChat(zctx, zoom.width, zoom.height); if (!raf) raf = requestAnimationFrame(draw); }
  }
  let sraf = 0;
  const onScroll = () => { if (!sraf) sraf = requestAnimationFrame(() => { sraf = 0; watch(); }); };
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting) { addEventListener("scroll", onScroll, { passive: true }); watch(); }
    else { removeEventListener("scroll", onScroll); if (on) { on = false; hero.look?.(false); } }
  }).observe(run);
  if (hero) hero.changed = () => requestAnimationFrame(measure); // the chat or its look changed (crowd, Look tab)

  // keyboard: a control in the hero that takes focus part-way through the move brings the hero back to rest, so nothing
  // focused is ever faded or covered (the player's Pause button stays where it is: it is never faded out of reach)
  heroEl.addEventListener("focusin", (e) => {
    if (e.target.closest(".lp-frame") && !e.target.matches(".play")) return;
    // back to where the hero is still at rest (the hold's start) and the control is on screen: a control near the top of
    // the hero is above the window at the hold's start, so it goes to where it sits in the page's own flow
    const rest = () => {
      const start = docTop(run) + heroEl.offsetHeight - innerHeight;
      if (scrollY <= start + 4) return;
      let own = docTop(run); // the control's own place in the hero, from layout (the move's transforms don't count)
      for (let el = e.target; el && el !== heroEl && heroEl.contains(el); el = el.offsetParent) own += el.offsetTop;
      const padTop = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
      scrollTo({ top: Math.max(0, Math.min(start, own - padTop)), behavior: "instant" });
    };
    rest(); afterFocusScroll(rest); // now, and again once the browser has scrolled the control into view
  });
  new ResizeObserver(debounce(measure, 60)).observe(heroEl);
  addEventListener("resize", debounce(measure));
  document.fonts?.ready.then(measure);
  measure();
}

// ---- 2 · the sideways turn -------------------------------------------------------------------------------------
// what each stream shows, in the order of the section's list (the scene is decoration; Slop is the streamer)
// literal paths, so tools/build_artifact.py finds and copies them for the bundle
const SLOP = (webp, png) => `<picture class="slop"><source srcset="${webp}" type="image/webp"><img src="${png}" alt="" loading="lazy" decoding="async"></picture>`;
const SCENES = [
  '<img class="cover" src="assets/landing/poster.jpg" alt="" loading="lazy" decoding="async">',
  '<img class="vert" src="assets/landing/film-0018.jpg" alt="" loading="lazy" decoding="async">',
  SLOP("assets/illustrations/mascot-mic.webp", "assets/illustrations/mascot-mic.png"),
  `<span class="kinds-sky"></span>${SLOP("assets/illustrations/mascot-wave.webp", "assets/illustrations/mascot-wave.png")}`,
  `<span class="kinds-code">${[72, 54, 88, 40, 66, 30, 80, 48].map((w, i) => `<i style="--w:${w}%;--x:${i % 3 ? 8 : 0}%"></i>`).join("")}</span>` +
    SLOP("assets/illustrations/mascot-showrunner.webp", "assets/illustrations/mascot-showrunner.png"),
  SLOP("assets/illustrations/mascot-mic.webp", "assets/illustrations/mascot-mic.png") + SLOP("assets/illustrations/mascot-listen.webp", "assets/illustrations/mascot-listen.png"),
];

function sideways(kinds) {
  const sec = document.getElementById("videos"), list = sec?.querySelector(".types"), inner = sec?.querySelector(".band-inner");
  if (!list || !inner || sec.classList.contains("kinds-on")) return;
  const items = [...list.children], N = items.length;
  sec.classList.add("kinds-on");
  items.forEach((li, i) => {
    li.classList.remove("rise"); li.classList.add(`kinds-k${i}`);
    const bubble = li.querySelector(".chat-bubble"), lines = kinds[i]?.lines || [];
    const screen = document.createElement("div");
    screen.className = "kinds-screen";
    // the stream's chat: the crowd's real lines (aria-hidden: they are the picture), then the section's own sample
    // line as the newest, which stays readable and in order
    screen.innerHTML = `<div class="kinds-scene" aria-hidden="true">${SCENES[i] || ""}</div><div class="kinds-chat">${LABEL}` +
      lines.map(([who, c, t], j) => `<p class="kinds-line" aria-hidden="true" style="--n:${esc(c)};--k:${j}"><b>${esc(who)}</b>${esc(t)}</p>`).join("") + "</div>";
    const live = document.createElement("span");
    live.className = "kinds-live"; live.setAttribute("aria-hidden", "true"); live.textContent = "Live";
    li.querySelector("h3")?.after(live);
    li.append(screen);
    if (bubble) { bubble.style.setProperty("--k", lines.length); screen.querySelector(".kinds-chat").append(bubble); }
  });
  // the rail (pinned) names all six and jumps to any of them; the dots (swipe) only say where you are
  const rail = document.createElement("nav");
  rail.className = "kinds-rail"; rail.setAttribute("aria-label", "Kinds of video");
  rail.innerHTML = "<ol>" + items.map((li, i) => `<li><button type="button" data-i="${i}" class="${[...li.classList].find((c) => c.startsWith("area-")) || ""}">` +
    `<i aria-hidden="true"></i>${esc(li.querySelector("h3")?.textContent || "")}</button></li>`).join("") + `</ol><span class="kinds-count" aria-hidden="true">1 / ${N}</span>`;
  const dots = document.createElement("div");
  dots.className = "kinds-dots"; dots.setAttribute("aria-hidden", "true"); dots.innerHTML = items.map(() => "<i></i>").join("");
  inner.append(rail, dots);
  const spacer = document.createElement("div");
  spacer.className = "kinds-spacer"; spacer.setAttribute("aria-hidden", "true");
  inner.after(spacer);

  let M = null, cur = -1;
  const pinned = () => PIN.matches;
  function measure() {
    if (!pinned()) { // swipe: the row scrolls by itself, so it takes focus (arrow keys scroll it) and has a name
      M = null; sec.style.removeProperty("--kinds-run");
      list.tabIndex = 0; list.setAttribute("aria-label", "Six kinds of video, swipe sideways");
      update(); return;
    }
    list.removeAttribute("tabindex"); list.removeAttribute("aria-label");
    const vh = innerHeight, head = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 60;
    const pw = items[0].offsetWidth, gap = parseFloat(getComputedStyle(list).columnGap) || 34;
    const slot = pw + gap, travel = (N - 1) * slot, k = 0.72, dwell = Math.round(vh * 0.04); // a short settle at each end
    const pin = vh + parseFloat(getComputedStyle(sec).paddingTop) - head, A = pin + dwell, B = A + travel * k;
    M = { slot, k, A, B };
    const set = { "--kinds-travel": `${travel}px`, "--kinds-a": `${A}px`, "--kinds-b": `${B}px`, "--kinds-run": `${Math.round(travel * k + dwell * 2)}px` };
    for (const [n, v] of Object.entries(set)) sec.style.setProperty(n, v);
    items.forEach((li, i) => { const c = A + i * slot * k; li.style.setProperty("--a", `${c - slot * k}px`); li.style.setProperty("--b", `${c + slot * k}px`); });
    update();
  }
  function setLive(i) {
    if (i === cur) return;
    cur = i;
    items.forEach((li, j) => { li.classList.toggle("live", j === i); if (j === i) li.classList.add("seen"); });
    rail.querySelectorAll("button").forEach((b, j) => b.setAttribute("aria-current", String(j === i)));
    rail.querySelector(".kinds-count").textContent = `${Math.max(1, i + 1)} / ${N}`;
    dots.querySelectorAll("i").forEach((d, j) => d.classList.toggle("on", j === i));
  }
  // which stream is live: the one nearest the middle (a class flip when that changes; the motion itself is CSS)
  function update() {
    if (!M) { setLive(Math.max(0, Math.min(N - 1, Math.round(list.scrollLeft / Math.max(1, items[0].offsetWidth + 14))))); return; }
    const off = scrollY - (docTop(sec) - innerHeight), p = Math.min(1, Math.max(0, (off - M.A) / (M.B - M.A)));
    if (off < M.A - innerHeight * 0.2) { if (cur > 0) setLive(0); return; } // before the pin: the first goes live as it arrives
    setLive(Math.round(p * (N - 1)));
  }
  let raf = 0;
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; update(); }); };
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting) { addEventListener("scroll", onScroll, { passive: true }); list.addEventListener("scroll", onScroll, { passive: true }); onScroll(); }
    else { removeEventListener("scroll", onScroll); list.removeEventListener("scroll", onScroll); }
  }).observe(sec);
  rail.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || !M) return;
    scrollTo({ top: docTop(sec) - innerHeight + M.A + Number(b.dataset.i) * M.slot * M.k + 1, behavior: "smooth" });
  });
  scrubber(sec, [sec], () => ({ z: docTop(sec) - innerHeight }), (an, mm) => {
    if (!M || !prefixed("kinds-")(an) || an.animationName === "kinds-swipe") return null;
    const el = an.effect?.target;
    if (el === list) return [mm.z + M.A, mm.z + M.B];
    const a = parseFloat(el?.style.getPropertyValue("--a")), b = parseFloat(el?.style.getPropertyValue("--b"));
    return Number.isFinite(a) && Number.isFinite(b) ? [mm.z + a, mm.z + b] : null;
  });
  PIN.addEventListener?.("change", measure);
  addEventListener("resize", debounce(measure));
  measure();
}

// ---- 3 · both ways ---------------------------------------------------------------------------------------------
function bothWays() {
  const sec = document.getElementById("privacy"), flow = sec?.querySelector(".flow"), head = sec?.querySelector(".band-head");
  if (!flow || !head || sec.classList.contains("ways-on")) return;
  const phone0 = innerWidth < 700;
  // your computer's steps, top to bottom (they rise), and the server's, which fall: the server's first step is the
  // lowest, so each pair reaches the middle line at the same moment. Every word is the section's own.
  const LEFT = [["i-video", "Pick a video", "stays on your disk"], ["i-image", "Extract", "snapshots + audio, in your browser"],
    ["i-export", "Preview & export", "your video, chat on top"], ["i-lock", "Your video file", "0 bytes of it ever leave"]];
  const RIGHT = [null, ["i-eye", "Watch & listen", "what happens when"], ["i-chat", "Write the chat", "in your crowd's voice"],
    ["i-trash", "Deleted", "the snapshots and audio, once read"]];
  const card = (c, i, dir) => (c ? `<div class="ways-card lp-card" data-i="${i}" style="--y:calc(var(--ways-g) * ${dir === "up" ? i : -i})">` +
    `<span class="icon-tile">${ico(c[0])}</span><b>${esc(c[1])}</b><span>${esc(c[2])}</span></div>` : "");
  // what hops over the seam at each meeting: 1, snapshots and audio go over; 2, the chat comes back; then the lock
  const PK = [[1, "over", "area-export", "i-image", phone0 ? "<b>snapshots + audio</b>" : "<b>512 px</b> every 4 s", -16, 0],
    [1, "over", "area-export", "i-mic", "<b>16 kHz</b> audio", 22, 0.08],
    [2, "back", "area-ai", "i-chat", "<b>the chat</b>", -16, 0], [2, "back", "area-ai", "i-sparkle", "<b>W</b> CLIP IT", 22, 0.08]];
  const run = document.createElement("div"), pin = document.createElement("div"), stage = document.createElement("div");
  run.className = "ways-run"; pin.className = "ways-pin"; stage.className = "ways-stage"; stage.setAttribute("aria-hidden", "true");
  stage.innerHTML =
    `<div class="ways-half area-export"><span class="ways-tag">${ico("i-lock")}Your computer</span><div class="ways-track"><div class="ways-col up">${LEFT.map((c, i) => card(c, i, "up")).join("")}</div></div></div>` +
    `<div class="ways-half area-ai"><span class="ways-tag">${ico("i-server")}Our server</span><div class="ways-track"><div class="ways-col down">${RIGHT.map((c, i) => card(c, i, "down")).join("")}</div></div></div>` +
    `<span class="ways-mid"></span><span class="ways-seam"></span>` +
    PK.map(([n, dir, area, ic, html, dy, lag]) => `<span class="ways-pk ${dir} ${area}${dir === "back" ? " chat" : ""}" data-m="${n}" data-lag="${lag}" style="--dy:${dy}px">` +
      `<span class="icon-tile">${ico(ic)}</span><span>${html}</span></span>`).join("") +
    `<span class="ways-lock">${ico("i-lock")}0 bytes of your video</span>`;
  // the section's own five steps stay in the page, in order after the heading, for screen readers (the stage is a picture)
  head.before(run); run.append(pin, flow); pin.append(head, stage);
  sec.classList.add("ways-on");

  let L = 0;
  function measure() {
    const vh = innerHeight, phone = innerWidth < 700, hdr = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 60;
    const half = stage.offsetWidth / 2, H = stage.offsetHeight;
    const cw = Math.min(phone ? half - 14 : 380, half * (phone ? 0.92 : 0.7));
    // the spacing comes from the stage's height, so the runway's length, and everything below it, follows the window
    const G = Math.round(Math.max(phone ? 130 : 170, Math.min(240, H * 0.3))); // close enough that the halves stay full
    L = Math.round(G * 3 * (phone ? 1.25 : 1.15)); // scroll px for the whole move
    const dwell = Math.round(vh * 0.06), A = vh - hdr + dwell, B = A + L; // px into the runway's cover range
    const gap = half / 2 - cw / 2; // a card's edge to the seam
    const set = { "--ways-g": `${G}px`, "--ways-len": `${L + dwell * 2}px`, "--ways-a": `${A}px`, "--ways-b": `${B}px`, "--ways-cw": `${cw}px`,
      "--ways-x": `${phone ? half / 2 : Math.max(40, gap * 0.9)}px` }; // a laptop's pills hop the seam; a phone's ride the lane under the split
    for (const [k, v] of Object.entries(set)) run.style.setProperty(k, v);
    // a card is lit while it is within a third of a step of the middle line: card i of either side meets at i/3
    stage.querySelectorAll(".ways-card").forEach((c) => { const t = A + (L * Number(c.dataset.i)) / 3, w = (L / 3) * 0.55; c.style.setProperty("--a", `${t - w}px`); c.style.setProperty("--b", `${t + w}px`); });
    stage.querySelectorAll(".ways-pk").forEach((p) => { const t = A + (L * Number(p.dataset.m)) / 3 + L * Number(p.dataset.lag) * 0.5, w = L * 0.12; p.style.setProperty("--a", `${t - w}px`); p.style.setProperty("--b", `${t + w}px`); });
    const lock = stage.querySelector(".ways-lock");
    lock.style.setProperty("--a", `${B - L * 0.12}px`); lock.style.setProperty("--b", `${B}px`);
    stage.querySelectorAll(".ways-col, .ways-card, .ways-pk, .ways-lock").forEach((el) => { el.style.animation = "none"; void el.offsetWidth; el.style.animation = ""; });
    update();
  }
  const update = scrubber(run, [stage], () => ({ z: docTop(run) - innerHeight, a: parseFloat(run.style.getPropertyValue("--ways-a")), b: parseFloat(run.style.getPropertyValue("--ways-b")) }),
    (an, mm) => {
      if (!prefixed("ways-")(an)) return null;
      const el = an.effect?.target, a = parseFloat(el?.style.getPropertyValue("--a")), b = parseFloat(el?.style.getPropertyValue("--b"));
      return Number.isFinite(a) && Number.isFinite(b) ? [mm.z + a, mm.z + b] : [mm.z + mm.a, mm.z + mm.b];
    });
  // the stage's height decides the spacing
  let lastH = 0;
  new ResizeObserver(() => { const h = stage.offsetHeight; if (Math.abs(h - lastH) > 2) { lastH = h; measure(); } }).observe(stage);
  addEventListener("resize", debounce(measure));
}

// ---- 5 · the chat wall -----------------------------------------------------------------------------------------
function chatWall(lines) {
  const sec = document.getElementById("community"), inner = sec?.querySelector(".band-inner");
  const pools = lines.wall || {}, real = lines.real || [];
  if (!inner || sec.querySelector(".wall") || !real.length) return;
  const phone = innerWidth < 700;
  // columns, left to right: how deep, how fast it runs against the wall (negative up, positive down), whose lines
  const COLS = phone
    ? [["near", -0.55, "brainrot"], ["near", 1.25, "wholesome"], ["mid", -0.35, "sportscaster"]]
    : [["near", -0.55, "brainrot"], ["far", 1.05, "devotional"], ["mid", -0.35, "dynamic"], ["near", 1.3, "wholesome"], ["far", -0.2, "studyhall"], ["mid", 1.15, "sportscaster"]];
  const wallH = Math.min(440, Math.max(300, innerHeight * 0.46)), S = innerHeight + wallH;
  const run = (style, n, from) => {
    const pool = pools[style]?.length ? pools[style] : pools.brainrot || [];
    return Array.from({ length: n }, (_, i) => pool[(from + i * 3) % pool.length]).filter(Boolean)
      .map(([u, c, t]) => `<p class="wall-l" style="--n:${esc(c)}"><b>${esc(u)}</b>${esc(t)}</p>`).join("");
  };
  const wall = document.createElement("div");
  wall.className = "wall"; wall.setAttribute("aria-hidden", "true");
  wall.innerHTML = `<div class="wall-lanes" style="--n:${COLS.length}">` + COLS.map(([depth, k, style], i) => {
    const n = Math.ceil((wallH / 2 + (Math.abs(k) * S) / 2) / 30) + 3;
    const [who, text] = real[i % real.length];
    return `<div class="wall-col ${depth}"><div class="wall-move" style="--k:${k}"><div class="wall-flow">${run(style, n, i * 7)}` +
      `<p class="wall-real"><b>${esc(who)} ✅</b>${esc(text)}</p>${run(style, n, i * 7 + 1)}</div></div></div>`;
  }).join("") + '</div><span class="wall-row"></span>';
  sec.classList.add("wall-on");
  inner.before(wall);
  // each column's gold line sits on the wall's middle row (measured: lines wrap differently at every width)
  const place = () => wall.querySelectorAll(".wall-flow").forEach((f) => { const r = f.querySelector(".wall-real"); f.style.setProperty("--c", `${r.offsetTop + r.offsetHeight / 2}px`); });
  place(); document.fonts?.ready.then(place);
  addEventListener("resize", debounce(place));
  scrubber(wall, [wall], () => ({ y: docTop(wall), h: wall.offsetHeight, vh: innerHeight }),
    (an, mm) => (prefixed("wall-")(an) ? [mm.y - mm.vh, mm.y + mm.h] : null));
}

