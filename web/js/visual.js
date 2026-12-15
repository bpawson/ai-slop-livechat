// Visual-language helpers: the logo mark, illustrations and the visual components (feature card, step track,
// callout, stat chip, checklist, QR frame, media frame, visual FAQ). Re-exported from ui.js.
// CSS lives in css/app.css ("VISUAL LANGUAGE"); docs + copyable markup in /styleguide.html.
//
// Every helper returns a DOM node and takes plain options. `area` is one of ai | look | real | export | editor
// (sets the accent colour of that block). Text you pass is set as text (never parsed as HTML); pass a Node
// when you need markup.
import { icon } from "./icons.js";
import { ILLUSTRATIONS } from "./illustrations.js";

export { icon, iconMarkup, hydrateIcons, ICONS, ICON_NAMES, ICON_GROUPS, ALIASES } from "./icons.js";
export { ILLUSTRATIONS } from "./illustrations.js";

export const AREAS = ["ai", "look", "real", "export", "editor"];

function el(tag, cls, ...kids) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false && k !== "") n.append(k instanceof Node ? k : String(k));
  return n;
}
const areaCls = (area) => (area && AREAS.includes(area) ? ` area-${area}` : "");

// ---------- logo mark: the chat-bubble mascot's head, drawn as SVG so it is crisp at 24-40px ----------
const LOGO_SVG = `<svg class="logo-mark" viewBox="0 0 40 40" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">
<path d="M20 8.5c8.3 0 14 5.2 14 12s-5.7 12-14 12c-1.7 0-3.3-.2-4.8-.7L7.5 36l2-6.6C7.3 27.3 6 24.1 6 20.5c0-6.8 5.7-12 14-12z" fill="#5bfd28" stroke="#1c1233" stroke-width="2" stroke-linejoin="round"/>
<path d="M11.4 16.2c1.2-2.3 3.4-3.8 6.1-4.3" fill="none" stroke="#e2ffdc" stroke-width="2.2" stroke-linecap="round"/>
<ellipse cx="15.3" cy="20" rx="2.6" ry="3.1" fill="#fff"/><ellipse cx="24.7" cy="20" rx="2.6" ry="3.1" fill="#fff"/>
<circle cx="15.8" cy="20.6" r="1.6" fill="#1c1233"/><circle cx="25.2" cy="20.6" r="1.6" fill="#1c1233"/>
<circle cx="16.4" cy="19.7" r=".55" fill="#fff"/><circle cx="25.8" cy="19.7" r=".55" fill="#fff"/>
<path d="M16.6 25.4c2 1.9 4.8 1.9 6.8 0" fill="none" stroke="#1c1233" stroke-width="1.8" stroke-linecap="round"/>
<path d="M20 .6c.35 2 1.1 2.65 3 3-1.9.35-2.65 1.1-3 3-.35-1.9-1.1-2.65-3-3 1.9-.35 2.65-1 3-3z" fill="#ffd23f" stroke="#1c1233" stroke-width="1" stroke-linejoin="round"/>
</svg>`;
export function logoMark() {
  const t = document.createElement("template");
  t.innerHTML = LOGO_SVG.replace(/\n/g, "");
  return t.content.firstElementChild;
}

// ---------- illustrations ----------
/**
 * <picture class="illo"> with WebP + PNG fallback, intrinsic width/height (no layout shift) and lazy loading.
 * illustration("crowd-watches")                       meaningful: alt from the manifest
 * illustration("crowd-watches", { alt: "…" })         your own alt
 * illustration("mascot-wave", { decorative: true })   alt="" (when the text next to it says the same thing)
 * opts.size: "sm" | "md" | "lg" | "xl" (CSS widths 120/200/300/400) · opts.glow · opts.float · opts.eager
 */
export function illustration(name, { alt, decorative = false, size = "", glow = false, float = false, eager = false, className = "" } = {}) {
  const meta = ILLUSTRATIONS[name];
  if (!meta) { console.warn(`illustration: unknown "${name}"`); return el("span"); }
  const base = `/assets/illustrations/${name}`;
  const pic = el("picture", ["illo", size, glow && "glow", float && "float", className].filter(Boolean).join(" "));
  const src = document.createElement("source");
  src.type = "image/webp"; src.srcset = `${base}.webp`;
  const img = document.createElement("img");
  img.src = `${base}.png`; img.width = meta.w; img.height = meta.h;
  img.alt = decorative ? "" : (alt ?? meta.alt);
  img.decoding = "async";
  if (!eager) img.loading = "lazy";
  pic.append(src, img);
  return pic;
}

/** Icon in a tinted rounded square. opts: size "sm"|"lg", solid, bubble, label (makes the icon meaningful). */
export function iconTile(name, { area, size = "", solid = false, bubble = false, label = "" } = {}) {
  return el("span", ["icon-tile", size, solid && "solid", bubble && "bubble"].filter(Boolean).join(" ") + areaCls(area), icon(name, { label }));
}

// ---------- feature card ----------
/**
 * featureCard({ area: "export", icon: "export" | illo: "export-share", title, body, href, linkText, horizontal, tinted })
 * With href the whole card is clickable through one real link (a.stretched), named by the title.
 */
export function featureCard({ area, icon: ico, illo, title, body = "", href, linkText = "", horizontal = false, tinted = false, headingLevel = 3 } = {}) {
  const card = el("article", ["feature-card", horizontal && "horizontal", tinted && "tinted"].filter(Boolean).join(" ") + areaCls(area));
  const vis = illo ? illustration(illo, { decorative: true }) : ico ? iconTile(ico) : null;
  const h = el(`h${headingLevel}`, "", href ? Object.assign(el("a", "stretched", title), { href }) : title);
  const text = el("div", "", h, body ? (body instanceof Node ? body : el("p", "", body)) : null,
    href && linkText ? el("span", "more", linkText, icon("arrow-right")) : null);
  if (horizontal) card.append(vis || "", text);
  else card.append(vis || "", ...text.childNodes);
  return card;
}

// ---------- step track ----------
/**
 * stepTrack([{ title, body, icon | illo, meta, area }], { area, vertical, connected, headingLevel })
 * Renders an <ol> (the numbers come from CSS counters, so screen readers hear "list, 4 items" + each step in order).
 */
export function stepTrack(steps, { area, vertical = false, connected = false, headingLevel = 3 } = {}) {
  const ol = el("ol", ["step-track", vertical && "vertical", connected && "connected"].filter(Boolean).join(" ") + areaCls(area));
  for (const s of steps) {
    const vis = s.illo ? illustration(s.illo, { decorative: true }) : s.icon ? iconTile(s.icon, { size: "lg", bubble: true }) : null;
    ol.append(el("li", areaCls(s.area).trim(),
      vis ? el("span", "step-visual", vis) : null,
      el(`h${headingLevel}`, "", s.title),
      s.body ? el("p", "", s.body) : null,
      s.meta ? el("span", "step-meta", s.metaIcon ? icon(s.metaIcon) : null, s.meta) : null));
  }
  return ol;
}

// ---------- callout ----------
/** callout({ area | tone: "tip"|"warn"|"danger", icon, title, body }) — role=note so it is announced as an aside. */
// (tone classes are .tone-tip/.tone-warn/.tone-danger: a plain .tip class is the tooltip)
export function callout({ area, tone = "", icon: ico, title = "", body = "" } = {}) {
  const defIcon = { tip: "sparkle", warn: "warning", danger: "warning" }[tone] || "info";
  const box = el("div", ["callout", tone && `tone-${tone}`].filter(Boolean).join(" ") + areaCls(area));
  box.setAttribute("role", "note");
  box.append(el("span", "callout-ico", icon(ico || defIcon)),
    el("div", "", title ? el("span", "callout-title", title) : null, body instanceof Node ? body : el("p", "", body)));
  return box;
}

// ---------- stat chip ----------
/** statChip({ icon, value, label, area, big }) — value is read before label ("10 free minutes"). */
export function statChip({ icon: ico, value, label, area, big = false } = {}) {
  return el("div", `stat-chip${big ? " big" : ""}${areaCls(area)}`, ico ? iconTile(ico) : null, el("div", "", el("b", "", value), el("span", "", label)));
}

// ---------- badge ----------
/** badge(text, { area, variant: "accent"|"tint"|"outline"|"dot"|"live", icon }) */
export function badge(text, { area, variant = "tint", icon: ico } = {}) {
  return el("span", `badge ${variant}${areaCls(area)}`, ico ? icon(ico) : null, text);
}

// ---------- checklist (setup progress) ----------
/**
 * checklist([{ label, hint, state: "done"|"current"|"todo", action: Node }], { area, title })
 * Returns a wrapper with a heading row ("2 of 4 done" + progress bar) and the list. State is announced in words
 * ("Done", "Next", "To do") because the tick alone is colour/shape only. Call .update(items) to re-render.
 */
export function checklist(items, { area, title = "Setup", headingLevel = 3 } = {}) {
  const wrap = el("div", `checklist-wrap${areaCls(area)}`);
  const render = (list) => {
    const done = list.filter((i) => i.state === "done").length;
    const bar = el("div", "progress", el("i"));
    bar.firstChild.style.width = `${list.length ? (done / list.length) * 100 : 0}%`;
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", `${title} progress`);
    bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", String(list.length)); bar.setAttribute("aria-valuenow", String(done));
    bar.setAttribute("aria-valuetext", `${done} of ${list.length} done`);
    const head = el("div", "checklist-head", el(`h${headingLevel}`, "", title), el("span", "small muted", `${done} of ${list.length} done`), bar);
    head.firstChild.style.margin = "0";
    const ol = el("ol", `checklist${areaCls(area)}`);
    for (const it of list) {
      const st = it.state || "todo";
      const li = el("li", "",
        el("span", "cl-mark", icon(st === "done" ? "check" : st === "current" ? "arrow-right" : "check")),
        el("div", "", el("b", "", el("span", "sr-only", { done: "Done: ", current: "Next: ", todo: "To do: " }[st]), it.label),
          it.hint ? el("span", "cl-hint", it.hint) : null),
        it.action || null);
      li.dataset.state = st;
      if (st === "current") li.setAttribute("aria-current", "step");
      ol.append(li);
    }
    wrap.replaceChildren(head, ol);
  };
  render(items);
  wrap.update = render;
  return wrap;
}

// ---------- QR frame ----------
/** qrFrame({ code: <svg>|<img>|<canvas>, title, caption, area }) — the code always sits on white with a quiet zone. */
export function qrFrame({ code, title = "", caption = "", area } = {}) {
  return el("figure", `qr-frame${areaCls(area)}`, el("div", "qr-code", code || ""),
    title || caption ? el("figcaption", "qr-caption", title ? el("b", "", title) : null, caption) : null);
}

// ---------- media frame ----------
/**
 * mediaFrame({ src | poster | video: Node, alt, chat: [{ who, text, real, color }], phone, green, label })
 * A device/video frame with the chat-overlay look. The overlay is decorative sample chat: it is aria-hidden, and
 * `alt` (required for meaning) should describe the whole picture, e.g. "A gaming clip with AI chat on the right".
 */
export function mediaFrame({ src, alt = "", video, chat = [], phone = false, green = false, label = true, bar = !phone } = {}) {
  const fig = el("figure", ["media-frame", phone && "phone", green && "green"].filter(Boolean).join(" "));
  fig.style.margin = "0";
  const screen = el("div", "mf-screen");
  if (video) screen.append(video);
  else if (src) { const img = el("img"); img.src = src; img.alt = alt; img.loading = "lazy"; img.decoding = "async"; screen.append(img); }
  else if (alt) { screen.setAttribute("role", "img"); screen.setAttribute("aria-label", alt); }
  if (chat.length) {
    const box = el("div", "mf-chat");
    box.setAttribute("aria-hidden", "true");
    for (const m of chat) {
      const p = el("p", m.real ? "real" : "", el("b", "", m.who), m.text);
      if (m.color) p.firstChild.style.setProperty("--c", m.color);
      box.append(p);
    }
    screen.append(box);
  }
  if (label) { const l = el("span", "ai-label", icon("sparkle"), "AI slop livechat"); l.setAttribute("aria-hidden", "true"); screen.append(l); }
  if (bar) { const b = el("div", "mf-bar", el("i"), el("i"), el("i")); b.setAttribute("aria-hidden", "true"); fig.append(b); }
  fig.append(screen);
  return fig;
}

// ---------- visual FAQ ----------
/** faqVisual([{ q, a (string|Node), icon, area, open }]) — native <details>, so it works without JS too. */
export function faqVisual(items, { area } = {}) {
  const wrap = el("div", `faq-visual${areaCls(area)}`);
  for (const it of items) {
    const d = el("details", areaCls(it.area).trim(), el("summary", "", iconTile(it.icon || "help"), el("span", "", it.q)),
      el("div", "faq-a", it.a instanceof Node ? it.a : el("p", "", it.a)));
    if (it.open) d.open = true;
    wrap.append(d);
  }
  return wrap;
}

/** Sample chat-bubble line (decorative by default). */
export function chatBubble(text, { who = "", area, accent = false, right = false } = {}) {
  return el("span", ["chat-bubble", accent && "accent", right && "right"].filter(Boolean).join(" ") + areaCls(area), who ? el("span", "who", who) : null, text);
}

