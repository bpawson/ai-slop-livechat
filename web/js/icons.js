// AI Slop Livechat icon set: hand-drawn 24px stroke icons, one style (2px round strokes, ~2px corner radii,
// 1.5-3px optical padding). Generic glyphs only: no third-party logos.
//
//   import { icon } from "./icons.js";
//   button.append(icon("export"));                          // decorative: aria-hidden, focusable=false
//   status.append(icon("warning", { label: "Warning" }));  // meaningful: role=img + <title>
//   icon("crowd", { size: 32, strokeWidth: 1.75, className: "ico-lg" })
//
// Static HTML (no JS): <svg class="ico" aria-hidden="true"><use href="/assets/icons.svg#i-video"></use></svg>
// (the sprite is generated from this file: node tools/build_icon_sprite.mjs).
// In HTML that loads this module you can also write <span data-icon="video"></span> and call hydrateIcons().

const D = (s) => s.split(" | ").map((d) => `<path d="${d}"/>`).join("");
const C = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
const R = (x, y, w, hh, rx) => `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="${rx}"/>`;
const BUBBLE = "M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H9.5L4 20.5z";
const SPARK = (x, y, s) => { // a four-point sparkle centred on x,y with radius s
  const k = s * 0.32;
  return `M${x} ${y - s}C${x + k * 0.3} ${y - k} ${x + k} ${y - k * 0.3} ${x + s} ${y}C${x + k} ${y + k * 0.3} ${x + k * 0.3} ${y + k} ${x} ${y + s}`
    + `C${x - k * 0.3} ${y + k} ${x - k} ${y + k * 0.3} ${x - s} ${y}C${x - k} ${y - k * 0.3} ${x - k * 0.3} ${y - k} ${x} ${y - s}z`;
};

/** name -> inner SVG markup (24x24 viewBox, stroke = currentColor). Grouped by product area for the style guide. */
export const ICONS = {
  // video & watching
  video: R(2.5, 6, 13.5, 12, 3) + D("M16 10.25l5.5-3.25v10l-5.5-3.25"),
  film: R(3, 3, 18, 18, 2.5) + D("M7.5 3v18 | M16.5 3v18 | M3 7.5h4.5 | M3 12h18 | M3 16.5h4.5 | M16.5 7.5H21 | M16.5 16.5H21"),
  "file-video": D("M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z | M14 3v5h5 | M10.5 11.5v5l4-2.5z"),
  play: C(12, 12, 9.25) + D("M10 8.5v7l6-3.5z"),
  watch: R(2.5, 4, 19, 13, 2.5) + D("M10.25 8v5l4.25-2.5z | M8 21h8 | M12 17v4"),
  shorts: R(7, 2.5, 10, 19, 2.5) + D("M11 9.25v5.5l4-2.75z"),
  "green-screen": R(3, 4, 18, 14, 2.5) + C(12, 9.5, 2.25) + D("M7.5 18a4.5 4.5 0 0 1 9 0 | M3 21h18"),
  image: R(3, 4, 18, 16, 2.5) + C(8.5, 9.5, 1.75) + D("M21 15.5l-5-5L6.5 20"),
  mic: R(9, 2.5, 6, 11.5, 3) + D("M5.5 11a6.5 6.5 0 0 0 13 0 | M12 17.5V21"),
  eye: D("M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z") + C(12, 12, 3),

  // getting a video in
  upload: D("M7 18.5a4.5 4.5 0 0 1-.9-8.9 6 6 0 0 1 11.6-1.4A4 4 0 0 1 17 18.5 | M12 12.5v8 | M9 15.5l3-3 3 3"),
  pick: D("M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z | M12 11v5.5 | M9.25 13.75h5.5"),
  paste: D("M9 3.5h6a1 1 0 0 1 1 1V6a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z | M16 5h1.5A1.5 1.5 0 0 1 19 6.5v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5v-13A1.5 1.5 0 0 1 6.5 5H8 | M9 12h6 | M9 16h4"),
  link: D("M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1 | M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"),

  // AI & crowds
  sparkle: D(SPARK(11, 13, 8.5) + " | M19 2.5v4 | M17 4.5h4"),
  "ai-chat": D(BUBBLE + " | " + SPARK(12, 9.5, 3.75)),
  chat: D(BUBBLE + " | M8.5 9.5h.01 | M12 9.5h.01 | M15.5 9.5h.01"),
  crowd: D("M3 5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2H7.5L3 17z | M19 8h.5A1.5 1.5 0 0 1 21 9.5V21l-3.5-3H11a1.5 1.5 0 0 1-1.5-1.5V16.5 | M7 8.25h.01 | M9.5 8.25h.01 | M12 8.25h.01"),
  palette: D("M12 3a9 9 0 0 0 0 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8z | M7.5 11.5h.01 | M9.5 7.5h.01 | M14.5 7.5h.01 | M17 11h.01"),
  layers: D("M12 3l9 4.75-9 4.75-9-4.75z | M3 12.25l9 4.75 9-4.75 | M3 16.5l9 4.75 9-4.75"),
  edit: D("M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z | M13.5 6.5l4 4"),
  pin: D("M9 3h6 | M10 3v5.5L7 12v2h10v-2l-3-3.5V3 | M12 14v7"),
  scissors: C(6, 6, 2.75) + C(6, 18, 2.75) + D("M20 4L8.2 15.8 | M14.5 14.5L20 20 | M8.2 8.2L12 12"),
  zap: D("M13 2.5L4.5 13.5H12l-1 8 8.5-11H12z"),

  // exporting & sharing
  export: D("M12 14V3 | M8 7l4-4 4 4 | M8.5 10H6.5A2.5 2.5 0 0 0 4 12.5v6A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5v-6a2.5 2.5 0 0 0-2.5-2.5h-2"),
  download: D("M12 3.5v11 | M7.5 10l4.5 4.5 4.5-4.5 | M4 15.5v2.5A2.5 2.5 0 0 0 6.5 20.5h11a2.5 2.5 0 0 0 2.5-2.5v-2.5"),
  share: C(18, 5.5, 2.5) + C(6, 12, 2.5) + C(18, 18.5, 2.5) + D("M8.2 10.8l7.6-4.1 | M8.2 13.2l7.6 4.1"),
  external: D("M14 4h6v6 | M20 4l-9 9 | M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4"),
  code: D("M8.5 7L3.5 12l5 5 | M15.5 7l5 5-5 5"),
  qr: R(3, 3, 7, 7, 1.5) + R(14, 3, 7, 7, 1.5) + R(3, 14, 7, 7, 1.5) + D("M6.5 6.5h.01 | M17.5 6.5h.01 | M6.5 17.5h.01 | M14 14h3v3 | M21 14v.01 | M14 21h.01 | M17.5 21H21v-3.5"),
  copy: R(8, 8, 12.5, 12.5, 2.5) + D("M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"),
  mail: R(3, 5, 18, 14, 2.5) + D("M4 7l8 6 8-6"),

  // community & real viewers
  server: R(3, 3, 18, 18, 6) + D("M10.25 8l-1 8 | M15 8l-1 8 | M7.75 10.75h9 | M7.25 13.75h9"),
  "video-comments": R(2, 3, 13, 9.5, 2.5) + D("M7.5 5.75v4l3.25-2z | M12 15.5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-4l-4 2.5z"),
  webhook: C(6, 17, 2.5) + C(18, 17, 2.5) + C(12, 6, 2.5) + D("M8.5 17h7 | M10.8 8.2L7.2 14.8 | M13.2 8.2l3.6 6.6"),
  user: C(12, 8, 4) + D("M4.5 20.5a7.5 7.5 0 0 1 15 0"),
  users: C(9, 8, 3.5) + D("M2.5 20a6.5 6.5 0 0 1 13 0 | M16 4.6a3.5 3.5 0 0 1 0 6.8 | M18 14.2a6.5 6.5 0 0 1 3.5 5.8"),
  heart: D("M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"),
  star: D("M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"),
  globe: C(12, 12, 9) + D("M3 12h18 | M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z"),

  // account, money, time
  "sign-in": D("M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4 | M3 12h11 | M10 8l4 4-4 4"),
  "sign-out": D("M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4 | M21 12H10 | M17 8l4 4-4 4"),
  lock: R(4.5, 10.5, 15, 10, 2.5) + D("M8 10.5v-3a4 4 0 0 1 8 0v3 | M12 14.5v2"),
  unlock: R(4.5, 10.5, 15, 10, 2.5) + D("M8 10.5v-3a4 4 0 0 1 7.7-1.5 | M12 14.5v2"),
  shield: D("M12 3l7.5 3v5.5c0 4.5-3.2 8.3-7.5 9.5-4.3-1.2-7.5-5-7.5-9.5V6z | M9 12l2 2 4-4"),
  clock: C(12, 12, 9) + D("M12 7v5l3.5 2"),
  timer: C(12, 13.5, 7.5) + D("M12 10v3.5l2 1.5 | M10 2.5h4 | M18.5 6.5l1.5-1.5"),
  coins: C(15, 15, 6) + C(15, 15, 2.5) + D("M9.1 14.4A6 6 0 1 1 14.4 9.1"),
  calendar: R(3.5, 5, 17, 15.5, 2.5) + D("M3.5 10h17 | M8 3v4 | M16 3v4"),
  settings: D("M4 6h9 | M17 6h3 | M4 12h3 | M11 12h9 | M4 18h11 | M19 18h1") + C(15, 6, 2) + C(9, 12, 2) + C(17, 18, 2),

  // status
  check: D("M5 12.5l4.5 4.5L19 7.5"),
  "check-circle": C(12, 12, 9) + D("M8 12.5l3 3 5-6"),
  warning: D("M10.3 4.1L2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.1a2 2 0 0 0-3.4 0z | M12 9.5v4 | M12 17h.01"),
  info: C(12, 12, 9) + D("M12 11v5.5 | M12 7.75h.01"),
  help: C(12, 12, 9) + D("M9.4 9.3a2.7 2.7 0 0 1 5.2 1c0 1.8-2.6 2.6-2.6 2.6v.6 | M12 16.75h.01"),

  // interface
  "arrow-right": D("M5 12h14 | M13 6l6 6-6 6"),
  "arrow-left": D("M19 12H5 | M11 6l-6 6 6 6"),
  "chevron-right": D("M9 6l6 6-6 6"),
  "chevron-left": D("M15 6l-6 6 6 6"),
  "chevron-down": D("M6 9l6 6 6-6"),
  "chevron-up": D("M6 15l6-6 6 6"),
  close: D("M6 6l12 12 | M18 6L6 18"),
  plus: D("M12 5v14 | M5 12h14"),
  minus: D("M5 12h14"),
  search: C(11, 11, 6.5) + D("M20 20l-4.3-4.3"),
  menu: D("M4 6.5h16 | M4 12h16 | M4 17.5h16"),
  more: C(5, 12, 1) + C(12, 12, 1) + C(19, 12, 1),
  refresh: D("M20 11a8 8 0 0 0-14.3-4.3L4 8.5 | M4 4v4.5h4.5 | M4 13a8 8 0 0 0 14.3 4.3l1.7-1.8 | M20 20v-4.5h-4.5"),
  trash: D("M4 7h16 | M9.5 7V4.5h5V7 | M6 7l1 12.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 7 | M10 11v6 | M14 11v6"),
  phone: R(7, 2.5, 10, 19, 2.5) + D("M11 18.5h2"),
};

/** Friendlier names that point at the same drawing. */
export const ALIASES = {
  ai: "sparkle", "ai-badge": "sparkle", look: "palette", skin: "palette", folder: "pick", file: "file-video",
  "green-screen-overlay": "green-screen", gs: "green-screen", privacy: "shield", minutes: "coins", time: "clock",
  timing: "clock", "check-list": "check-circle", success: "check-circle", error: "warning", question: "help",
  community: "server", discord: "server", youtube: "video-comments", comments: "video-comments", x: "close",
  "sign-up": "sign-in", login: "sign-in", logout: "sign-out", "open": "external", embed: "code", json: "code",
  short: "shorts", vertical: "shorts", reel: "film", clip: "film", account: "user", team: "users", favourite: "heart",
  "real-viewers": "users", cut: "scissors", trim: "scissors", gear: "settings", key: "lock",
};

/** Area each icon belongs to (style guide grouping + default tint). */
export const ICON_GROUPS = {
  "Video & watching": ["video", "film", "file-video", "play", "watch", "shorts", "green-screen", "image", "mic", "eye"],
  "Getting a video in": ["upload", "pick", "paste", "link"],
  "AI & crowds": ["sparkle", "ai-chat", "chat", "crowd", "palette", "layers", "edit", "pin", "scissors", "zap"],
  "Export & share": ["export", "download", "share", "external", "code", "qr", "copy", "mail"],
  "Community & real viewers": ["server", "video-comments", "webhook", "user", "users", "heart", "star", "globe"],
  "Account, money & time": ["sign-in", "sign-out", "lock", "unlock", "shield", "clock", "timer", "coins", "calendar", "settings"],
  "Status": ["check", "check-circle", "warning", "info", "help"],
  "Interface": ["arrow-right", "arrow-left", "chevron-right", "chevron-left", "chevron-down", "chevron-up", "close", "plus", "minus", "search", "menu", "more", "refresh", "trash", "phone"],
};

export const ICON_NAMES = Object.keys(ICONS);
export const resolveIcon = (name) => (ICONS[name] ? name : ALIASES[name] && ICONS[ALIASES[name]] ? ALIASES[name] : null);

let uid = 0;
const escAttr = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/**
 * SVG markup string (for templates and the sprite builder). Unknown names render the "help" glyph and warn once.
 * opts: size (px number or CSS length; default: 1.25em of the surrounding text via CSS), label (accessible name; omit for decorative), strokeWidth (2),
 * className (added after "ico").
 */
export function iconMarkup(name, { size, label = "", strokeWidth = 2, className = "" } = {}) {
  let key = resolveIcon(name);
  if (!key) { if (typeof console !== "undefined") console.warn(`icons.js: unknown icon "${name}"`); key = "help"; }
  // no size: 24 in the attributes (no-CSS fallback) and CSS sizes it at 1.25em of the text (or --ico-size)
  const dim = size === undefined ? "24" : typeof size === "number" ? String(size) : escAttr(size);
  const style = size === undefined ? "" : ` style="--ico-size:${typeof size === "number" ? size + "px" : escAttr(size)}"`;
  const cls = `ico ico-${key}${className ? " " + escAttr(className) : ""}`;
  const a11y = label
    ? `role="img" aria-labelledby="ico-t-${++uid}"><title id="ico-t-${uid}">${escAttr(label)}</title>`
    : `aria-hidden="true">`;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="${cls}"${style} width="${dim}" height="${dim}" viewBox="0 0 24 24" fill="none" `
    + `stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" focusable="false" ${a11y}`
    + `${ICONS[key]}</svg>`;
}

/** An inline <svg> element. Decorative by default (aria-hidden); pass {label} when the icon alone carries meaning. */
export function icon(name, opts = {}) {
  const t = document.createElement("template");
  t.innerHTML = iconMarkup(name, opts);
  return t.content.firstElementChild;
}

/**
 * Replace <span data-icon="name" data-label="optional" data-size="20"></span> placeholders under root with icons.
 * The placeholder's classes are kept on the svg.
 */
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll("[data-icon]:not(svg)")) {
    const svg = icon(el.dataset.icon, {
      label: el.dataset.label || "", size: el.dataset.size ? (isNaN(+el.dataset.size) ? el.dataset.size : +el.dataset.size) : undefined,
      strokeWidth: el.dataset.stroke ? +el.dataset.stroke : 2, className: el.className || "",
    });
    el.replaceWith(svg);
  }
}
