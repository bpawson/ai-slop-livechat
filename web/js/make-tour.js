// "Show me around": Make's first-run tour. A first visit gets a small offer above the stage ("Show me around (6 steps)"
// or "Skip"); the Tour button beside Shortcuts (and "Take the tour" on the empty stage) replays it. Six steps, each
// lighting up the REAL control it talks about: pick a video, choose a crowd, set the room, choose a look, make the
// chat, edit & export. The tour is a modal <dialog> the size of the screen (dialog.js showModal: Tab stays in the
// card, Esc closes, focus goes back where it was): a lit cut-out sits over the control and the card beside it says
// what it does in plain words. Back / Next, or the arrow keys. With reduced motion the cut-out jumps, never glides.
// The only thing the tour changes is which settings tab is open (and the sample clip, if you ask it to load it);
// the tab, the scroll and the focus go back when it ends.
//
//   const tour = makeTour({ selectTab, currentTab, hasFile, isSample, loadSample, fallbackFocus });
//   tour.offer($("#tour-offer"));   tour.start();   ?tour=1 opens it straight away (Home links here)
import { h, icon, store, showModal, toast } from "./ui.js";
import { announce, reducedMotion, scrollBehavior } from "./onboarding.js";

const KEY = "slop_tour"; // { v, state: "done" | "skipped" | "closed", at }
export const tourSeen = () => !!store(KEY)?.state; // store() is try/catch: no storage means it's offered again
const remember = (state) => store(KEY, { v: 1, state, at: new Date().toISOString() });

const $ = (s) => (typeof s === "string" ? document.querySelector(s) : s);
const shown = (el) => !!el && el.isConnected && !el.closest("[hidden]") && el.getClientRects().length > 0;
const headOf = (sel) => { const el = $(sel); const p = el?.previousElementSibling; return p?.tagName === "H4" ? p : null; };
// "**Bold** words" -> text with <b> nodes (the button names the caption points at)
const rich = (s) => String(s).split("**").map((part, i) => (i % 2 ? h("b", {}, part) : part));
const plain = (s) => String(s).replaceAll("**", "");

// What each step lights up (`targets`, unioned), the one control in it you press (`key`), and what it says.
// Every fact here is one Make (or Home's How it works) already states.
export const TOUR_STEPS = [
  {
    id: "pick", area: "editor", icon: "pick", title: "Pick your video",
    targets: (c) => (c.hasFile() ? ["#stage", "#file-meta"] : [".ws-start-cta"]),
    key: (c) => (c.hasFile() ? "#change-btn" : null),
    text: (c) => (!c.hasFile() ? "Drop a recording on the stage or press **Pick your video**: MP4, MOV, MKV or WebM. Just looking? Try the sample clip."
      : c.isSample() ? "You're on the sample clip, with a sample chat already playing on it. **Change video** swaps in your own recording."
        : "This is your video. **Change video** swaps in another one: MP4, MOV, MKV or WebM."),
    note: "Your video stays on this device. Only small snapshots and the audio are sent.",
    action: (c) => (c.hasFile() ? null : { label: "Load the sample clip", icon: "play", run: c.loadSample }),
  },
  {
    id: "crowd", area: "ai", icon: "crowd", title: "Choose a crowd", tab: "tab-style",
    targets: () => [headOf("#style-grid"), "#style-grid"],
    text: () => "**Who's in chat?** Each crowd has its own voice and regulars, from Brain-rot to Sports-caster. Every card shows a line that crowd might say.",
    note: "Above the crowds, What are you making? picks a matching crowd and look for your game. You can restyle the same video later without analysing it again.",
  },
  {
    id: "room", area: "ai", icon: "users", title: "Set the room", tab: "tab-chat",
    targets: () => ["#aud-lbl", $("#sl-humor")?.closest(".slider")],
    text: () => "The room is who's watching. **Audience** is how many people are in chat, **Regulars** how well they know each other, and **Humour** how much they joke.",
    note: "Every crowd starts with its own room, and whatever you change wins. Advanced has helpfulness, language, safety, names and chat moments.",
  },
  {
    id: "look", area: "look", icon: "palette", title: "Choose a look", tab: "tab-overlay",
    targets: () => [headOf("#ov-skins"), "#ov-skins"],
    text: () => "Pick how the chat panel looks. It changes on the player straight away. **Customise this look** sets the font and colours, and **Placement** moves the panel.",
    note: "The AI SLOP LIVECHAT label always shows, so nobody mistakes it for a real chat.",
  },
  {
    id: "make", area: "ai", icon: "sparkle", title: "Make the chat",
    targets: (c) => (c.hasFile() ? [".pipe-head", "#pipe-chips", "#pipe-msg"] : ["#stage"]),
    key: (c) => (c.hasFile() ? "#pipe-actions .btn.primary" : null),
    text: (c) => (c.hasFile() ? "Press **Make the chat**. The AI listens to what you say, watches what happens, plans the running jokes, then writes every line, timed. You watch each stage as it goes."
      : "Once a video is in, the **Make the chat** button shows up under it. The AI listens, watches, plans the running jokes, then writes every line, timed."),
    note: (c) => `About a minute per five minutes of video.${c.isSample() ? " The sample already has a chat, so you can go straight to editing." : ""}`,
    action: (c) => (c.hasFile() ? null : { label: "Load the sample clip", icon: "play", run: c.loadSample }),
  },
  {
    id: "finish", area: "export", icon: "export", title: "Edit & export", tab: "tab-export",
    targets: () => ["#tab-edit", "#tab-export", "#p-export .p-head", "#p-export fieldset"],
    text: () => "When the chat is ready, **Edit** fixes, adds or pins any line in sync with the picture, and **Shorts** cuts vertical clips. **Export** makes an MP4 with the chat on it, a green-screen overlay or chat.json.",
    note: "Exports run on your computer, so nothing is uploaded. Best in Chrome or Edge.",
  },
];

const PAD = 8, GAP = 14, EDGE = 12; // cut-out padding around the control, card gap from it, margin from the screen edge
const phone = () => matchMedia("(max-width: 760px)").matches;

export function makeTour(ctx) {
  const steps = TOUR_STEPS;
  let dlg = null, ui = null, at = 0, raf = 0, last = "", before = null, busy = false;

  // ---- the dialog (built once)
  function build() {
    const count = h("p.tour-count", { id: "tour-count" });
    const tile = h("span.icon-tile.sm.bubble.tour-tile", { "aria-hidden": "true" });
    const title = h("h2.tour-h", { id: "tour-h" });
    const text = h("p.tour-p", { id: "tour-p" });
    const note = h("p.tour-note", { id: "tour-note" });
    const act = h("div.tour-act");
    const dots = h("ol.tour-dots", { "aria-hidden": "true" }, steps.map(() => h("li")));
    const back = h("button.btn.ghost.tour-back", { type: "button", onclick: () => go(at - 1) }, icon("arrow-left"), "Back");
    const next = h("button.btn.primary.tour-next", { type: "button", onclick: () => (at < steps.length - 1 ? go(at + 1) : end("done")) });
    const close = h("button.btn.ghost.sm.icon-btn.tour-x", { type: "button", "aria-label": "Close the tour", onclick: () => end("closed") }, icon("close"));
    const card = h("div.card.tour-card", {},
      h("div.tour-top", {}, tile, count, close), dots, title, text, note, act, h("div.tour-foot", {}, back, next));
    const spot = h("div.tour-spot", { "aria-hidden": "true" });
    const keyRing = h("div.tour-key", { "aria-hidden": "true", hidden: true });
    dlg = h("dialog.tour", { "aria-labelledby": "tour-h", "aria-describedby": "tour-count tour-p tour-note", "data-no-light-dismiss": "" }, spot, keyRing, card);
    // the arrow keys page through (the buttons keep Enter / Space); Esc is dialog.js's cancel, which ends it here
    dlg.addEventListener("keydown", (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight" && at < steps.length - 1) { e.preventDefault(); go(at + 1); }
      else if (e.key === "ArrowLeft" && at > 0) { e.preventDefault(); go(at - 1); }
    });
    dlg.addEventListener("close", () => finish(dlg.returnValue === "done" ? "done" : "closed")); // Esc, the X, Done
    document.body.append(dlg);
    ui = { card, spot, keyRing, count, tile, title, text, note, act, dots, back, next };
  }

  // ---- open / page / close
  function start(i = 0) {
    if (!dlg) build();
    if (dlg.open) { go(i); return; }
    const panels = document.querySelector(".side .panels");
    before = { tab: ctx.currentTab(), y: scrollY, panelY: panels?.scrollTop || 0 };
    dlg.classList.toggle("is-still", reducedMotion());
    dlg.returnValue = "";
    render(i, { first: true });
    showModal(dlg, ui.next); // focus trapped in the card, Esc cancels, the opener gets focus back
    loop();
  }
  function go(i) {
    if (!dlg?.open || i < 0 || i >= steps.length || busy) return;
    render(i);
    const s = steps[at];
    announce(`Step ${at + 1} of ${steps.length}: ${s.title}. ${plain(s.text(ctx))}`);
  }
  function end(state) { if (dlg?.open) { dlg.close(state); } }
  function finish(state) {
    if (!before) return;
    cancelAnimationFrame(raf); raf = 0; last = "";
    const b = before; before = null;
    remember(state);
    // put the page back as it was: the settings tab that was open, where it was scrolled to
    if (b.tab && b.tab !== ctx.currentTab()) ctx.selectTab(b.tab);
    const panels = document.querySelector(".side .panels");
    if (panels) panels.scrollTop = b.panelY;
    scrollTo({ top: b.y, behavior: "instant" });
    // dialog.js already returned focus to the opener; the offer's button is gone by now, so land somewhere useful
    setTimeout(() => {
      const a = document.activeElement;
      if (!a || a === document.body || !shown(a)) ctx.fallbackFocus?.();
    }, 0);
    if (state === "done") toast(ctx.hasFile() ? "That's the tour. Tour, next to Shortcuts, shows it again." : "That's the tour. Take the tour, under the stage buttons, shows it again.", "info");
  }

  function render(i, { first = false } = {}) {
    at = Math.max(0, Math.min(steps.length - 1, i));
    const s = steps[at];
    if (s.tab && ctx.currentTab() !== s.tab) ctx.selectTab(s.tab);
    ui.card.className = `card tour-card area-${s.area}`;
    ui.count.textContent = `Step ${at + 1} of ${steps.length}`;
    ui.tile.replaceChildren(icon(s.icon));
    ui.title.textContent = s.title;
    ui.text.replaceChildren(...rich(s.text(ctx)));
    const note = typeof s.note === "function" ? s.note(ctx) : s.note;
    ui.note.textContent = note || ""; ui.note.hidden = !note;
    const a = s.action?.(ctx);
    ui.act.replaceChildren(...(a ? [h("button.btn.sm.tour-do", { type: "button", onclick: (e) => runAction(a, e.currentTarget) }, icon(a.icon), a.label)] : []));
    ui.act.hidden = !a;
    [...ui.dots.children].forEach((d, j) => { d.className = j < at ? "is-done" : j === at ? "is-on" : ""; });
    ui.back.disabled = at === 0;
    const lastStep = at === steps.length - 1;
    ui.next.replaceChildren(...(lastStep ? [icon("check"), "Done"] : ["Next", icon("arrow-right")]));
    ui.next.setAttribute("aria-label", lastStep ? "Done, close the tour" : `Next: ${steps[at + 1].title}`);
    // focus was on Back as it went disabled (step 1) or on a button this step replaced: keep it in the card, on Next
    const f = document.activeElement;
    if (!first && (!ui.card.contains(f) || f.disabled)) ui.next.focus();
    last = "";
    requestAnimationFrame(() => bringIntoView(s));
  }

  async function runAction(a, btn) {
    if (busy) return;
    busy = true; btn.disabled = true; btn.setAttribute("aria-busy", "true");
    btn.replaceChildren(icon("refresh"), "Loading the sample…");
    try { await a.run?.(); } catch { /* loadSampleClip shows its own error */ }
    busy = false;
    if (!dlg?.open) return;
    render(at);
    ui.next.focus();
    setTimeout(() => { if (dlg?.open) bringIntoView(steps[at]); }, 400); // the player settles into its new size first
    announce(`${ctx.hasFile() ? "Sample clip loaded. " : ""}${plain(steps[at].text(ctx))}`);
  }

  // ---- where the step's control is
  function els(s) { return s.targets(ctx).map($).filter(shown); }
  function box(list) {
    if (!list.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const el of list) {
      const r = el.getBoundingClientRect();
      x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
    }
    // a control inside the settings card's scroller is only lit where that scroller shows it
    const sc = list[0].closest(".side .panels");
    if (sc && !list.some((el) => el.closest(".tabs"))) {
      const r = sc.getBoundingClientRect();
      y0 = Math.max(y0, r.top); y1 = Math.min(y1, r.bottom);
    }
    x0 -= PAD; y0 -= PAD; x1 += PAD; y1 += PAD;
    // never past the screen (a tall control on a phone is lit down to the edge)
    x0 = Math.max(x0, 4); y0 = Math.max(y0, 4); x1 = Math.min(x1, innerWidth - 4); y1 = Math.min(y1, innerHeight - 4);
    return y1 > y0 && x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }
  // Scroll the control to where the card won't cover it: centred in the room that's left (beside the card on a
  // desktop, above the bottom sheet on a phone); one taller than that room starts at its top. The settings card's own
  // scroller jumps (the dim hides it, the cut-out glides); the page scrolls smoothly unless motion is reduced.
  function bringIntoView(s) {
    const list = els(s); if (!list.length) return;
    const fit = (top, bottom, r) => { const gh = r.bottom - r.top, room = bottom - top; return gh <= room ? (r.top + r.bottom) / 2 - (top + bottom) / 2 : r.top - top; };
    const span = () => { let t = Infinity, b = -Infinity; for (const el of list) { const r = el.getBoundingClientRect(); t = Math.min(t, r.top); b = Math.max(b, r.bottom); } return { top: t - PAD, bottom: b + PAD }; };
    const sc = list[0].closest(".side .panels");
    if (sc && !list.some((el) => el.closest(".tabs"))) {
      const pr = sc.getBoundingClientRect();
      sc.scrollTop += fit(pr.top, pr.bottom, span());
    }
    const side = list[0].closest(".side");
    if (side && getComputedStyle(side).position === "sticky") return; // a desktop's settings card stays put
    const head = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 0;
    const top = head + EDGE, bottom = innerHeight - EDGE - (phone() ? ui.card.offsetHeight + GAP : 0);
    const dy = fit(top, bottom, span());
    if (Math.abs(dy) > 2) scrollBy({ top: dy, behavior: scrollBehavior() });
  }

  // ---- draw: the lit cut-out, the ring on the control you press, and the card beside them. Re-measured every frame
  // while the tour is open (smooth scrolls, the sample loading, a panel re-rendering), drawn only when it moved.
  function loop() {
    cancelAnimationFrame(raf);
    const tick = () => { if (!dlg?.open) return; draw(); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
  }
  function draw() {
    const s = steps[at];
    const r = box(els(s));
    const k = s.key?.(ctx), kEl = k ? $(k) : null;
    const kr = shown(kEl) ? kEl.getBoundingClientRect() : null;
    const sig = [r && [r.x, r.y, r.w, r.h].map(Math.round), kr && [kr.x, kr.y, kr.width, kr.height].map(Math.round), innerWidth, innerHeight, ui.card.offsetHeight].join();
    if (sig === last) return;
    last = sig;
    const sp = ui.spot.style;
    if (r) { ui.spot.hidden = false; sp.transform = `translate(${r.x}px, ${r.y}px)`; sp.width = `${r.w}px`; sp.height = `${r.h}px`; }
    else { ui.spot.hidden = false; sp.transform = `translate(${innerWidth / 2}px, ${innerHeight / 2}px)`; sp.width = "0px"; sp.height = "0px"; }
    ui.keyRing.hidden = !kr;
    if (kr) {
      const ks = ui.keyRing.style;
      ks.transform = `translate(${kr.left - 5}px, ${kr.top - 5}px)`; ks.width = `${kr.width + 10}px`; ks.height = `${kr.height + 10}px`;
    }
    place(r);
  }
  function place(r) {
    const c = ui.card, cs = c.style;
    const W = innerWidth, H = innerHeight;
    if (phone() || !r) {
      // a phone: a sheet along the bottom (the top, when the control is down there). Nothing to light: the middle.
      c.dataset.at = !r && !phone() ? "middle" : r && r.y + r.h / 2 > H * 0.55 ? "top" : "bottom";
      cs.left = cs.top = cs.right = cs.bottom = "";
      return;
    }
    c.dataset.at = "side";
    const cw = c.offsetWidth, ch = c.offsetHeight;
    let x, y;
    if (W - (r.x + r.w) - GAP >= cw + EDGE) { x = r.x + r.w + GAP; y = r.y; }          // to its right
    else if (r.x - GAP >= cw + EDGE) { x = r.x - GAP - cw; y = r.y; }                  // to its left
    else if (H - (r.y + r.h) - GAP >= ch + EDGE) { x = r.x; y = r.y + r.h + GAP; }      // under it
    else if (r.y - GAP >= ch + EDGE) { x = r.x; y = r.y - GAP - ch; }                  // over it
    else { x = W - cw - EDGE; y = H - ch - EDGE; }                                     // a corner, over the dim
    x = Math.max(EDGE, Math.min(x, W - cw - EDGE));
    y = Math.max(EDGE, Math.min(y, H - ch - EDGE));
    cs.left = `${Math.round(x)}px`; cs.top = `${Math.round(y)}px`; cs.right = cs.bottom = "auto";
  }

  // ---- the first-visit offer above the stage
  function offer(host) {
    if (!host) return;
    if (tourSeen()) { host.hidden = true; return; }
    const go = h("button.btn.primary.sm", { type: "button", onclick: () => { host.hidden = true; start(0); } }, icon("play"), "Show me around (6 steps)");
    const skip = h("button.btn.ghost.sm", { type: "button", onclick: () => {
      remember("skipped"); host.hidden = true;
      toast(ctx.hasFile() ? "Skipped. Tour, next to Shortcuts, shows it any time." : "Skipped. Take the tour, under the stage buttons, shows it any time.", "info");
      ctx.fallbackFocus?.();
    } }, "Skip");
    host.className = "tour-offer area-ai";
    host.setAttribute("role", "region");
    host.setAttribute("aria-labelledby", "tour-offer-h");
    host.replaceChildren(
      h("span.icon-tile.sm.bubble", { "aria-hidden": "true" }, icon("help")),
      h("p.tour-offer-t", {}, h("b", { id: "tour-offer-h" }, "New to Make?"), " ", h("span", {}, "See where everything is and what to press, in six quick steps.")),
      h("div.tour-offer-acts", {}, go, skip));
    host.hidden = false;
  }

  return { start, offer, get open() { return !!dlg?.open; } };
}
