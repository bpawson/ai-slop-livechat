// Tooltips: shown on hover AND keyboard focus, dismissable with Esc, hoverable (the pointer can move onto the tip)
// and persistent until pointer/focus leaves (WCAG 1.4.13). A tooltip only repeats or supplements information:
// never put the only label of a control in one (icon buttons still need aria-label).
//
//   <button data-tooltip="Copies the link">…</button>      // declarative: works anywhere once initTooltips() ran
//   tooltip(el, "Text")                                    // imperative; returns a function that removes it
import { uniqueId, liveHost } from "./a11y.js";

let tip = null, owner = null, hideTimer = 0;

function tipEl() {
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "tip";
    tip.id = uniqueId("tip");
    tip.setAttribute("role", "tooltip");
    tip.hidden = true;
    tip.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    tip.addEventListener("mouseleave", () => scheduleHide());
  }
  const host = liveHost();
  if (tip.parentElement !== host) host.append(tip);
  return tip;
}

function textFor(el) { return el.dataset.tooltip || el.getAttribute("data-tip") || ""; }

function place(el) {
  const t = tip, r = el.getBoundingClientRect();
  t.style.left = "0px"; t.style.top = "0px";
  const tr = t.getBoundingClientRect();
  const gap = 8, vw = document.documentElement.clientWidth, vh = window.innerHeight;
  let top = r.top - tr.height - gap, below = false;
  if (top < 8 || el.dataset.tooltipPos === "bottom") { top = r.bottom + gap; below = true; }
  if (below && top + tr.height > vh - 8) top = Math.max(8, r.top - tr.height - gap);
  let left = r.left + r.width / 2 - tr.width / 2;
  left = Math.max(8, Math.min(left, vw - tr.width - 8));
  t.style.left = `${Math.round(left)}px`;
  t.style.top = `${Math.round(top)}px`;
  t.dataset.side = below ? "bottom" : "top";
}

function show(el) {
  const text = textFor(el);
  if (!text) return;
  clearTimeout(hideTimer);
  const t = tipEl();
  if (owner && owner !== el) release(owner);
  owner = el;
  t.textContent = text;
  t.hidden = false;
  // describe the trigger while the tip is up (unless the tip only repeats its accessible name)
  const name = (el.getAttribute("aria-label") || el.textContent || "").trim();
  if (name !== text.trim()) {
    const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
    if (!ids.includes(t.id)) { ids.push(t.id); el.setAttribute("aria-describedby", ids.join(" ")); el.dataset.tipDescribed = "1"; }
  }
  place(el);
}
function release(el) {
  if (el?.dataset.tipDescribed) {
    const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter((id) => id && id !== tip?.id);
    ids.length ? el.setAttribute("aria-describedby", ids.join(" ")) : el.removeAttribute("aria-describedby");
    delete el.dataset.tipDescribed;
  }
}
function hide() {
  clearTimeout(hideTimer);
  if (tip) tip.hidden = true;
  release(owner);
  owner = null;
}
function scheduleHide() { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 120); }

const SEL = "[data-tooltip], [data-tip]";
let wired = false;
/** Turn on declarative [data-tooltip] tooltips for the whole document (idempotent; renderHeader calls it). */
export function initTooltips() {
  if (wired) return;
  wired = true;
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const el = e.target.closest?.(SEL);
    if (el) show(el);
  });
  document.addEventListener("pointerout", (e) => {
    const el = e.target.closest?.(SEL);
    if (el && el === owner && !el.contains(e.relatedTarget) && e.relatedTarget !== tip) scheduleHide();
  });
  document.addEventListener("focusin", (e) => {
    const el = e.target.closest?.(SEL);
    if (el && (e.target.matches(":focus-visible") || el === e.target)) show(el); else if (owner && !owner.contains(e.target)) hide();
  });
  document.addEventListener("focusout", (e) => { if (owner && owner.contains(e.target) && !owner.contains(e.relatedTarget)) hide(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && owner && tip && !tip.hidden) { hide(); e.preventDefault(); e.stopPropagation(); } }, true);
  window.addEventListener("scroll", () => { if (owner) place(owner); }, { passive: true, capture: true });
  window.addEventListener("resize", () => { if (owner) hide(); });
}

/** Attach a tooltip to one element. Returns a function that removes it. */
export function tooltip(el, text, { position } = {}) {
  initTooltips();
  el.dataset.tooltip = text;
  if (position) el.dataset.tooltipPos = position;
  return () => { if (owner === el) hide(); delete el.dataset.tooltip; delete el.dataset.tooltipPos; };
}
