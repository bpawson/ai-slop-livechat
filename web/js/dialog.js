// Accessible modal dialogs on native <dialog>: showModal() makes the rest of the page inert, Esc cancels, focus
// is trapped inside and returned to whatever opened it. Use confirmDialog() instead of window.confirm().
//
//   if (!(await confirmDialog("Delete 3 comments for good?", { confirmLabel: "Delete", danger: true }))) return;
//   const choice = await openDialog({ title: "Export", body: node, actions: [{ label: "Cancel", value: null },
//                                     { label: "Export", value: "go", variant: "primary" }] });
//   enhanceDialog(document.getElementById("my-dlg"));   // existing markup: focus return + backdrop click + trap
//   showModal(dlg, focusEl);                            // open an existing dialog the same way
import { trapFocus, rememberFocus, uniqueId, focusables, prefersReducedMotion } from "./a11y.js";

const X_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

/**
 * Wire an existing <dialog> once: focus goes back to the opener on close, Tab cycles inside, a click on the
 * backdrop closes it (unless lightDismiss: false or data-no-light-dismiss), and it gets an accessible name check.
 */
export function enhanceDialog(dlg, { lightDismiss = true } = {}) {
  if (!dlg || dlg.dataset.enhanced) return dlg;
  dlg.dataset.enhanced = "1";
  dlg.classList.add("ui-dialog");
  let untrap = null, restore = null;
  const opened = () => {
    restore = rememberFocus();
    untrap?.(); untrap = trapFocus(dlg);
  };
  // wrap showModal/close so callers that open/close the dialog themselves still get focus return. Cleanup runs
  // right when close() is called (and again, harmlessly, on the "close" event for form[method=dialog] closes).
  const nativeShow = dlg.showModal.bind(dlg), nativeClose = dlg.close.bind(dlg);
  const cleanup = () => { untrap?.(); untrap = null; const r = restore; restore = null; r?.(); };
  dlg.showModal = () => { if (!dlg.open) { opened(); nativeShow(); } };
  dlg.close = (value) => { const was = dlg.open; value === undefined ? nativeClose() : nativeClose(value); if (was) { cleanup(); dlg.dispatchEvent(new Event("ui:close")); } };
  dlg.addEventListener("close", cleanup);
  // Esc: handled here too (cancelable "cancel" event, then close) so it behaves the same in every browser
  dlg.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || !dlg.open) return;
    e.preventDefault();
    if (dlg.dispatchEvent(new Event("cancel", { cancelable: true }))) dlg.close("cancel");
  });
  if (lightDismiss && !dlg.hasAttribute("data-no-light-dismiss")) {
    // pointerdown + click both on the <dialog> itself (outside its content box) = backdrop click
    let downOnBackdrop = false;
    const outside = (e) => {
      const r = dlg.getBoundingClientRect();
      return e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    };
    dlg.addEventListener("pointerdown", (e) => { downOnBackdrop = outside(e); });
    dlg.addEventListener("click", (e) => {
      if (downOnBackdrop && outside(e)) {
        const ev = new Event("cancel", { cancelable: true });
        if (dlg.dispatchEvent(ev)) dlg.close("cancel");
      }
      downOnBackdrop = false;
    });
  }
  return dlg;
}

/** Open an existing <dialog> modally (enhanced), focusing focusEl, [autofocus] or the first control. */
export function showModal(dlg, focusEl = null) {
  enhanceDialog(dlg);
  dlg.showModal();
  const target = focusEl || dlg.querySelector("[autofocus]") || focusables(dlg.querySelector(".dlg-body") || dlg)[0] || focusables(dlg)[0];
  target?.focus();
  return dlg;
}

/**
 * Build and open a modal dialog. Resolves with the clicked action's `value` or null when dismissed (Esc, ✕, backdrop).
 * body: string | Node. actions: [{ label, value, variant: "primary" | "danger" | "ghost", autofocus }].
 * role: "dialog" (default) or "alertdialog" for confirmations that interrupt.
 */
export function openDialog({ title = "", body = "", actions = [{ label: "Close", value: null, variant: "primary" }],
  role = "dialog", dismissible = true, className = "", size = "", initialFocus = null, onOpen = null } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = `ui-dlg ${size ? "ui-dlg-" + size : ""} ${className}`.trim();
    if (role === "alertdialog") dlg.setAttribute("role", "alertdialog");
    const titleId = uniqueId("dlg-t"), bodyId = uniqueId("dlg-b");
    dlg.setAttribute("aria-labelledby", titleId);

    const head = document.createElement("div");
    head.className = "dlg-head";
    const h = document.createElement("h2");
    h.id = titleId;
    h.className = "dlg-title";
    h.textContent = title;
    head.append(h);
    if (dismissible) {
      const x = document.createElement("button");
      x.type = "button";
      x.className = "btn ghost sm icon dlg-x";
      x.setAttribute("aria-label", "Close");
      x.innerHTML = X_SVG;
      x.addEventListener("click", () => dlg.close(""));
      head.append(x);
    }
    const bodyEl = document.createElement("div");
    bodyEl.className = "dlg-body";
    bodyEl.id = bodyId;
    if (body instanceof Node) bodyEl.append(body);
    else String(body).split(/\n{2,}/).forEach((para) => { const p = document.createElement("p"); p.textContent = para; bodyEl.append(p); });
    if (bodyEl.textContent.trim()) dlg.setAttribute("aria-describedby", bodyId);

    const foot = document.createElement("div");
    foot.className = "dlg-foot";
    const values = new Map();
    let focusBtn = null;
    actions.forEach((a, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn ${a.variant === "primary" ? "primary" : a.variant === "danger" ? "danger-solid" : a.variant === "ghost" ? "ghost" : ""}`.trim();
      b.textContent = a.label;
      const key = `a${i}`;
      values.set(key, a.value === undefined ? a.label : a.value);
      b.addEventListener("click", () => dlg.close(key));
      if (a.autofocus) focusBtn = b;
      foot.append(b);
    });

    dlg.append(head, bodyEl, foot);
    if (!dismissible) {
      dlg.dataset.noLightDismiss = "";
      dlg.addEventListener("cancel", (e) => e.preventDefault());
    }
    enhanceDialog(dlg, { lightDismiss: dismissible });
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const v = values.has(dlg.returnValue) ? values.get(dlg.returnValue) : null;
      // let it drop away first (app.css: a dialog leaves in --dur-exit, 160ms); the answer goes back right now
      if (prefersReducedMotion()) dlg.remove(); else setTimeout(() => dlg.remove(), 200);
      resolve(v);
    };
    dlg.addEventListener("ui:close", finish);
    dlg.addEventListener("close", finish);
    document.body.append(dlg);
    dlg.showModal();
    onOpen?.(dlg);
    const want = typeof initialFocus === "string" ? dlg.querySelector(initialFocus) : initialFocus;
    (want || focusBtn || foot.querySelector(".btn.primary") || foot.lastElementChild || dlg)?.focus();
  });
}

/**
 * Promise-based replacement for window.confirm(). Resolves true when confirmed.
 * Destructive confirmations (danger: true) start on the safe "Cancel" button.
 */
export async function confirmDialog(message, { title = "Are you sure?", confirmLabel = "Confirm", cancelLabel = "Cancel",
  danger = false, body = null } = {}) {
  const content = body instanceof Node ? body : null;
  let node = message;
  if (content) {
    node = document.createElement("div");
    if (message) { const p = document.createElement("p"); p.textContent = message; node.append(p); }
    node.append(content);
  }
  const v = await openDialog({
    title, body: node, role: "alertdialog", className: "ui-confirm",
    actions: [
      { label: cancelLabel, value: false, autofocus: danger },
      { label: confirmLabel, value: true, variant: danger ? "danger" : "primary", autofocus: !danger },
    ],
  });
  return v === true;
}

/** window.alert() replacement: one OK button. */
export function alertDialog(message, { title = "Heads up", okLabel = "OK" } = {}) {
  return openDialog({ title, body: message, role: "alertdialog", actions: [{ label: okLabel, value: true, variant: "primary" }] }).then(() => undefined);
}
