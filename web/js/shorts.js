// "Make Shorts": suggest the best 3-5 moments of a chat as 15-60 s vertical clips, let the creator adjust start/end,
// crop and a hook caption, preview it live, and export a 9:16 MP4 (WebCodecs, on this device).
import { h, fmtTime, fmtBytes, icon, emptyState } from "./ui.js";
import { announce, progressAnnouncer, radioGroup, undoToast, scrollBehavior, planLock } from "./onboarding.js";
import { ChatOverlay } from "./chat-overlay.js";
import * as exporter from "./export.js";

// reason chips wear the colour of what caused them: real viewers gold, your own lines orange, chat energy slime
const reasonArea = (r) => (/real/.test(r) ? "real" : /your/.test(r) ? "editor" : /big moment/.test(r) ? "look" : "ai");
const playLabel = (on) => [icon(on ? "close" : "play"), on ? "Stop preview" : "Preview"];
const MIN_LEN = 15, MAX_LEN = 60, DEFAULT_LEN = 30;
const DEV_HOST = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname); // test hooks only on a local dev server

// ---------------------------------------------------------------- scoring
function smooth(a, r) { // box blur, twice (≈ gaussian)
  let x = a;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Array(x.length).fill(0);
    let s = 0;
    for (let i = 0; i < x.length + r; i++) {
      if (i < x.length) s += x[i];
      if (i - 2 * r - 1 >= 0) s -= x[i - 2 * r - 1];
      const c = i - r;
      if (c >= 0 && c < x.length) out[c] = s / (2 * r + 1);
    }
    x = out;
  }
  return x;
}

/**
 * Best moments of a chat. score(t) = smoothed chat density (filler counts less) + spam waves + real ✅ comments
 * (+ the analysis hype curve when we have it: [[t, hype0-10], ...]). Peaks are picked greedily without overlap,
 * each grown into a 15-60 s clip with a few seconds of lead-in.
 * -> [{start, end, peak, heat 0-100, reasons: [..], hook}]
 */
export function suggestMoments(chat, duration, { hype = null, count = 5 } = {}) {
  const n = Math.max(1, Math.ceil(duration || chat?.duration || 0));
  if (!chat?.messages?.length || n < MIN_LEN) return [];
  const dens = new Array(n).fill(0), spam = new Array(n).fill(0), real = new Array(n).fill(0), mine = new Array(n).fill(0);
  for (const m of chat.messages) {
    const i = Math.floor(m.t); if (i < 0 || i >= n) continue;
    dens[i] += m.kind === "filler" ? 0.6 : 1;
    if (m.kind === "spam") spam[i]++;
    if (m.kind === "real") real[i]++;
    if (m.kind === "creator") mine[i]++;
  }
  const sd = smooth(dens, 3), ss = smooth(spam, 3), sr = smooth(real, 6), sc = smooth(mine, 6);
  const mean = sd.reduce((a, b) => a + b, 0) / n || 1;
  const hy = new Array(n).fill(0);
  if (hype?.length) for (let i = 0; i < n; i++) { // nearest sample
    let best = null; for (const [t, v] of hype) if (best === null || Math.abs(t - i) < Math.abs(best[0] - i)) best = [t, v];
    hy[i] = best && Math.abs(best[0] - i) < 8 ? best[1] / 10 : 0;
  }
  const score = sd.map((d, i) => d + 1.6 * ss[i] + 2.5 * mean * Math.min(1, sr[i] * 4) + 1.5 * mean * Math.min(1, sc[i] * 4) + 0.8 * mean * hy[i]);
  const order = [...score.keys()].sort((a, b) => score[b] - score[a]);
  // short videos get shorter clips, so a 45 s video still yields a few moments
  const cap = Math.max(MIN_LEN, Math.min(MAX_LEN, n / 3)), want = Math.min(DEFAULT_LEN, cap);
  const top = score[order[0]] || 1;
  const picks = [];
  for (const i of order) {
    if (picks.length >= count || score[i] < top * 0.3) break;
    if (picks.some((p) => i >= p.start - 4 && i < p.end + 4)) continue;
    // grow around the peak while the chat stays hot
    let s = i, e = i;
    while (s > 0 && score[s - 1] > score[i] * 0.45 && i - s < cap * 0.4) s--;
    while (e < n - 1 && score[e + 1] > score[i] * 0.45 && e - i < cap * 0.5) e++;
    let start = Math.max(0, s - Math.min(6, cap * 0.2)), end = Math.min(n, e + Math.min(5, cap * 0.15));
    if (end - start < want) { const pad = (want - (end - start)) / 2; start = Math.max(0, start - pad); end = Math.min(n, start + want); start = Math.max(0, end - want); }
    if (end - start > cap) { start = Math.max(start, Math.min(i - cap * 0.4, end - cap)); end = start + cap; }
    if (picks.some((p) => start < p.end && end > p.start)) { // overlaps a better one: try to slide clear
      const prev = picks.find((p) => start < p.end && end > p.start);
      if (i >= prev.end) start = prev.end; else end = prev.start;
      if (end - start < MIN_LEN) continue;
    }
    const inWin = chat.messages.filter((m) => m.t >= start && m.t < end);
    const reasons = [];
    const nSpam = inWin.filter((m) => m.kind === "spam").length, nReal = inWin.filter((m) => m.kind === "real").length;
    if (nSpam >= 3) reasons.push("spam wave");
    if (nReal) reasons.push(`${nReal} real ✅`);
    if (inWin.some((m) => m.kind === "creator")) reasons.push("your lines");
    if (hy[i] >= 0.7) reasons.push("big moment");
    if (sd[i] > mean * 1.6) reasons.push("chat goes fast");
    picks.push({ start: round1(start), end: round1(end), peak: i, heat: Math.round((score[i] / top) * 100), reasons, hook: hookFor(inWin, i) });
  }
  return picks.sort((a, b) => b.heat - a.heat);
}
const round1 = (x) => Math.round(x * 10) / 10;

function hookFor(msgs, peak) {
  const spam = new Map();
  for (const m of msgs) if (m.kind === "spam") spam.set(m.text, (spam.get(m.text) || 0) + 1);
  const wave = [...spam.entries()].sort((a, b) => b[1] - a[1])[0];
  if (wave && wave[1] >= 3) return `chat: ${wave[0]}`.slice(0, 70);
  const ai = msgs.filter((m) => m.kind === "ai" && m.text.length >= 8 && m.text.length <= 60)
    .sort((a, b) => Math.abs(a.t - peak) - Math.abs(b.t - peak))[0];
  return ai ? `“${ai.text}”` : "wait for it…";
}

// ---------------------------------------------------------------- panel
export class ShortsPanel {
  /**
   * o: {host, video, getFile(), getChat(), getOverlay(), getMe(), getHype(), isBusy(), setJob(job|null), toast, toastError,
   *     support(): exporter.support() result, fileBase()}
   */
  constructor(o) {
    Object.assign(this, o);
    this.items = []; this.chatRef = null; this.previewing = null;
    this.opts = { fit: "crop", place: "middle", green: false, size: "auto" };
    this._build();
  }

  _build() {
    const E = this.el = {};
    E.size = h("select", { id: "sh-size", onchange: () => this._drawAll() });
    E.fit = h("div.seg", { role: "radiogroup", "aria-labelledby": "sh-fit-lbl" },
      ["crop", "letterbox"].map((f) => h("button", { type: "button", role: "radio", "data-fit": f, "data-key": f, "aria-checked": String(f === "crop"),
        onclick: () => { if (this.opts.fit === f) return; this.opts.fit = f; E.fit.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.fit === f))); this._fitGroup.sync(); this._renderCards(); } },
      f === "crop" ? "Crop to fill" : "Letterbox")));
    this._fitGroup = radioGroup(E.fit);
    E.place = h("select", { id: "sh-place", onchange: (e) => { this.opts.place = e.target.value; this._drawAll(); } },
      h("option", { value: "middle" }, "Middle"), h("option", { value: "low" }, "Low"), h("option", { value: "high" }, "High"));
    E.green = h("input", { type: "checkbox", id: "sh-green", onchange: (e) => { this.opts.green = e.target.checked; this._renderCards(); } });
    E.greenLbl = h("label.check.small", { for: "sh-green" }, E.green, " Green-screen (chat + caption only)");
    E.greenWhy = h("span.tiny.muted.sh-lockwhy", { id: "sh-green-why" });
    E.green.setAttribute("aria-describedby", "sh-green-why");
    E.note = h("p.tiny.muted");
    E.cards = h("div.sh-cards", { role: "list", "aria-label": "Suggested moments" });
    E.empty = h("div.sh-empty");
    this.host.replaceChildren(
      h("div.p-head", {}, h("span.icon-tile.bubble", {}, icon("shorts")), h("div", {}, h("h3", {}, "Shorts"),
        h("p", {}, "The moments where chat goes wild, as 9:16 clips."))),
      h("div.sh-opts", {},
        h("div.field", {}, h("label", { for: "sh-size" }, "Size"), E.size),
        h("div.field", {}, h("label", { for: "sh-place" }, "Chat position"), E.place),
        h("div.field.sh-fit", {}, h("span.small.muted", { id: "sh-fit-lbl", style: { fontWeight: 600 } }, "Fit"), E.fit),
        E.greenLbl, E.greenWhy),
      E.note,
      h("div.row", { style: { justifyContent: "space-between", margin: "4px 0 10px" } },
        h("h4", { style: { margin: 0 } }, "Suggested moments ", h("button.info-tip", { type: "button", "aria-label": "How moments are picked", "data-tip": "Picked from chat speed, spam waves, real ✅ comments and your own lines. Adjust anything." }, icon("info"))),
        h("button.btn.sm.ghost", { type: "button", onclick: () => { this.refresh(true); announce(`${this.items.length} moment${this.items.length === 1 ? "" : "s"} found.`); } }, icon("refresh"), "Find again")),
      E.empty, E.cards);
  }

  // re-score when the chat changed (or forced)
  refresh(force = false) {
    const chat = this.getChat(), file = this.getFile();
    this._gates();
    if (!file || !chat) {
      this.items = []; this.chatRef = null;
      this._empty(!file ? "Pick a video (or try the sample clip) first. Shorts are cut on this device." : "Make the chat first.", !file ? "pick-video" : "nothing-yet");
      return;
    }
    if (!force && chat === this.chatRef && this.items.length) return;
    this.chatRef = chat;
    const dur = this.video.duration || chat.duration;
    this.items = suggestMoments(chat, dur, { hype: this.getHype?.() }).map((m, k) => ({ ...m, k, cropX: 0.5 }));
    if (!this.items.length) { this._empty(dur < MIN_LEN ? "This video is shorter than 15 seconds; export it from the Export tab instead." : "No standout moments found. Add a custom clip below.", "no-results"); }
    else this.el.empty.replaceChildren();
    this._renderCards();
  }

  _empty(msg, face = "nothing-yet") { // Slop in a well, with the face for this kind of empty (ui.js emptyState)
    this.el.cards.replaceChildren();
    this.el.empty.replaceChildren(emptyState({ face, title: "No clips yet", body: msg }));
  }

  _gates() {
    const me = this.getMe(), g = exporter.parseGate(me?.limits?.export);
    const E = this.el, prev = E.size.value;
    const big = g.short >= 1080;
    E.size.replaceChildren(h("option", { value: "1080", disabled: !big }, `1080×1920${big ? "" : " · Creator 🔒"}`), h("option", { value: "720" }, "720×1280"));
    E.size.value = prev && !(prev === "1080" && !big) ? prev : big ? "1080" : "720";
    const greenOk = !!me?.limits?.green_screen;
    E.green.disabled = !greenOk;
    if (!greenOk) { E.green.checked = false; this.opts.green = false; }
    E.greenWhy.replaceChildren(...(greenOk ? [] : [planLock("Green-screen exports are on Creator and Pro.", { tag: "span" })]));
    E.greenLbl.classList.toggle("locked", !greenOk);
    const sup = this.support();
    E.note.textContent = sup && !sup.ok ? sup.why : `Up to ${me?.limits?.export || "720p30"} on your plan · made on this device.`;
  }

  size() { return exporter.shortSize(+this.el.size.value >= 1080 ? 1080 : 720); }

  _renderCards() {
    const E = this.el;
    E.cards.replaceChildren(...this.items.map((it, k) => h("div", { role: "listitem" }, this._card(it, k))));
    E.cards.hidden = !this.items.length;
    this._addBtn ||= h("button.btn.sm.block.sh-add", { type: "button", onclick: () => this._addCustom() }, icon("plus"), "Clip from the playhead (30 s)");
    this._addBtn.hidden = !(this.getFile() && this.getChat());
    if (!this._addBtn.isConnected) E.cards.after(this._addBtn);
    this._drawAll();
  }

  _remove(it) {
    const k = this.items.indexOf(it); if (k < 0) return;
    if (this.previewing === it) this.stopPreview();
    this.items.splice(k, 1);
    this._renderCards();
    const next = this.el.cards.querySelectorAll("article")[Math.min(k, this.items.length - 1)];
    (next?.querySelector("[data-focus]") || this._addBtn).focus();
    undoToast(`Removed the ${fmtTime(it.start)}–${fmtTime(it.end)} clip.`, () => { this.items.splice(Math.min(k, this.items.length), 0, it); this._renderCards(); });
  }

  _addCustom() {
    const t = this.video.currentTime || 0, D = this.video.duration || 0;
    const start = Math.max(0, Math.min(t, D - MIN_LEN)), end = Math.min(D, start + DEFAULT_LEN);
    const msgs = this.getChat().messages.filter((m) => m.t >= start && m.t < end);
    this.items.push({ start: round1(start), end: round1(end), peak: Math.floor(t), heat: null, reasons: ["your pick"], hook: hookFor(msgs, t), k: this.items.length, cropX: 0.5 });
    this._renderCards();
    const card = this.el.cards.lastElementChild;
    card?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
    card?.querySelector("[data-focus]")?.focus({ preventScroll: true });
    announce(`Added a 30 second clip from ${fmtTime(start)}.`);
  }

  _card(it, k = 0) {
    const cv = h("canvas.sh-prev", { width: 216, height: 384, role: "img", "aria-label": `Vertical preview of ${fmtTime(it.start)} to ${fmtTime(it.end)}` });
    const len = () => it.end - it.start;
    const lenNote = h("span.small.muted");
    const syncLen = () => {
      const L = len();
      lenNote.textContent = `${Math.round(L)} s`;
      lenNote.className = L < MIN_LEN || L > MAX_LEN ? "small badge warn" : "small muted";
      lenNote.title = L < MIN_LEN ? "Shorter than 15 s" : L > MAX_LEN ? "Longer than 60 s (Shorts max)" : "";
      title.textContent = `${fmtTime(it.start)}–${fmtTime(it.end)}`;
      cv.setAttribute("aria-label", `Vertical preview of ${fmtTime(it.start)} to ${fmtTime(it.end)}`);
      card?.setAttribute("aria-label", `Clip ${k + 1}: ${fmtTime(it.start)} to ${fmtTime(it.end)}, ${Math.round(L)} seconds`);
    };
    const title = h("b.mono");
    let card = null;
    const num = (key) => {
      const inp = h("input", { type: "number", min: 0, step: 0.5, value: it[key], "aria-label": key === "start" ? "Start (seconds)" : "End (seconds)",
        onchange: () => { const D = this.video.duration || 0; it[key] = round1(Math.max(0, Math.min(D, +inp.value || 0))); if (it.end <= it.start + 1) it.end = Math.min(D, it.start + MIN_LEN); inp.value = it[key]; syncLen(); this._draw(it, cv); } });
      inp.value = it[key];
      if (key === "start") inp.dataset.focus = "";
      const set = h("button.btn.sm.ghost.icon-btn", { type: "button", "aria-label": `Set ${key} to the playhead`, "data-tip": "Use the playhead",
        onclick: () => { inp.value = (this.video.currentTime || 0).toFixed(1); inp.dispatchEvent(new Event("change")); announce(`${key === "start" ? "Start" : "End"} set to ${fmtTime(+inp.value)}.`); } }, h("span", { "aria-hidden": "true" }, "⌖"));
      return h("span.sh-num", {}, h("label", {}, key === "start" ? "Start (s) " : "End (s) ", inp), set);
    };
    const cropText = (x) => (Math.abs(x - 0.5) < 0.02 ? "centred" : x < 0.5 ? `${Math.round((0.5 - x) * 200)}% toward the left` : `${Math.round((x - 0.5) * 200)}% toward the right`);
    const crop = h("input", { type: "range", min: 0, max: 1, step: 0.01, value: it.cropX, "aria-label": "Crop position", "aria-valuetext": cropText(it.cropX),
      oninput: (e) => { it.cropX = +e.target.value; e.target.setAttribute("aria-valuetext", cropText(it.cropX)); this._draw(it, cv, this.previewing === it ? this.video.currentTime : null); } });
    crop.value = it.cropX;
    const hook = h("input", { type: "text", maxlength: 90, value: it.hook, placeholder: "Caption at the top (optional)", "aria-label": "Hook caption",
      oninput: (e) => { it.hook = e.target.value; this._draw(it, cv, this.previewing === it ? this.video.currentTime : null); } });
    hook.value = it.hook;
    const prog = h("div.sh-prog", { hidden: true }, h("div.progress", { role: "progressbar", "aria-label": "Export progress", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": 0 }, h("i")), h("span.tiny.muted"));
    const result = h("div.out-result", { hidden: true, role: "status" });
    const go = h("button.btn.sm.accent", { type: "button", onclick: () => this._export(it, prog, result, go) }, icon("export"), this.opts.green ? "Export green-screen" : "Export Short");
    const play = h("button.btn.sm", { type: "button", onclick: () => this._preview(it, cv, play) }, ...playLabel(this.previewing === it));
    const del = h("button.btn.sm.ghost.icon-btn.sh-del", { type: "button", "aria-label": "Remove this clip", "data-tip": "Remove (undoable)", onclick: () => this._remove(it) }, icon("close"));
    it._ui = { cv, play };
    card = h("article.sh-card", {},
      cv,
      h("div.sh-body", {},
        h("div.row.tight.sh-top", {}, title, lenNote, it.heat != null ? h("span.sh-heat", { role: "img", "aria-label": `Chat heat ${it.heat} out of 100` }, h("i", { style: { width: `${it.heat}%` } })) : null, del),
        h("div.row.tight.sh-tags", {}, it.reasons.map((r) => h(`span.badge.tint.area-${reasonArea(r)}`, {}, r))),
        h("div.sh-range", {}, num("start"), num("end")),
        this.opts.fit === "crop" && !this.opts.green ? h("label.sh-crop.small", {}, "Crop", crop) : null,
        h("label.small.sh-hook", {}, "Hook caption", hook),
        h("div.row.tight", {}, play, go),
        prog, result));
    syncLen();
    return card;
  }

  // ------------------------------------------------ drawing
  _ov(W, H) {
    const key = `${W}x${H}:${this.opts.place}`;
    const chat = this.getChat();
    // getOverlay() builds a fresh object on every call, so compare its contents: comparing identity made every paint
    // build a new overlay whose ready() repainted again, an endless redraw loop that could freeze the tab
    const base = this.getOverlay(), baseKey = JSON.stringify(base);
    if (!this._ovc || this._ovc.key !== key || this._ovc.chat !== chat || this._ovc.baseKey !== baseKey) {
      const ov = new ChatOverlay(chat, exporter.shortOverlay(base, this.opts.place));
      ov.resize(W, H);
      this._ovc = { key, chat, baseKey, ov };
      ov.ready().then(() => { if (this._ovc?.ov === ov) this._drawAll(); }); // repaint once the fonts are in
    }
    return this._ovc.ov;
  }

  _paint(it, cv, src, t) {
    const g = cv.getContext("2d"), W = cv.width, H = cv.height;
    const ov = this._ov(W, H);
    if (this.opts.green) { g.fillStyle = exporter.GREEN; g.fillRect(0, 0, W, H); ov.draw(g, t); if (it.hook) exporter.drawHook(g, W, H, it.hook); return; }
    g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
    if (!src || !src.videoWidth) { ov.draw(g, t); exporter.drawHook(g, W, H, it.hook); return; }
    exporter.paintVertical(g, W, H, src.videoWidth, src.videoHeight, (...a) => g.drawImage(src, ...a), { fit: this.opts.fit, cropX: it.cropX, hook: it.hook }, ov, t);
  }

  // still frame at the moment's peak, from a private <video> so playback isn't disturbed
  async _draw(it, cv, liveT = null) {
    if (liveT != null) { this._paint(it, cv, this.video, liveT); return; }
    const t = Math.min(Math.max(it.start, it.peak), it.end - 0.1);
    const v = await this._thumbVideo();
    if (!v) { this._paint(it, cv, null, t); return; }
    this._q = (this._q || Promise.resolve()).then(() => new Promise((res) => {
      let fired = false;
      const done = () => {
        if (fired) return; fired = true;
        v.removeEventListener("seeked", done);
        try { this._paint(it, cv, v.readyState >= 2 ? v : null, t); } catch (e) { console.warn(e); } finally { res(); }
      };
      v.addEventListener("seeked", done);
      setTimeout(done, 2500);
      if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) done(); else v.currentTime = t;
    }));
    return this._q;
  }
  _drawAll() { for (const it of this.items) if (it._ui) this._draw(it, it._ui.cv, this.previewing === it ? this.video.currentTime : null); }

  async _thumbVideo() {
    const f = this.getFile(); if (!f) return null;
    if (this._tv?.file === f) return this._tv.ready;
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto";
    // in the DOM (invisible) so the browser actually decodes frames for it
    v.setAttribute("aria-hidden", "true");
    Object.assign(v.style, { position: "fixed", left: "0", top: "0", width: "2px", height: "2px", opacity: "0", pointerEvents: "none" });
    document.body.append(v);
    const url = URL.createObjectURL(f);
    if (this._tv) { URL.revokeObjectURL(this._tv.url); this._tv.v.removeAttribute("src"); this._tv.v.remove(); }
    v.src = url;
    const ready = new Promise((res) => { v.onloadeddata = () => res(v); v.onerror = () => res(null); });
    this._tv = { file: f, url, v, ready };
    return ready;
  }

  // ------------------------------------------------ live preview (plays the main player inside the clip)
  _preview(it, cv, btn) {
    if (this.previewing === it) { this.stopPreview(); return; }
    this.stopPreview();
    this.previewing = it;
    btn.replaceChildren(...playLabel(true));
    this.video.currentTime = it.start;
    this.video.play().catch(() => {});
    const loop = () => {
      if (this.previewing !== it) return;
      if (this.video.currentTime >= it.end || this.video.ended) { this.stopPreview(); return; }
      this._paint(it, cv, this.video, this.video.currentTime);
      this._raf = requestAnimationFrame(loop);
    };
    this._raf = requestAnimationFrame(loop);
  }
  stopPreview() {
    const it = this.previewing; if (!it) return;
    this.previewing = null; cancelAnimationFrame(this._raf);
    this.video.pause();
    if (it._ui) { it._ui.play.replaceChildren(...playLabel(false)); this._draw(it, it._ui.cv); }
  }

  // ------------------------------------------------ export
  async _export(it, prog, result, btn) {
    if (this.isBusy()) { this.toast("Another export is running. Wait for it to finish (or cancel it).", "warn"); return; }
    const sup = this.support();
    if (sup && !sup.ok) { this.toast(sup.why, "error"); return; }
    const D = this.video.duration || 0;
    const range = { start: Math.max(0, it.start), end: Math.min(D, it.end) };
    if (range.end - range.start < 1) { this.toast("Pick a longer clip.", "warn"); return; }
    const me = this.getMe(), g = exporter.parseGate(me?.limits?.export);
    const size = this.size();
    if (size.height > 1920 || Math.min(size.width, size.height) > g.short) { this.toast("That size isn't on your plan.", "warn"); return; }
    if (this.opts.green && !me?.limits?.green_screen) { this.toast("Green-screen exports are on Creator and Pro.", "warn"); return; }
    this.stopPreview();
    const overlay = exporter.shortOverlay(this.getOverlay(), this.opts.place);
    const base = this.fileBase();
    const fname = `${base}.aisloplivechat.short-${fmtTime(range.start).replace(":", "m")}s${this.opts.green ? ".greenscreen" : ""}.mp4`;
    const bar = prog.querySelector("i"), st = prog.querySelector("span"), pb = prog.querySelector("[role=progressbar]");
    prog.hidden = false; result.hidden = true; bar.style.width = "0%"; btn.disabled = true;
    const t0 = performance.now();
    const say = progressAnnouncer({ every: 8000, step: 25 });
    say(`Exporting the ${fmtTime(range.start)} clip…`);
    const onProgress = (p) => {
      const pct = Math.round(p * 100);
      bar.style.width = `${pct}%`; pb.setAttribute("aria-valuenow", pct);
      const el = (performance.now() - t0) / 1000, eta = p > 0.03 ? el / p - el : null;
      st.textContent = `Rendering ${pct}%${eta != null ? ` · about ${fmtTime(eta)} left` : ""}`;
      say(`Exporting the ${fmtTime(range.start)} clip… ${pct}%`, p);
    };
    const job = this.opts.green
      ? exporter.greenScreen({ chat: this.getChat(), overlay, width: size.width, height: size.height, fps: 30, range, onProgress, paintExtra: it.hook ? (ctx, W, H) => exporter.drawHook(ctx, W, H, it.hook) : null })
      : exporter.vertical({ file: this.getFile(), chat: this.getChat(), overlay, size, maxFps: Math.min(60, g.fps), range, fit: this.opts.fit, cropX: it.cropX, hook: it.hook, onProgress });
    const cancel = h("button.btn.sm.danger", { type: "button", onclick: () => job.cancel() }, "Cancel export");
    prog.append(cancel);
    cancel.focus(); // the Export button is disabled while this runs
    this.setJob(job);
    try {
      const r = await job.promise;
      const secs = (performance.now() - t0) / 1000;
      exporter.download(r.blob, fname);
      const url = URL.createObjectURL(r.blob);
      result.hidden = false;
      result.replaceChildren(h("span.badge.ok", {}, icon("check"), "Exported"), h("span.small", {}, `${r.width}×${r.height} · ${fmtBytes(r.blob.size)} · ${secs.toFixed(1)} s`), h("a.btn.sm", { href: url, download: fname }, icon("download"), "Download again"));
      r.warnings.forEach((w) => this.toast(w, "warn", 8000));
      this.toast("Short exported. It's in your downloads.", "ok");
      if (DEV_HOST) window.__lastShort = { width: r.width, height: r.height, size: r.blob.size, seconds: secs, range };
    } catch (e) {
      if (e.name === "AbortError" || /cancel/i.test(e.message || "")) this.toast("Export cancelled.", "warn");
      else {
        this.toastError(e); if (DEV_HOST) window.__lastShort = { error: e.message };
        result.hidden = false;
        result.replaceChildren(h("span.badge.bad", {}, icon("warning"), "Failed"), h("span.small", {}, e?.message || "The export stopped."),
          h("button.btn.sm", { type: "button", onclick: () => this._export(it, prog, result, btn) }, "Try again"));
      }
    } finally {
      const lost = cancel.contains(document.activeElement) || document.activeElement === document.body;
      this.setJob(null); prog.hidden = true; cancel.remove(); btn.disabled = false;
      if (lost) (result.hidden ? btn : result.querySelector("a, button") || btn).focus();
    }
  }
}
