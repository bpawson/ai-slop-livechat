// AI SLOP LIVECHAT overlay renderer (canvas). Same look and maths as slopchat/render.py; skins come from
// skins.js (generated from slopchat/skins.json), so a browser preview and an exported MP4 match.
// Stateless in time: draw(ctx, t) works for any t, so scrubbing / seeking / export all just call it.
//
//   const ov = new ChatOverlay(chatJson, { skin: "purple", side: "left" });
//   await ov.ready();                 // fonts for the skin
//   ov.resize(1920, 1080);            // the canvas/video pixel size
//   ov.draw(ctx, video.currentTime);

import { DEFAULT_OVERLAY, PORTRAIT_OVERLAY, SKINS } from "./skins.js";

export { DEFAULT_OVERLAY, PORTRAIT_OVERLAY, SKINS };

const BRAND = "#5bfd28", BRAND_INK = "#031400"; // the AI SLOP LIVECHAT pill (= --brand / --brand-ink, toxic slime: dark text 14:1); same as slopchat/render.py
const DRIPS = [[.16, .30, 7], [.30, .18, 4], [.62, .26, 8.5], [.84, .2, 5]]; // the pill's slime: [x along it, width x its height, length x scale]
const BADGES = { mod: "🔧", member: "⭐", real: "✅", creator: "🎥" }; // ✅ = a real viewer; 🎥 = the creator
const ROLE_COLORS = { // [on dark, on light]
  viewer: ["#b0b0b0", "#606068"], member: ["#ff85df", "#b0137f"], mod: ["#7896ff", "#2852d6"], real: ["#ffd666", "#b07400"],
  creator: ["#76ff54", "#1b6a14"], // the creator reads as the brand (slime; a deep slime on light panels, 6.7:1)
};
const VIVID = {
  dark: ["#ff4f4f", "#4f8bff", "#3ddc6a", "#ff7a3d", "#9acd32", "#ff4500", "#2ec27e", "#daa520", "#d2691e",
         "#5f9ea0", "#1e90ff", "#ff69b4", "#a26bff", "#00e68a", "#ffd23f"],
  light: ["#c81e1e", "#1d4ed8", "#15803d", "#c2410c", "#4d7c0f", "#b91c1c", "#047857", "#a16207", "#9a3412",
          "#0e7490", "#1d4ed8", "#be185d", "#6d28d9", "#047857", "#a16207"],
};
const EMOJI_FALLBACK = '"Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji"';
const FAMILIES = {
  noto: '"Noto Sans"', inter: '"Inter"', nunito: '"Nunito"', mono: '"JetBrains Mono"',
  pixel: '"Press Start 2P"', comic: '"Bangers"',
};
const FONT_CSS = "https://fonts.googleapis.com/css2?family=Noto+Sans:wght@400;500;700&family=Inter:wght@400..800" +
  "&family=Nunito:wght@400..900&family=JetBrains+Mono:wght@400..800&family=Press+Start+2P&family=Bangers&display=swap";
const fam = (f) => `${FAMILIES[f] || FAMILIES.noto}, ${EMOJI_FALLBACK}, system-ui, sans-serif`;

export const SKIN_KEYS = [...new Set(Object.values(SKINS).flatMap((s) => Object.keys(s.values)))];

// Choosing a skin writes its values into the overlay; after that every value is yours (settings.apply_skin).
export function applySkin(o, id) {
  const reset = Object.fromEntries(SKIN_KEYS.map((k) => [k, DEFAULT_OVERLAY[k]]));
  return { ...o, ...reset, ...(SKINS[id] || SKINS.replay).values, skin: SKINS[id] ? id : "replay" };
}

// Portrait videos get the vertical layout for placement keys still at their landscape default (settings.resolve_overlay).
export function resolveOverlay(o, W, H) {
  if (!(o.layout === "portrait" || ((o.layout || "auto") === "auto" && H > W))) return o;
  const out = { ...o };
  for (const [k, v] of Object.entries(PORTRAIT_OVERLAY)) if (o[k] === DEFAULT_OVERLAY[k]) out[k] = v;
  return out;
}

let fontLink = null;
export function ensureFonts() {
  if (typeof document === "undefined" || fontLink) return;
  fontLink = document.querySelector("link[data-slopchat-fonts]");
  if (fontLink) return;
  fontLink = Object.assign(document.createElement("link"), { rel: "stylesheet", href: FONT_CSS });
  fontLink.dataset.slopchatFonts = "";
  document.head.append(fontLink);
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(str) { // same as zlib.crc32 in render.py, so a chatter keeps their colour in every renderer
  let c = 0xffffffff;
  for (const b of new TextEncoder().encode(str)) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const isLight = (h) => { const [r, g, b] = rgb(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150; };
const rgba = (h, a) => `rgba(${rgb(h).join(",")},${a})`;
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

const mkCanvas = (w, h) => {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, w); c.height = Math.max(1, h);
  return c;
};

export class ChatOverlay {
  constructor(chat, overlay = {}) {
    this.chat = chat;
    // a partial overlay naming a skin gets that skin's values; explicit keys win
    this.o = { ...applySkin(DEFAULT_OVERLAY, overlay.skin || "replay"), ...overlay };
    this.msgs = [...chat.messages].sort((a, b) => a.t - b.t);
    this.times = this.msgs.map((m) => m.t);
    this.roles = Object.fromEntries((chat.crowd || []).map((u) => [u.name, u]));
    this.rows = new Map();
    this.W = this.H = 0;
    ensureFonts();
    if (typeof document !== "undefined" && document.fonts) // re-measure once webfonts arrive
      document.fonts.addEventListener("loadingdone", () => this.W && this.resize(this.W, this.H, true));
  }

  async ready() {
    if (typeof document === "undefined" || !document.fonts) return;
    const r = resolveOverlay(this.o, this.W || 1920, this.H || 1080);
    await Promise.all([r.name_weight, r.text_weight, 700].map((w) => document.fonts.load(`${w} 20px ${fam(r.font)}`).catch(() => {})));
    await document.fonts.load(`700 20px ${fam("noto")}`).catch(() => {});
    if (this.W) this.resize(this.W, this.H, true);
  }

  setOverlay(patch) {
    const base = patch.skin && patch.skin !== this.o.skin ? applySkin(this.o, patch.skin) : this.o;
    this.o = { ...base, ...patch };
    if (this.W) this.resize(this.W, this.H, true);
  }

  resize(W, H, force = false) {
    if (!force && W === this.W && H === this.H) return;
    const o = (this.r = resolveOverlay(this.o, W, H));
    const s = (Math.min(W, H) / 1080) * o.font_scale; // short side, so vertical video doesn't get giant text
    Object.assign(this, { W, H, s });
    this.pw = Math.round(W * o.width);
    this.ph = Math.round(H * o.bottom) - Math.round(H * o.top);
    const m = Math.round(W * o.margin);
    this.px = o.side === "left" ? m : W - m - this.pw;
    this.py = Math.round(H * o.top);
    this.textPx = Math.max(6, Math.round(o.text_size * s));
    this.lineH = Math.round(this.textPx * o.line_height);
    this.emojiPx = Math.round(this.textPx * 1.18);
    this.padX = Math.round(14 * s); this.padY = Math.round(5 * s);
    this.avatar = o.avatars ? Math.round(28 * s) : 0;
    this.gap = o.avatars ? Math.round(10 * s) : 0;
    const ground = o.bubbles && o.bubble_opacity > 0.5 ? o.bubble_color : o.opacity > 0.5 ? o.panel_color : "#141414";
    this.light = isLight(ground);
    this.stroke = Math.round(o.outline * s);
    this.bubPad = o.bubbles ? Math.round(9 * s) : 0;
    this.bubGap = o.bubbles ? Math.round(6 * s) : 0;
    this.headerH = Math.round(Math.max(46, 28 * o.label_scale + 18) * s);
    this.areaY0 = this.headerH + Math.round(4 * s);
    this.areaY1 = this.ph - Math.round(8 * s);
    this.fadeH = o.fade_top ? Math.min(this.areaY1 - this.areaY0, Math.round(48 * s)) : 0;
    this.rows.clear();
    this.pinCache = null;
    this.base = this._base();
    this.area = mkCanvas(this.pw, this.areaY1 - this.areaY0);
  }

  _font(family, weight, px) { return `${weight} ${px}px ${fam(family)}`; }

  _base() {
    const { s, pw, ph } = this, o = this.r;
    const c = mkCanvas(pw, ph), g = c.getContext("2d");
    const r = Math.round(o.radius * s);
    if (o.opacity > 0) { g.fillStyle = rgba(o.panel_color, o.opacity); g.beginPath(); g.roundRect(0, 0, pw, ph, r); g.fill(); }
    if (o.header && o.opacity > 0) {
      const tint = this.light ? "0,0,0" : "255,255,255";
      g.fillStyle = `rgba(${tint},0.063)`;
      g.beginPath(); g.roundRect(0, 0, pw, this.headerH, [r, r, 0, 0]); g.fill();
      g.fillStyle = `rgba(${tint},0.15)`;
      g.fillRect(0, this.headerH, pw, Math.max(1, Math.round(s)));
    }
    // the label: always present, the chat is openly AI
    const ls = o.label_scale, label = o.label || "AI SLOP LIVECHAT";
    g.font = this._font("noto", 700, Math.round(16 * s * ls));
    const tw = g.measureText(label).width, padx = Math.round(11 * s * ls), pill = Math.round(28 * s * ls);
    const x0 = this.padX, y0 = (this.headerH - pill) / 2;
    // a slime pill (= the site's header label): a glossy lip, four short drips that stay inside the chat's header, dark text
    const lw = tw + 2 * padx, room = Math.max(0, (this.headerH - pill) / 2 - s);
    g.fillStyle = BRAND; g.beginPath(); g.roundRect(x0, y0, lw, pill, pill / 2); g.fill();
    for (const [fx, fw, len] of DRIPS) {
      const w = Math.max(2, pill * fw), cx = x0 + lw * fx, h = Math.min(room, len * s * ls) + 3 * s;
      g.beginPath(); g.roundRect(cx - w / 2, y0 + pill - 3 * s, w, h, [0, 0, w / 2, w / 2]); g.fill();
    }
    g.fillStyle = "rgba(255,255,255,.5)"; g.beginPath(); g.roundRect(x0 + pill * .4, y0 + 2.5 * s * ls, lw - pill * .8, pill * .16, pill * .08); g.fill();
    g.fillStyle = BRAND_INK; g.textBaseline = "middle"; g.fillText(label, x0 + padx, this.headerH / 2 + s);
    const sub = o.sublabel || `${this.chat.label || this.chat.style} · AI-generated`;
    const sx = x0 + tw + 2 * padx + Math.round(12 * s), dot = Math.round(7 * s);
    g.fillStyle = this.chat.accent || "#fff";
    g.beginPath(); g.arc(sx + dot / 2, this.headerH / 2, dot / 2, 0, Math.PI * 2); g.fill();
    g.font = this._font("noto", 500, Math.round(14 * s));
    const floating = o.opacity <= 0.5;
    if (floating) { g.lineWidth = Math.round(4 * s); g.lineJoin = "round"; g.strokeStyle = "#000"; g.strokeText(sub, sx + dot + Math.round(7 * s), this.headerH / 2 + s); }
    g.fillStyle = floating ? "#c8c8d0" : this.light ? "#55555c" : "#aaaab2";
    g.fillText(sub, sx + dot + Math.round(7 * s), this.headerH / 2 + s);
    return c;
  }

  nameColor(user, role) {
    const mode = this.r.name_colors, li = this.light ? 1 : 0;
    if (role === "real" || role === "creator") return ROLE_COLORS[role][li]; // they always read as themselves
    if (mode === "vivid") { const pal = VIVID[this.light ? "light" : "dark"]; return pal[crc32(user) % pal.length]; }
    if (mode.startsWith("#")) return mode;
    return (ROLE_COLORS[role] || ROLE_COLORS.viewer)[li];
  }

  _row(i) {
    const hit = this.rows.get(i);
    if (hit) return hit;
    const c = this._drawRow(this.msgs[i]);
    this.rows.set(i, c);
    if (this.rows.size > 400) this.rows.delete(this.rows.keys().next().value);
    return c;
  }

  // A pinned message (chat.pinned: [{t_start, t_end, user, text}]): the normal row on a lit bar with a 📌.
  _pin(t) {
    const k = (this.chat.pinned || []).findIndex((p) => p.t_start <= t && t < p.t_end);
    if (k < 0) return null;
    if (this.pinCache?.k === k) return this.pinCache.c;
    const p = this.chat.pinned[k], s = this.s, pad = Math.round(4 * s);
    const row = this._drawRow({ t: p.t_start, user: p.user, text: p.text }, Math.round(this.textPx * 1.4));
    const c = mkCanvas(this.pw, row.height + 2 * pad), g = c.getContext("2d");
    g.fillStyle = rgba(this.r.panel_color, 0.92);
    g.strokeStyle = this.light ? "rgba(0,0,0,0.24)" : "rgba(255,255,255,0.24)";
    g.lineWidth = Math.max(1, Math.round(s));
    g.beginPath(); g.roundRect(Math.round(6 * s), 0, this.pw - Math.round(12 * s), c.height - 1, Math.round(10 * s)); g.fill(); g.stroke();
    g.drawImage(row, 0, pad);
    g.font = `${Math.round(this.textPx * 0.95)}px ${EMOJI_FALLBACK}`; g.textBaseline = "top";
    g.fillText("📌", this.pw - Math.round(this.textPx * 1.4) - Math.round(8 * s), pad + Math.round(4 * s));
    this.pinCache = { k, c };
    return c;
  }

  _drawRow(m, reserve = 0) {
    const o = this.r, u = this.roles[m.user] || { role: "viewer" };
    const { s, pw, padX, padY, lineH, textPx, bubPad: bp } = this;
    const x0 = padX + this.avatar + this.gap + bp, maxW = pw - x0 - padX - bp - reserve;
    const meas = mkCanvas(1, 1).getContext("2d");
    const nameFont = this._font(o.font, o.name_weight, textPx), textFont = this._font(o.font, o.text_weight, textPx);
    const emojiFont = `${textPx}px ${EMOJI_FALLBACK}`, text = o.text_color;
    // tokens: [text, font, colour]
    const toks = [];
    if (o.timestamps) toks.push([mmss(m.t) + " ", this._font(o.font === "pixel" ? "pixel" : "mono", 500, Math.max(6, Math.round(textPx * 0.78))), this.light ? "#6e6e76" : "#8c968c"]);
    const badge = (o.badges && BADGES[u.role]) || u.role === "real" || u.role === "creator";
    const name = [m.user + (o.colon ? ":" : ""), nameFont, this.nameColor(m.user, u.role)];
    if (o.colon) { if (badge) toks.push([BADGES[u.role], emojiFont, text], [" ", nameFont, text]); toks.push(name); }
    else { toks.push(name); if (badge) toks.push([" ", nameFont, text], [BADGES[u.role], emojiFont, text]); }
    toks.push([o.colon ? " " : "  ", textFont, text]);
    for (const w of m.text.match(/\S+\s*|\s+/g) || []) toks.push([w, textFont, text]);
    const lines = [[]], widths = [0];
    let x = 0;
    for (const t of toks) {
      meas.font = t[1];
      let w = meas.measureText(t[0]).width;
      if (w > maxW) { // one giant word: hard-break it
        let chunk = "";
        for (const ch of t[0]) {
          if (meas.measureText(chunk + ch).width + x > maxW && (chunk || lines.at(-1).length)) {
            if (chunk) { lines.at(-1).push([chunk, t[1], t[2]]); widths[widths.length - 1] += meas.measureText(chunk).width; }
            lines.push([]); widths.push(0); x = 0; chunk = "";
          }
          chunk += ch;
        }
        t[0] = chunk; w = meas.measureText(chunk).width;
      } else if (x + w > maxW && lines.at(-1).length && t[0].trim()) { lines.push([]); widths.push(0); x = 0; }
      if (!lines.at(-1).length && !t[0].trim()) continue;
      lines.at(-1).push(t); x += w; widths[widths.length - 1] += w;
    }
    const h = padY * 2 + lines.length * lineH + 2 * bp + this.bubGap;
    const c = mkCanvas(pw, h), g = c.getContext("2d");
    const top0 = padY + bp + Math.floor(this.bubGap / 2);
    if (o.bubbles) {
      const bh = lines.length * lineH + 2 * bp;
      g.fillStyle = rgba(o.bubble_color, o.bubble_opacity);
      g.beginPath();
      g.roundRect(x0 - bp, top0 - bp, Math.min(pw - padX, x0 + Math.max(...widths) + bp) - (x0 - bp), bh, Math.min(Math.round(o.radius * s), bh / 2));
      g.fill();
    }
    if (this.avatar) {
      const ay = top0 + (lineH - this.avatar) / 2, r = this.avatar / 2;
      g.fillStyle = u.avatar || "#607d8b";
      g.beginPath(); g.arc(padX + r, ay + r, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#fff"; g.font = this._font("noto", 700, Math.round(this.avatar * 0.5));
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText((m.user[0] || "?").toUpperCase(), padX + r, ay + r + s);
      g.textAlign = "left";
    }
    g.textBaseline = "middle";
    g.lineJoin = "round"; g.strokeStyle = o.outline_color; g.lineWidth = this.stroke * 2;
    lines.forEach((line, li) => {
      let lx = x0;
      const cy = top0 + li * lineH + lineH / 2 + s;
      for (const [txt, f, col] of line) {
        g.font = f;
        if (this.stroke && f !== emojiFont) g.strokeText(txt, lx, cy);
        g.fillStyle = col; g.fillText(txt, lx, cy);
        lx += g.measureText(txt).width;
      }
    });
    return c;
  }

  count(t) { // number of messages with time <= t (binary search)
    let lo = 0, hi = this.times.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.times[mid] <= t) lo = mid + 1; else hi = mid; }
    return lo;
  }

  // scroll: recent arrivals push the stack down by h*(1-p)^3; fade: newest rows drawn at opacity p
  _anim(t, n) {
    const alphas = new Map();
    if (!this.r.animate) return [0, alphas];
    const dur = this.r.anim_ms / 1000;
    let off = 0;
    for (let k = n - 1; k >= 0 && t - this.times[k] < dur; k--) {
      const p = (t - this.times[k]) / dur;
      if (this.r.anim === "fade") alphas.set(k, p);
      else off += this._row(k).height * Math.pow(1 - p, 3);
    }
    return [Math.min(off, this.areaY1 - this.areaY0), alphas];
  }

  draw(ctx, t) {
    if (!this.W) this.resize(ctx.canvas.width, ctx.canvas.height);
    const n = this.count(t), ah = this.areaY1 - this.areaY0;
    const a = this.area.getContext("2d");
    a.globalCompositeOperation = "source-over";
    a.clearRect(0, 0, this.pw, ah);
    const [off, alphas] = this._anim(t, n);
    let y = ah + off;
    for (let k = n - 1; k >= 0 && y > 0; k--) {
      const r = this._row(k);
      y -= r.height;
      if (y < ah) { a.globalAlpha = alphas.has(k) ? alphas.get(k) : 1; a.drawImage(r, 0, Math.round(y)); }
    }
    a.globalAlpha = 1;
    if (this.fadeH) { // fade the oldest lines out at the top
      const grad = a.createLinearGradient(0, 0, 0, this.fadeH);
      grad.addColorStop(0, "rgba(0,0,0,1)"); grad.addColorStop(1, "rgba(0,0,0,0)");
      a.globalCompositeOperation = "destination-out";
      a.fillStyle = grad; a.fillRect(0, 0, this.pw, this.fadeH);
    }
    ctx.drawImage(this.base, this.px, this.py);
    ctx.drawImage(this.area, this.px, this.py + this.areaY0);
    const pin = this._pin(t);
    if (pin) ctx.drawImage(pin, this.px, this.py + this.areaY0);
  }
}

// Keep a canvas laid over a <video> in sync with playback (preview mode, no rendering needed).
export function attachToVideo(video, canvas, overlay) {
  const ctx = canvas.getContext("2d");
  let raf = 0;
  const size = () => {
    const w = video.videoWidth || 1920, h = video.videoHeight || 1080;
    const scale = Math.min(1, 1280 / Math.max(w, h)); // preview at <=1280px; export uses full size
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    overlay.resize(canvas.width, canvas.height, true);
  };
  const tick = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    overlay.draw(ctx, video.currentTime);
    raf = requestAnimationFrame(tick);
  };
  video.addEventListener("loadedmetadata", size);
  if (video.readyState >= 1) size();
  overlay.ready().then(() => canvas.width && overlay.resize(canvas.width, canvas.height, true));
  raf = requestAnimationFrame(tick);
  return () => { cancelAnimationFrame(raf); video.removeEventListener("loadedmetadata", size); };
}
