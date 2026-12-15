// Chat editor panel: a list of the messages around the playhead, synced to the player. Click a time to jump; edit
// text, swap the chatter, delete, pin, nudge ±0.5 s, add a line as a chatter or as the creator, and "redo this part".
// Undo/redo keeps whole snapshots of (messages, crowd, pinned); message objects are never mutated, only replaced,
// so a snapshot is just three shallow array copies.
//
// Accessibility: the list is a windowed role=list (only ~57 rows around the playhead / selection exist in the DOM,
// so 20k-message chats stay fast); each row says its position (aria-posinset/setsize) and one row is the list's
// single tab stop (roving tabindex). Focus is put back on the same (or next) message after every re-render.
// Saving: "Saved / Unsaved changes / Saving… / Couldn't save" indicator; optional autosave after an idle delay.
//
// Everything user-written is rendered with textContent (h() appends strings as text nodes).
import { h, fmtTime, store, icon, emptyState, slopTyping } from "./ui.js";
import { announce, undoToast } from "./onboarding.js";

const ROLE_COLOR = { viewer: "#b0b0b0", member: "#ff85df", mod: "#7896ff", real: "#ffcf5d", creator: "#76ff54" };
const BADGE = { mod: "🔧", member: "⭐", real: "✅", creator: "🎥" };
const WINDOW = 28;          // rows shown either side of the playhead
const MAX_TEXT = 180, MAX_USER = 22, MAX_PINS = 20, MAX_HISTORY = 200;
const PIN_SECONDS = 30;
const CREATOR = "__creator__", RANDOM = "__random__";

// Row action icons are cloned from one parsed copy each (rows are rebuilt on every render of the window).
const ICO = {};
const ic = (name) => (ICO[name] ||= icon(name)).cloneNode(true);

const fmtT = (t) => `${fmtTime(t)}.${Math.floor((t % 1) * 10)}`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Engine v2 lines may carry reply_to (the chatter answered; the text starts "@name"), tag (a short label) and, on real
// viewers' lines, source. Edits copy them along ({ ...m }); lines typed here get none. A line stops being a reply once
// its "@name" is edited out or the one it answers says it; replies follow a renamed creator. The server re-checks all.
const addresses = (text, name) => text.startsWith(`@${name}`) && !/^[\p{L}\p{N}_]/u.test(text.slice(name.length + 1));
const unreply = (n) => { if (n.reply_to && (n.user === n.reply_to || !addresses(n.text, n.reply_to))) delete n.reply_to; return n; };

export class ChatEditor {
  /**
   * @param {object} o
   *  host: element to render into; video: the <video>
   *  onChange(chat): the working chat changed (rebuild the overlay)
   *  onSave(chat): persist; resolves to a label like "#4" (or throws)
   *  onRedo({t0, t1, chat, dirty}): resolves to the new chat (already saved where applicable)
   *  redoInfo(t0, t1): {ok, note, why?} cost / availability text
   *  creatorName(): default display name for the creator; toast(msg, kind)
   *  autosave(): {idle, gap} ms when edits may be saved automatically (null = never)
   */
  constructor(o) {
    Object.assign(this, { onChange: () => {}, onSave: null, onRedo: null, redoInfo: () => ({ ok: false, note: "" }), creatorName: () => "creator", toast: () => {} }, o);
    this.doc = null; this.meta = {};
    this.past = []; this.future = []; this.rev = 0; this.savedRev = 0;
    this.sel = null; this.editing = null; this.center = -1; this.follow = true; this.query = "";
    this.mode = "none"; // server | local | none
    this.busy = false;
    this.redoRange = null;
    this.saveError = null; this.lastAuto = 0; this._autoT = 0;
    this.autoOn = store("slop_autosave") !== false;
    this._build();
  }

  // ---------------------------------------------------------------- state
  get dirty() { return !!this.doc && this.rev !== this.savedRev; }
  get duration() { return this.video.duration || this.meta.duration || 0; }
  get chat() {
    if (!this.doc) return null;
    return { ...this.meta, crowd: this.doc.crowd, messages: this.doc.messages, pinned: this.doc.pinned };
  }

  /** A new chat from outside (generation, sample...). mode: "server" (job generation) | "local" (sample/demo). */
  load(chat, { mode = "local", label = "" } = {}) {
    if (!chat) { this.doc = null; this.render(true); return; }
    const { crowd = [], messages = [], pinned = [], ...meta } = chat;
    this.meta = meta;
    this.doc = { crowd: [...crowd], messages: [...messages].sort((a, b) => a.t - b.t), pinned: [...pinned] };
    this.past = []; this.future = []; this.rev = this.savedRev = 0;
    this.sel = null; this.editing = null; this.mode = mode; this.versionLabel = label;
    this.saveError = null; clearTimeout(this._autoT);
    this.render(true);
  }

  _snap() { return { messages: [...this.doc.messages], crowd: [...this.doc.crowd], pinned: [...this.doc.pinned], rev: this.rev, meta: this.meta }; }
  _restore(s) { this.doc = { messages: s.messages, crowd: s.crowd, pinned: s.pinned }; this.meta = s.meta; this.rev = s.rev; }

  // every mutation goes through here: snapshot -> fn(doc) -> sort -> notify
  _change(fn, { keepSel = true } = {}) {
    if (!this.doc) return;
    this.past.push(this._snap()); if (this.past.length > MAX_HISTORY) this.past.shift();
    this.future = [];
    const next = { messages: [...this.doc.messages], crowd: [...this.doc.crowd], pinned: [...this.doc.pinned] };
    const r = fn(next);
    next.messages.sort((a, b) => a.t - b.t);
    this.doc = next;
    this.rev = ++ChatEditor._revs;
    if (!keepSel) this.sel = null;
    this._emit();
    return r;
  }
  _emit() { this.onChange(this.chat); this.render(true); this._scheduleAuto(); }

  // undo / redo select the message that came back (a deleted line, the old text of an edited one)
  _travel(from, to) {
    if (!from.length) return false;
    to.push(this._snap());
    const before = new Set(this.doc.messages);
    this._restore(from.pop());
    this.editing = null;
    const back = this.doc.messages.find((m) => !before.has(m));
    if (back) this.sel = back; else if (this.sel && this.idxOf(this.sel) < 0) this.sel = null;
    this._emit(); return true;
  }
  undo() { const ok = this._travel(this.past, this.future); if (ok) announce("Undone."); return ok; }
  redo() { const ok = this._travel(this.future, this.past); if (ok) announce("Redone."); return ok; }

  // ---------------------------------------------------------------- saving (explicit + autosave)
  get autosaveCfg() { return this.autoOn ? this.autosave?.() || null : null; }
  _scheduleAuto() {
    clearTimeout(this._autoT);
    const cfg = this.autosaveCfg;
    if (!cfg || !this.dirty || !this.onSave) return;
    const wait = Math.max(cfg.idle, this.lastAuto + (cfg.gap || 0) - Date.now());
    this._autoT = setTimeout(() => {
      if (!this.dirty) return;
      if (this.busy || this.editing) { this._scheduleAuto(); return; } // try again after the edit / redo finishes
      this.save({ auto: true });
    }, wait);
  }
  async save({ auto = false } = {}) {
    if (!this.doc || !this.onSave || this.busy) return;
    if (!this.dirty) { if (!auto) { this.toast("Everything's already saved."); announce("Everything's already saved."); } return; }
    clearTimeout(this._autoT);
    this.saving = true; this.saveError = null;
    this._setBusy(true, auto ? "" : "Saving…");
    try {
      const rev = this.rev;
      if (auto) this.lastAuto = Date.now();
      const label = await this.onSave(this.chat, { auto });
      this.savedRev = rev; this.versionLabel = label || this.versionLabel;
      if (auto) announce(`Edits saved automatically${label ? ` as version ${label}` : ""}.`); // manual saves get a toast
    } catch (e) {
      this.saveError = e?.friendly || e?.message || String(e);
      if (!auto) this.toast(`Couldn't save your edits: ${this.saveError}`, "error");
      else announce(`Couldn't save your edits automatically: ${this.saveError}. Use Retry in the editor.`, { assertive: true });
    } finally { this.saving = false; this._setBusy(false); if (this.dirty && !this.saveError) this._scheduleAuto(); }
  }

  // ---------------------------------------------------------------- operations
  roleOf(user) { return this.doc?.crowd.find((u) => u.name === user)?.role || "viewer"; }
  idxOf(m) { return this.doc.messages.indexOf(m); }
  nowIndex(t = this.video.currentTime) { // last message with m.t <= t (binary search)
    const a = this.doc.messages; let lo = 0, hi = a.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid].t <= t) lo = mid + 1; else hi = mid; }
    return lo - 1;
  }
  current() { return this.sel && this.idxOf(this.sel) >= 0 ? this.sel : this.doc?.messages[this.nowIndex()] || null; }

  setText(m, text, user) {
    text = text.trim().slice(0, MAX_TEXT);
    if (!text) { this.toast("A message can't be empty. Delete it instead.", "warn"); return; }
    if (m.kind === "real") { this.toast("Real viewers' words can't be changed (their ✅ has to stay true). You can move, pin or delete them.", "warn"); return; }
    const role = this.roleOf(user);
    if (role === "real") { this.toast("You can't put words in a real viewer's mouth.", "warn"); return; }
    const kind = role === "creator" ? "creator" : m.kind === "creator" ? "ai" : m.kind;
    if (text === m.text && user === m.user) return;
    this._change((d) => { const n = unreply({ ...m, text, user, kind }); d.messages[d.messages.indexOf(m)] = n; this.sel = n; });
  }
  remove(m) {
    if (!m) return;
    const i = this.idxOf(m);
    if (i < 0) return;
    this._change((d) => { d.messages.splice(d.messages.indexOf(m), 1); this.sel = d.messages[Math.min(i, d.messages.length - 1)] || null; });
    const rev = this.rev;
    const what = `Deleted ${m.user}'s line at ${fmtT(m.t)}.`;
    undoToast(what, () => { if (this.rev === rev) this.undo(); else this.toast("Other edits came after it: use Undo (Ctrl+Z) in the editor.", "warn"); });
  }
  nudge(m, dt) {
    if (!m) return;
    this._change((d) => { const n = { ...m, t: Math.round(clamp(m.t + dt, 0, Math.max(0, this.duration - 0.05)) * 1000) / 1000 }; d.messages[d.messages.indexOf(m)] = n; this.sel = n; });
  }
  pin(m) {
    if (!m) return;
    if (this.doc.pinned.length >= MAX_PINS) { this.toast(`Up to ${MAX_PINS} pinned messages.`, "warn"); return; }
    const t0 = m.t, t1 = Math.min(this.duration || t0 + PIN_SECONDS, t0 + PIN_SECONDS);
    if (t1 - t0 < 0.5) { this.toast("That message is at the very end; nothing left to pin it over.", "warn"); return; }
    this._change((d) => {
      // a new pin takes over from one that is still showing
      d.pinned = d.pinned.map((p) => (p.t_start < t0 && p.t_end > t0 ? { ...p, t_end: t0 } : p)).filter((p) => p.t_end - p.t_start >= 0.5);
      d.pinned.push({ t_start: t0, t_end: t1, user: m.user, text: m.text });
      d.pinned.sort((a, b) => a.t_start - b.t_start);
    });
    this.toast(`Pinned for ${Math.round(t1 - t0)} s. Change how long under “Pinned”; Ctrl+Z undoes.`);
  }
  unpin(p) { this._change((d) => { d.pinned.splice(d.pinned.indexOf(p), 1); }); }
  setPinEnd(p, secs) {
    const end = secs === "end" ? this.duration : Math.min(this.duration || Infinity, p.t_start + secs);
    this._change((d) => { d.pinned[d.pinned.indexOf(p)] = { ...p, t_end: Math.round(end * 1000) / 1000 }; });
  }

  add(text, who, creatorName) {
    text = (text || "").trim().slice(0, MAX_TEXT);
    if (!text) { this.toast("Type something first.", "warn"); return false; }
    const t = Math.round(clamp(this.video.currentTime || 0, 0, Math.max(0, this.duration - 0.05)) * 1000) / 1000;
    if (who === CREATOR) {
      const name = (creatorName || "").trim().slice(0, MAX_USER);
      if (!name) { this.toast("Pick the name you show up as in chat.", "warn"); return false; }
      const clash = this.doc.crowd.find((u) => u.name.toLowerCase() === name.toLowerCase() && u.role !== "creator");
      if (clash) { this.toast(`“${name}” is already a chatter. Pick another name for yourself.`, "warn"); return false; }
      this._change((d) => {
        let me = d.crowd.find((u) => u.role === "creator");
        if (!me || me.name !== name) {
          if (me) { // renamed: carry the creator's lines and pins over, and point replies to them at the new name
            const old = me.name;
            d.messages = d.messages.map((x) => {
              if (x.user !== old && x.reply_to !== old) return x;
              const n = { ...x };
              if (n.user === old) n.user = name;
              if (n.reply_to === old && n.kind !== "real") { // a real viewer's words never change (the server decides)
                n.reply_to = name;
                if (addresses(n.text, old)) n.text = `@${name}${n.text.slice(old.length + 1)}`.slice(0, MAX_TEXT);
                unreply(n);
              }
              return n;
            });
            d.pinned = d.pinned.map((p) => (p.user === old ? { ...p, user: name } : p));
            d.crowd = d.crowd.filter((u) => u !== me);
          }
          me = { name, role: "creator", avatar: "#5bfd28", persona: "the creator" };
          d.crowd.push(me);
        }
        const n = { t, user: name, text, kind: "creator" };
        d.messages.push(n); this.sel = n;
      });
      return true;
    }
    const pool = this.doc.crowd.filter((u) => u.role !== "real" && u.role !== "creator");
    const user = who === RANDOM ? pool[Math.floor(Math.random() * pool.length)]?.name : who;
    if (!user || this.roleOf(user) === "real") { this.toast("Pick a chatter to type as.", "warn"); return false; }
    this._change((d) => { const n = { t, user, text, kind: "ai" }; d.messages.push(n); this.sel = n; });
    return true;
  }

  async redoPart(t0, t1) {
    if (!this.onRedo || this.busy || !this.doc) return;
    const info = this.redoInfo(t0, t1);
    if (!info.ok) { this.toast(info.why || "Can't redo that part.", "warn"); return; }
    this._setBusy(true, `Rewriting ${fmtTime(t0)}–${fmtTime(t1)}… (usually 5–30 s)`);
    try {
      const chat = await this.onRedo({ t0, t1, chat: this.chat, dirty: this.dirty });
      if (!chat) return;
      this.past.push(this._snap()); this.future = [];
      const { crowd = [], messages = [], pinned = [], ...meta } = chat;
      this.meta = meta;
      this.doc = { crowd: [...crowd], messages: [...messages].sort((a, b) => a.t - b.t), pinned: [...pinned] };
      this.rev = ++ChatEditor._revs;
      if (chat.__saved) { this.savedRev = this.rev; this.versionLabel = chat.__saved; delete this.meta.__saved; }
      this.sel = null;
      this._emit();
      this.toast(`Rewrote ${fmtTime(t0)}–${fmtTime(t1)}. Undo (Ctrl+Z) brings the old lines back.`);
    } catch (e) { this.toast(e?.friendly || e?.message || String(e), "error"); }
    finally { this._setBusy(false); }
  }


  // ---------------------------------------------------------------- UI
  _build() {
    const host = this.host;
    this.el = {};
    const E = this.el;
    E.status = h("span.ce-status.small");
    E.saveInd = h("span.ce-save.small", { "aria-live": "off" });
    E.undo = h("button.btn.sm", { type: "button", "aria-keyshortcuts": "Control+Z", "data-tip": "Undo (Ctrl+Z)", onclick: () => this.undo() }, h("span", { "aria-hidden": "true" }, "↶"), "Undo");
    E.redo = h("button.btn.sm", { type: "button", "aria-keyshortcuts": "Control+Shift+Z", "data-tip": "Redo (Ctrl+Shift+Z)", onclick: () => this.redo() }, h("span", { "aria-hidden": "true" }, "↷"), "Redo");
    E.save = h("button.btn.sm.accent", { type: "button", "aria-keyshortcuts": "Control+S", onclick: () => this.save() }, ic("check"), "Save edits");
    E.auto = h("input", { type: "checkbox", checked: this.autoOn, onchange: (e) => { this.autoOn = e.target.checked; store("slop_autosave", this.autoOn); this._scheduleAuto(); this.render(false); } });
    E.autoWrap = h("label.check.small.ce-auto", {}, E.auto, "Autosave");
    E.search = h("input", { type: "search", placeholder: "Find a message or chatter…", "aria-label": "Find a message or chatter", maxlength: 60,
      "aria-controls": "ce-list", "aria-describedby": "ce-found",
      oninput: (e) => { this.query = e.target.value.trim().toLowerCase(); this.render(true); this._announceFound(); } });
    E.found = h("span.sr-only", { id: "ce-found" });
    E.follow = h("input", { type: "checkbox", checked: true, onchange: (e) => { this.follow = e.target.checked; this.render(true); } });
    E.list = h("div.ce-list", { id: "ce-list", role: "list", tabindex: "-1", "aria-label": "Chat messages", "aria-describedby": "ce-list-help" });
    E.none = h("p.small.muted.ce-none", { hidden: true });
    E.busy = h("div.ce-busy.notice.brand", { hidden: true, role: "status" });

    // add a message
    E.who = h("select", { id: "ce-who", onchange: () => this._syncWho() });
    E.myName = h("input", { type: "text", id: "ce-myname", maxlength: MAX_USER, placeholder: "your name in chat", "aria-label": "Your name in chat", autocomplete: "nickname" });
    E.text = h("input", { type: "text", id: "ce-text", maxlength: MAX_TEXT, placeholder: "Type a message…", "aria-label": "New message text", "aria-describedby": "ce-add-help",
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); this._addFromForm(); } } });
    E.addAt = h("span.small.muted");
    E.addBtn = h("button.btn.sm.accent", { type: "button", onclick: () => this._addFromForm() }, ic("plus"), "Add");

    // pins
    E.pins = h("div.ce-pins");
    E.pinSum = h("summary", {}, ic("pin"), "Pinned ", h("span.badge", { "data-pin-count": "" }, "0"));

    // redo this part
    E.r0 = h("input", { type: "number", min: 0, step: 0.5, inputmode: "decimal", "aria-describedby": "ce-rnote", oninput: () => this._syncRedo() });
    E.r1 = h("input", { type: "number", min: 0, step: 0.5, inputmode: "decimal", "aria-describedby": "ce-rnote", oninput: () => this._syncRedo() });
    E.rNote = h("p.small.muted.ce-rnote", { id: "ce-rnote", "aria-live": "polite" });
    E.rGo = h("button.btn.sm.primary", { type: "button", onclick: () => this.redoPart(+E.r0.value, +E.r1.value) }, "Redo this part");

    host.replaceChildren(
      h("div.p-head", {}, h("span.icon-tile.bubble", {}, ic("edit")), h("div", {}, h("h3", {}, "Chat editor"), h("p", {}, "Fix, pin or add any line, in sync with the video."))),
      h("div.ce-empty", {}),
      h("div.ce-main", {},
        h("div.ce-bar", {}, E.status, h("span.spacer"), E.undo, E.redo),
        h("div.ce-savebar", {}, E.saveInd, h("span.spacer"), E.autoWrap, E.save),
        E.busy,
        h("div.ce-tools", {}, h("span.ce-search", {}, ic("search"), E.search), E.found, h("label.check.small", {}, E.follow, "Follow video")),
        h("details.ce-keys", {}, h("summary", {}, ic("help"), "Keyboard tips"),
          h("p.tiny.muted.ce-help", { id: "ce-list-help" }, "↑ ↓ move between lines (the video follows), Enter edits, Del deletes, P pins, [ ] nudge. Tab reaches the line's buttons.")),
        E.list, E.none,
        h("details.ce-sec", { open: true }, h("summary", {}, ic("plus"), "Add a message ", E.addAt),
          h("div.ce-add", {}, h("label.sr-only", { for: "ce-who" }, "Type as"), h("div.ce-add-who", {}, E.who, E.myName), h("div.ce-add-row", {}, E.text, E.addBtn)),
          h("p.tiny.muted", { id: "ce-add-help" }, "Added at the playhead (shortcut N). Your own lines get a 🎥 badge.")),
        h("details.ce-sec", {}, E.pinSum, E.pins),
        h("details.ce-sec", { id: "ce-redo-sec", ontoggle: (e) => { this.redoOpen = e.target.open; if (this.redoOpen) this.resetRedo(); else { this.redoRange = null; this.onRangeChange?.(); } } },
          h("summary", {}, ic("refresh"), "Redo this part"),
          h("p.small.muted", {}, "The AI rewrites just this stretch. Real ✅ comments and your own lines stay."),
          h("div.ce-redo", {},
            h("label", {}, "From (s)", E.r0), h("label", {}, "To (s)", E.r1),
            h("button.btn.sm.ghost", { type: "button", onclick: () => this.resetRedo() }, "Playhead ±15 s")),
          E.rNote, E.rGo)));
    E.empty = host.querySelector(".ce-empty"); E.main = host.querySelector(".ce-main");
    E.list.addEventListener("keydown", (e) => this._listKeys(e));
    E.list.addEventListener("focusin", (e) => { const r = e.target.closest(".ce-row"); if (r?._m && r._m !== this.sel && !this.editing) { this.sel = r._m; this._markSel(); } });
    this.render(true);
  }

  setEmpty(msg) { this.emptyMsg = msg; this.render(true); }

  _setBusy(on, msg = "") {
    this.busy = on;
    this.el.busy.hidden = !on || !msg;
    // "Slop is typing" (ui.js); the busy notice is already the live region, so the line inside isn't a second one
    const typing = on && msg ? slopTyping(msg) : null;
    typing?.removeAttribute("role");
    this.el.busy.replaceChildren(...(typing ? [typing] : []));
    this.el.rGo.textContent = on && msg.startsWith("Rewriting") ? "Rewriting… (5–30 s)" : "Redo this part";
    this.render(false);
  }

  _syncWho() {
    const E = this.el, prev = E.who.value;
    const crowd = (this.doc?.crowd || []).filter((u) => u.role !== "real" && u.role !== "creator").map((u) => u.name).sort((a, b) => a.localeCompare(b));
    const me = this.doc?.crowd.find((u) => u.role === "creator");
    E.who.replaceChildren(h("option", { value: CREATOR }, "🎥 You (the creator)"), h("option", { value: RANDOM }, "🎲 A random chatter"),
      h("optgroup", { label: "Chatters" }, crowd.map((n) => h("option", { value: n }, n))));
    E.who.value = [...E.who.options].some((o) => o.value === prev) ? prev : CREATOR;
    E.myName.hidden = E.who.value !== CREATOR;
    if (!E.myName.value) E.myName.value = me?.name || this.creatorName() || "";
  }

  _addFromForm() {
    const E = this.el;
    if (this.add(E.text.value, E.who.value, E.myName.value)) { E.text.value = ""; E.text.focus(); announce(`Added at ${fmtT(this.sel?.t || 0)}.`); }
  }
  focusAdd() { const d = this.el.text.closest("details"); d.open = true; this.el.text.focus(); }

  resetRedo() {
    const t = this.video.currentTime || 0, D = this.duration || 0;
    let a = Math.max(0, t - 15), b = Math.min(D, t + 15);
    if (b - a < 30 && D > 0) { if (a === 0) b = Math.min(D, 30); else a = Math.max(0, b - 30); }
    this.el.r0.value = a.toFixed(1); this.el.r1.value = b.toFixed(1);
    this._syncRedo();
  }
  _syncRedo() {
    const a = +this.el.r0.value, b = +this.el.r1.value;
    this.redoRange = isFinite(a) && isFinite(b) && b > a ? [a, b] : null;
    const info = this.redoRange ? this.redoInfo(a, b) : { ok: false, why: "Pick a start before the end." };
    const txt = info.ok ? `${fmtTime(a)}–${fmtTime(b)} (${Math.round(b - a)} s). ${info.note || ""}` : (info.why || "");
    if (this.el.rNote.textContent !== txt) this.el.rNote.textContent = txt;
    this.el.rNote.classList.toggle("field-err", !info.ok);
    const bad = !this.redoRange ? "true" : null;
    for (const inp of [this.el.r0, this.el.r1]) if (bad) inp.setAttribute("aria-invalid", "true"); else inp.removeAttribute("aria-invalid");
    this.el.rGo.disabled = !info.ok || this.busy;
    this.onRangeChange?.();
  }

  _announceFound() {
    clearTimeout(this._foundT);
    this._foundT = setTimeout(() => {
      const n = this._matches ?? 0;
      this.el.found.textContent = this.query ? `${n >= 150 ? "150+" : n} matching message${n === 1 ? "" : "s"}` : "";
      if (this.query) announce(this.el.found.textContent);
    }, 450);
  }

  // called on every timeupdate / seek
  tick() {
    if (!this.doc || this.query) return;
    const i = this.nowIndex();
    const inList = this.el.list.contains(document.activeElement); // never rebuild under the keyboard
    if (this.follow && !this.editing && !inList && Math.abs(i - this.center) > 6) this.render(true);
    else this._highlight(i, !inList);
    this.el.addAt.textContent = `at ${fmtT(this.video.currentTime || 0)}`;
  }

  _highlight(i, scroll = true) {
    const cur = this.doc.messages[i];
    for (const row of this.el.list.children) row.classList.toggle("is-now", row._m === cur);
    if (scroll && this.follow && !this.editing && !this.el.list.matches(":hover")) {
      const r = [...this.el.list.children].find((x) => x._m === cur);
      if (r) { const L = this.el.list; const top = r.offsetTop - L.clientHeight / 2 + r.offsetHeight / 2; if (Math.abs(L.scrollTop - top) > 4) L.scrollTop = top; }
    }
  }

  _saveState() {
    if (this.saving) return ["saving", "Saving…"];
    if (this.saveError && this.dirty) return ["error", "Couldn't save"];
    if (this.dirty) return ["dirty", this.autosaveCfg ? "Unsaved changes · autosaving soon" : "Unsaved changes"];
    if (this.rev === 0 && !this.versionLabel) return ["clean", this.mode === "server" ? "No changes yet" : "No changes yet · edits stay in this browser"];
    return ["saved", this.mode === "server" ? "All changes saved" : "Saved in this browser"];
  }

  render(list = true) {
    const E = this.el;
    const has = !!this.doc && !this.emptyMsg;
    E.empty.hidden = has; E.main.hidden = !has;
    if (!has) {
      E.empty.replaceChildren(emptyState({ face: "nothing-yet", title: "Nothing to edit yet", body: this.emptyMsg || "No chat to edit yet.", action: this.emptyAction || null }));
      return;
    }
    const n = this.doc.messages.length, pins = this.doc.pinned.length;
    E.status.textContent = `${n.toLocaleString()} messages${this.versionLabel ? ` · version ${this.versionLabel}` : ""}`;
    const [st, txt] = this._saveState();
    E.saveInd.dataset.state = st;
    E.saveInd.replaceChildren(...[h("span.ce-dot", { "aria-hidden": "true" }), txt,
      st === "error" ? h("button.btn.sm.ghost", { type: "button", "data-tip": this.saveError || null, onclick: () => this.save() }, "Retry") : null].filter(Boolean));
    E.undo.disabled = !this.past.length || this.busy; E.redo.disabled = !this.future.length || this.busy;
    E.save.disabled = !this.dirty || this.busy || !this.onSave;
    const saveTxt = this.mode === "server" ? "Save now" : "Keep edits";
    if (E.save.textContent !== saveTxt) E.save.replaceChildren(ic("check"), saveTxt);
    E.save.dataset.tip = this.mode === "server" ? "Save as a new version on your account (Ctrl+S)" : "Keep these edits in this browser (Ctrl+S)";
    E.autoWrap.hidden = !this.autosave?.();
    this.host.querySelector("[data-pin-count]").textContent = pins;
    E.pinSum.setAttribute("aria-label", `Pinned ${pins} message${pins === 1 ? "" : "s"}`); // starts with what it shows: "Pinned 3"
    if (list) { this._renderList(); this._renderPins(); this._syncWho(); }
    this._syncRedo();
  }

  _renderList() {
    const E = this.el, msgs = this.doc.messages;
    // remember where keyboard focus was, so it survives the rebuild
    const act = document.activeElement, had = E.list.contains(act);
    const focusM = had ? (this.sel && this.idxOf(this.sel) >= 0 ? this.sel : act.closest(".ce-row")?._m) : null;
    const focusAct = had && act.dataset?.act ? act.dataset.act : null;
    const focusEdit = had && act.closest(".ce-edit") ? (act.tagName === "SELECT" ? "select" : "input") : null;
    let rows, pos;
    if (this.query) {
      const q = this.query;
      const all = msgs.filter((m) => m.text.toLowerCase().includes(q) || m.user.toLowerCase().includes(q));
      this._matches = all.length;
      rows = all.slice(0, 150);
      pos = (m, k) => [k + 1, all.length];
      this.center = -1;
    } else {
      const sI = this.sel ? this.idxOf(this.sel) : -1;
      const i = !this.follow && sI >= 0 ? sI : this.nowIndex();
      this.center = i;
      const a = Math.max(0, i - WINDOW);
      rows = msgs.slice(a, Math.min(msgs.length, i + WINDOW + 1));
      pos = (m, k) => [a + k + 1, msgs.length];
    }
    const nowM = msgs[this.nowIndex()];
    // the list's one tab stop: the selected line, else the one playing now, else the first
    this.tabM = rows.includes(this.sel) ? this.sel : rows.includes(nowM) ? nowM : rows[0] || null;
    E.list.replaceChildren(...rows.map((m, k) => this._row(m, m === nowM, pos(m, k))));
    E.list.hidden = !rows.length;
    E.none.hidden = !!rows.length;
    E.none.textContent = this.query ? "No messages match. Try a shorter word or a chatter's name." : "No messages here yet. Add one below.";
    if (!this.query) this._highlight(this.nowIndex(), !had);
    if (this.editing) { const ed = E.list.querySelector(".ce-edit"); (focusEdit === "select" ? ed?.querySelector("select") : ed?.querySelector("input"))?.focus(); return; }
    if (had) {
      const row = [...E.list.children].find((r) => r._m === focusM) || [...E.list.children].find((r) => r._m === this.tabM);
      const btn = focusAct && row?.querySelector(`[data-act="${focusAct}"]`);
      (btn || row || E.list).focus({ preventScroll: false });
    }
  }

  // update selection classes / tab stops in place (no rebuild, so focus stays put)
  _markSel() {
    this.tabM = this.sel;
    for (const r of this.el.list.children) {
      const on = r._m === this.sel;
      r.classList.toggle("is-sel", on);
      r.tabIndex = on ? 0 : -1;
      r.querySelectorAll("button").forEach((b) => { b.tabIndex = on ? 0 : -1; });
    }
  }

  _rowLabel(m, role, pinned) {
    const who = role === "real" ? "real viewer" : role === "creator" ? "you" : role === "mod" ? "moderator" : role === "member" ? "member" : "";
    return `${fmtT(m.t)}, ${m.user}${who ? ` (${who})` : ""}: ${m.text}${pinned ? ". Pinned" : ""}`;
  }

  _row(m, isNow, [posIn, setSize] = []) {
    const role = this.roleOf(m.user);
    const real = m.kind === "real", sel = m === this.sel, stop = m === this.tabM;
    const pinned = this.doc.pinned.some((p) => p.user === m.user && p.text === m.text && p.t_start === m.t);
    const row = h(`div.ce-row${isNow ? ".is-now" : ""}${sel ? ".is-sel" : ""}${real ? ".k-real" : ""}${m.kind === "creator" ? ".k-creator" : ""}`,
      { role: "listitem", tabindex: stop ? "0" : "-1", "aria-posinset": posIn, "aria-setsize": setSize,
        onclick: (e) => { if (!e.target.closest("button, input, select")) this._select(m, true); } });
    row._m = m;
    if (this.editing === m) {
      row.setAttribute("aria-label", `Editing the line at ${fmtT(m.t)}`);
      const users = this.doc.crowd.filter((u) => u.role !== "real");
      const sel2 = h("select", { "aria-label": "Chatter" }, users.map((u) => h("option", { value: u.name }, `${u.role === "creator" ? "🎥 " : ""}${u.name}`)));
      sel2.value = m.user;
      const err = h("p.field-err", { id: "ce-edit-err", hidden: true });
      const inp = h("input", { type: "text", value: m.text, maxlength: MAX_TEXT, "aria-label": "Message text", "aria-describedby": "ce-edit-err ce-edit-keys",
        onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.editing = null; this.render(true); } } });
      inp.value = m.text;
      const commit = () => {
        if (!inp.value.trim()) { err.textContent = "A line can't be empty. Type something, or cancel and delete it."; err.hidden = false; inp.setAttribute("aria-invalid", "true"); inp.focus(); return; }
        this.editing = null; this.setText(m, inp.value, sel2.value); this.render(true);
      };
      row.classList.add("ce-edit");
      row.append(h("span.ce-t.mono", { "aria-hidden": "true" }, fmtT(m.t)), h("div.ce-editbox", {}, sel2, inp, err,
        h("div.row.tight", {}, h("button.btn.sm.primary", { type: "button", onclick: commit }, "Save line"),
          h("button.btn.sm.ghost", { type: "button", onclick: () => { this.editing = null; this.render(true); } }, "Cancel"),
          h("span.tiny.muted", { id: "ce-edit-keys" }, "Enter saves · Esc cancels"))));
      return row;
    }
    row.setAttribute("aria-label", this._rowLabel(m, role, pinned));
    const ti = sel ? "0" : "-1";
    const act = (key, label, tip, glyph, fn, cls = "") => h(`button.btn.ghost.sm.icon-btn${cls}`, { type: "button", tabindex: ti, "data-act": key, "aria-label": label, "data-tip": tip, onclick: fn },
      glyph.startsWith("i:") ? ic(glyph.slice(2)) : h("span", { "aria-hidden": "true" }, glyph));
    row.append(
      h("button.ce-t.mono", { type: "button", tabindex: ti, "data-act": "jump", "aria-label": `Play from ${fmtT(m.t)}`, onclick: () => this._select(m, true) }, fmtT(m.t)),
      h("span.ce-msg", { "aria-hidden": "true" },
        h("b.ce-who", { style: { color: ROLE_COLOR[role] || ROLE_COLOR.viewer } }, m.user),
        BADGE[role] ? h("span.ce-badge", { title: role === "real" ? "Real viewer" : role }, BADGE[role]) : null,
        pinned ? h("span.ce-badge", { title: "Pinned" }, "📌") : null,
        " ", h("span.ce-text", {}, m.text)),
      h("span.ce-acts", {},
        real ? null : act("edit", "Edit line", "Edit text / chatter (Enter)", "i:edit", () => { this.sel = m; this.editing = m; this.render(true); }),
        act("earlier", "−½s, move 0.5 seconds earlier", "0.5 s earlier ([)", "−½s", () => this.nudge(m, -0.5)), // names start with the button's own text
        act("later", "+½s, move 0.5 seconds later", "0.5 s later (])", "+½s", () => this.nudge(m, 0.5)),
        act("pin", "Pin line", "Pin at the top of the chat (P)", "i:pin", () => this.pin(m)),
        act("delete", "Delete line", "Delete (Del) · undoable", "i:trash", () => this.remove(m), ".danger")));
    return row;
  }

  _select(m, seek) {
    this.sel = m;
    if (seek && this.video.duration) { this.video.currentTime = Math.min(this.video.duration, m.t + 0.05); }
    this.render(true);
    [...this.el.list.children].find((r) => r._m === m)?.focus({ preventScroll: false });
  }

  _listKeys(e) {
    if (this.editing || e.target.closest("input, select") || e.ctrlKey || e.metaKey || e.altKey) return;
    const m = this.sel && this.idxOf(this.sel) >= 0 ? this.sel : e.target.closest(".ce-row")?._m;
    if (!m) return;
    const onRow = e.target.classList.contains("ce-row");
    const msgs = this.query ? [...this.el.list.children].map((r) => r._m).filter(Boolean) : this.doc.messages;
    const i = msgs.indexOf(m);
    const go = (j) => { e.preventDefault(); e.stopPropagation(); const n = msgs[clamp(j, 0, msgs.length - 1)]; if (!n || n === m) return; this.follow = false; this.el.follow.checked = false; this._select(n, true); };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "PageDown") go(i + 10);
    else if (e.key === "PageUp") go(i - 10);
    else if (e.key === "Home" && onRow) go(0);
    else if (e.key === "End" && onRow) go(msgs.length - 1);
    else if (e.key === "Enter" && onRow && m.kind !== "real") { e.preventDefault(); this.sel = m; this.editing = m; this.render(true); }
    else if ((e.key === "Delete" || e.key === "Backspace") && onRow) { e.preventDefault(); this.remove(m); }
    else if (e.key.toLowerCase() === "p" && onRow) { e.preventDefault(); this.pin(m); }
    else if ((e.key === "[" || e.key === "]") && onRow) { e.preventDefault(); this.nudge(m, e.key === "[" ? -0.5 : 0.5); }
  }

  _renderPins() {
    const E = this.el;
    const had = E.pins.contains(document.activeElement) ? [...E.pins.querySelectorAll("[data-unpin]")].indexOf(document.activeElement) : -2;
    if (!this.doc.pinned.length) {
      E.pins.replaceChildren(h("p.small.muted.ce-pin-empty", {}, ic("pin"), h("span", {}, "Nothing pinned. Pin a line (or press P) to show it in a bar at the top of the chat.")));
      if (had > -2) E.pinSum.focus();
      return;
    }
    E.pins.replaceChildren(...this.doc.pinned.map((p, k) => {
      const len = p.t_end - p.t_start;
      const sel = h("select", { "aria-label": `Show ${p.user}'s pin for`, onchange: (e) => this.setPinEnd(p, e.target.value === "end" ? "end" : +e.target.value) },
        [10, 20, 30, 60, 120].map((s) => h("option", { value: s }, `${s} s`)), h("option", { value: "end" }, "until the end"));
      sel.value = [10, 20, 30, 60, 120].find((s) => Math.abs(s - len) < 0.6) ?? (Math.abs(p.t_end - this.duration) < 0.6 ? "end" : "");
      if (!sel.value) sel.prepend(h("option", { value: "", selected: true, disabled: true }, `${Math.round(len)} s`));
      return h("div.ce-pin", {},
        h("button.ce-t.mono", { type: "button", "aria-label": `Play from ${fmtT(p.t_start)} (${p.user}'s pin)`, onclick: () => { this.video.currentTime = p.t_start + 0.05; } }, fmtT(p.t_start)),
        h("span.ce-msg", {}, h("b", {}, p.user), " ", h("span.ce-text", {}, p.text)),
        sel, h("button.btn.ghost.sm", { type: "button", "data-unpin": k, "aria-label": `Unpin ${p.user}: ${p.text}`, onclick: () => { this.unpin(p); announce("Unpinned. Ctrl+Z undoes."); } }, "Unpin"));
    }));
    if (had >= 0) { const b = E.pins.querySelectorAll("[data-unpin]"); (b[Math.min(had, b.length - 1)] || E.pinSum).focus(); }
  }
}
ChatEditor._revs = 0;
ChatEditor.CREATOR = CREATOR;
