// Toast notifications. Visual stack bottom-right (on phones one at a time, the newest); the text is read through the
// shared live regions (a11y.js): politely for info/ok/warn, assertively for errors. Toasts pause while hovered or
// focused, can carry one action (e.g. Undo) and always have a dismiss button. While a modal dialog is open the stack
// moves into that dialog so it stays visible, clickable and audible (everything outside a modal is inert).
//
//   toast("Saved")                                   // old signature still works: toast(msg, kind, ms)
//   toast("Upload failed", "error", 8000)
//   const t = toast("Comment deleted", { kind: "ok", action: { label: "Undo", onClick: restore } });
//   t.dismiss();
import { announce, liveHost } from "./a11y.js";

const KINDS = new Set(["info", "ok", "success", "warn", "error"]);
const DEFAULT_MS = { info: 4500, ok: 4500, success: 4500, warn: 6500, error: 8000 };
const ACTION_MIN_MS = 10000; // time to reach an Undo button by keyboard
const NARROW = "(max-width: 560px)"; // = app.css: the phone layout of the stack (one toast at a time)

function stack() {
  let box = document.getElementById("toasts");
  if (!box) {
    box = document.createElement("div");
    box.id = "toasts";
    box.className = "toast-stack";
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Notifications");
    box.hidden = true;
    document.body.append(box);
  } else if (!box.classList.contains("toast-stack")) {
    // an older page created #toasts itself (role=status): make it a quiet container, announcements go via a11y.js
    box.classList.add("toast-stack");
    box.removeAttribute("aria-live");
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Notifications");
  }
  const host = liveHost();
  if (box.parentElement !== host) {
    host.append(box);
    if (host !== document.body) {
      const back = () => { if (box.parentElement === host) document.body.append(box); };
      host.addEventListener("close", back, { once: true });
      host.addEventListener("ui:close", back, { once: true });
    }
  }
  return box;
}

function parseArgs(kindOrOpts, ms) {
  let o = {};
  if (typeof kindOrOpts === "string") o.kind = kindOrOpts;
  else if (kindOrOpts && typeof kindOrOpts === "object") o = { ...kindOrOpts };
  if (typeof ms === "number") o.timeout = ms;
  else if (ms && typeof ms === "object") Object.assign(o, ms);
  o.kind = KINDS.has(o.kind) ? o.kind : "info";
  if (o.timeout == null) o.timeout = o.duration ?? o.ms ?? DEFAULT_MS[o.kind];
  if (o.action && o.timeout > 0) o.timeout = Math.max(o.timeout, ACTION_MIN_MS);
  return o;
}

const ICONS = { info: "i", ok: "✓", success: "✓", warn: "!", error: "!" };

/**
 * Show a toast. msg: string or Node. Second arg: kind string ("info" | "ok" | "warn" | "error") or options
 * { kind, timeout (ms, 0 = stays until dismissed), action: { label, onClick }, announce: false }.
 * Returns { el, dismiss }.
 */
export function toast(msg, kindOrOpts = "info", ms) {
  const o = parseArgs(kindOrOpts, ms);
  const box = stack();
  const el = document.createElement("div");
  el.className = `toast ${o.kind}`;
  const icon = document.createElement("span");
  icon.className = "toast-ico";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = ICONS[o.kind];
  const body = document.createElement("div");
  body.className = "toast-msg";
  body.append(msg instanceof Node ? msg : String(msg ?? ""));
  el.append(icon, body);

  let timer = 0, left = o.timeout, started = 0, gone = false, returnTo = null;
  const dismiss = () => {
    if (gone) return;
    gone = true; clearTimeout(timer);
    const hadFocus = el.contains(document.activeElement);
    el.classList.add("leaving");
    const done = () => {
      el.remove();
      if (!box.children.length) box.hidden = true;
      if (!hadFocus) return;
      // focus goes back to where it came from (or somewhere sensible inside the current modal / page)
      if (returnTo?.isConnected && !returnTo.closest("[inert]")) { returnTo.focus({ preventScroll: true }); return; }
      const host = liveHost();
      const fallback = host === document.body ? document.getElementById("main") : host.querySelector("button, [href], input, [tabindex]");
      fallback?.focus?.({ preventScroll: true });
    };
    // CSS animation when motion is allowed; otherwise right away
    const dur = parseFloat(getComputedStyle(el).animationDuration) || 0;
    dur > 0.01 ? setTimeout(done, 160) : done();
  };

  if (o.action?.label) {
    const act = document.createElement("button");
    act.type = "button";
    act.className = "btn sm toast-action";
    act.textContent = o.action.label;
    act.addEventListener("click", async () => {
      try { await o.action.onClick?.(); } finally { dismiss(); }
    });
    el.append(act);
  }
  const x = document.createElement("button");
  x.type = "button";
  x.className = "toast-x";
  x.setAttribute("aria-label", "Dismiss notification");
  x.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  x.addEventListener("click", dismiss);
  el.append(x);
  el.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); dismiss(); } });

  // pause while the pointer or keyboard focus is on the toast (WCAG 2.2.1), resume after
  const run = () => { if (left > 0 && !gone) { started = Date.now(); clearTimeout(timer); timer = setTimeout(dismiss, left); } };
  const pause = () => { if (started) { left = Math.max(1500, left - (Date.now() - started)); started = 0; } clearTimeout(timer); };
  el.addEventListener("mouseenter", pause);
  el.addEventListener("mouseleave", () => { if (!el.contains(document.activeElement)) run(); });
  el.addEventListener("focusin", (e) => { if (e.relatedTarget && !el.contains(e.relatedTarget)) returnTo = e.relatedTarget; pause(); });
  el.addEventListener("focusout", (e) => { if (!el.contains(e.relatedTarget) && !el.matches(":hover")) run(); });

  el._toast = { dismiss, action: !!o.action?.label };
  box.hidden = false;
  box.append(el);
  // Phones: the stack is full width along the bottom, so two toasts pile up over the page's own buttons. One at a time
  // there: the newer replaces the older. An older one with an action (Undo) is only hidden behind it (app.css), so its
  // action comes back when the newer one goes; one holding keyboard focus stays put.
  if (window.matchMedia?.(NARROW).matches) {
    for (const t of [...box.children]) if (t !== el && !t._toast?.action && !t.contains(document.activeElement)) t._toast?.dismiss();
  }
  while (box.children.length > 4) box.firstElementChild.remove(); // keep the stack short
  run();

  if (o.announce !== false) {
    let text = body.textContent.trim();
    if (o.action?.label) text += `. ${o.action.label} is available in the notifications region.`;
    announce(text, o.kind === "error" ? "assertive" : "polite");
  }
  return { el, dismiss };
}

export function dismissAllToasts() {
  document.querySelectorAll("#toasts .toast").forEach((t) => t.querySelector(".toast-x")?.click());
}
