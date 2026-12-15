// Chat looks (skins) as live mini-previews, drawn by the real overlay renderer (chat-overlay.js), so a tile is exactly
// what an export looks like. skinThumb() draws one tile (the Make workspace's skin picker uses it too); lookGallery()
// builds the Home hero deck's Look tab: a radio group of tiles, each the same chat moment in one look.
//
// tools/build_artifact.py inlines this file into the standalone Home bundle: keep its only import the line below.
import { ChatOverlay, DEFAULT_OVERLAY, SKINS } from "./chat-overlay.js";

// The thumbnail overlay: the chat fills the tile, still (no arrival animation), text scaled up for a small frame.
export const THUMB_OVERLAY = { layout: "landscape", width: 1, top: 0, bottom: 1, margin: 0, font_scale: 3.3, animate: false };

// what the chat sits on: a frame of video (cover-cropped) or, without one, a dusky gradient. See-through looks need it.
function backdrop(g, w, h, image) {
  const iw = image?.naturalWidth || 0, ih = image?.naturalHeight || 0;
  if (iw && ih) {
    const k = Math.max(w / iw, h / ih), cw = w / k, ch = h / k;
    g.drawImage(image, (iw - cw) / 2, (ih - ch) / 2, cw, ch, 0, 0, w, h);
    return;
  }
  const gr = g.createLinearGradient(0, 0, w, h);
  gr.addColorStop(0, "#3a4a6b"); gr.addColorStop(1, "#6b4a3a");
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}

// Draw `skin` over a backdrop into `canvas` (at its current pixel size) at chat time `t`. Draws now and again once the
// look's webfont has loaded. Returns redraw(), for after the canvas is resized or the backdrop image arrives.
export function skinThumb(canvas, chat, skin, { t = 1, overlay = {}, image = null } = {}) {
  const ov = new ChatOverlay(chat, { skin, ...THUMB_OVERLAY, ...overlay });
  const draw = () => {
    const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
    backdrop(g, w, h, image);
    ov.resize(w, h, true); ov.draw(g, t);
  };
  ov.ready().then(draw); draw();
  return draw;
}

// The Look tab gallery. `host` becomes a radio group of one tile per look (a button: the look drawn on a .lp-screen,
// its name as visible text under it); picking one calls onPick(id, values), values being the overlay settings that look
// writes (DEFAULT_OVERLAY + its own). The tiles exist from the start, so the deck never changes height; their canvases
// are drawn the first time the panel is shown, then only again when the tile size or the screen's pixel density
// changes. No animation loop: each tile is one still frame.
//   chat: the chat to draw · t: the moment (seconds) · image: an <img> to draw under the chat · panel: the tab panel
export function lookGallery(host, { chat, t, current = "replay", image = null, overlay = {}, panel = host, onPick }) {
  let selected = SKINS[current] ? current : "replay";
  const tiles = Object.entries(SKINS).map(([id, sk]) => {
    const cv = document.createElement("canvas");
    cv.setAttribute("aria-hidden", "true"); // decorative: the name below carries the meaning
    const screen = document.createElement("span");
    screen.className = "look-screen lp-screen";
    screen.append(cv);
    const name = document.createElement("span");
    name.className = "look-name";
    name.textContent = sk.label;
    const b = document.createElement("button");
    b.type = "button"; b.className = "look"; b.dataset.skin = id; b.title = sk.blurb;
    b.setAttribute("role", "radio");
    b.append(screen, name);
    b.addEventListener("click", () => pick(id));
    return { id, b, cv, draw: null };
  });
  host.setAttribute("role", "radiogroup");
  host.replaceChildren(...tiles.map((x) => x.b));

  const sync = () => tiles.forEach(({ id, b }) => {
    const on = id === selected;
    b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; // one tab stop: the chosen look
  });
  function pick(id) {
    if (id === selected) return;
    selected = id; sync();
    onPick?.(id, { ...DEFAULT_OVERLAY, ...SKINS[id].values });
  }
  sync();

  // the APG radio pattern: arrows (and Home / End) move to the next look and choose it; Enter / Space are the button's
  host.addEventListener("keydown", (e) => {
    const i = tiles.findIndex((x) => x.b === e.target);
    if (i < 0) return;
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const j = d ? (i + d + tiles.length) % tiles.length : e.key === "Home" ? 0 : e.key === "End" ? tiles.length - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    tiles[j].b.focus(); pick(tiles[j].id);
  });

  // ---- drawing: lazily, at the tile's real pixel size ----
  let size = "";
  const shown = () => !panel.classList.contains("off") && host.offsetWidth > 0;
  function render() {
    if (!shown()) return;
    const box = tiles[0].cv.getBoundingClientRect();
    if (!box.width) return;
    const dpr = Math.min(2, devicePixelRatio || 1), w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
    if (`${w}x${h}` === size) return;
    size = `${w}x${h}`;
    for (const x of tiles) {
      x.cv.width = w; x.cv.height = h;
      if (x.draw) x.draw();
      else x.draw = skinThumb(x.cv, chat, x.id, { t, image, overlay });
    }
  }
  const redraw = () => { size = ""; render(); };
  // first draw when the tab panel is first shown (the deck toggles .off on it)
  if (panel !== host) new MutationObserver(render).observe(panel, { attributes: true, attributeFilter: ["class"] });
  render();
  // a different tile size (rotating a phone, a breakpoint), debounced; drawn when next shown if hidden now
  let timer = 0;
  if ("ResizeObserver" in window) new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(render, 120); }).observe(tiles[0].cv);
  // a different pixel density (browser zoom, a window dragged to another screen)
  (function watchDpr() {
    const mq = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
    mq.addEventListener?.("change", () => { render(); watchDpr(); }, { once: true });
  })();
  // the backdrop frame arriving later
  if (image && !image.complete) image.addEventListener("load", () => { if (size) redraw(); }, { once: true });

  return {
    set(id) { if (SKINS[id] && id !== selected) { selected = id; sync(); } },
    get value() { return selected; },
    redraw,
  };
}
