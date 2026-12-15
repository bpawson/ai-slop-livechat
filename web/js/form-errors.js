// Accessible form errors for the public pages (login, account, creator drop page): an inline message under each
// field (aria-invalid + aria-describedby) and, when more than one field is wrong, a focused error summary that links
// to each field. Styles: css/app.css (.field-error, .error-summary: the one site-wide error style).
//
//   import { showErrors, clearErrors, guardEmailForms } from "./form-errors.js";
//   showErrors(form, [{ input: nameEl, msg: "Add a name" }])   // focuses the field (or the summary when 2+)
//   clearErrors(form)

import { icon } from "./icons.js";

const idFor = (input) => `${input.id || (input.id = `f-${Math.random().toString(36).slice(2, 8)}`)}-error`;

export function setFieldError(input, msg) {
  const id = idFor(input);
  let el = document.getElementById(id);
  if (!msg) {
    input.removeAttribute("aria-invalid");
    if (el) el.remove();
    const rest = (input.getAttribute("aria-describedby") || "").split(/\s+/).filter((x) => x && x !== id);
    if (rest.length) input.setAttribute("aria-describedby", rest.join(" ")); else input.removeAttribute("aria-describedby");
    return;
  }
  if (!el) {
    el = document.createElement("p");
    el.id = id;
    el.className = "field-error";
    input.insertAdjacentElement("afterend", el);
  }
  el.textContent = msg;
  input.setAttribute("aria-invalid", "true");
  const ids = new Set((input.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
  ids.add(id);
  input.setAttribute("aria-describedby", [...ids].join(" "));
}

export function clearErrors(form) {
  form.querySelectorAll("[aria-invalid=true]").forEach((i) => setFieldError(i, ""));
  form.querySelector(".error-summary")?.remove();
}

/** errors: [{input, msg}]. One error: inline + focus the field. Several: inline + a summary at the top of the form. */
export function showErrors(form, errors) {
  clearErrors(form);
  if (!errors.length) return;
  errors.forEach(({ input, msg }) => setFieldError(input, msg));
  if (errors.length === 1) { errors[0].input.focus(); return; }
  const box = document.createElement("div");
  box.className = "error-summary";
  box.tabIndex = -1;
  box.setAttribute("role", "alert");
  const h = document.createElement("h3"); // forms sit under a section h2
  h.append(icon("warning"), `Fix ${errors.length} things to continue`);
  const ul = document.createElement("ul");
  for (const { input, msg } of errors) {
    const a = document.createElement("a");
    a.href = `#${input.id}`;
    a.textContent = msg;
    a.addEventListener("click", (e) => { e.preventDefault(); input.focus(); });
    const li = document.createElement("li");
    li.append(a);
    ul.append(li);
  }
  box.append(h, ul);
  form.prepend(box);
  box.focus();
}

/** The shared magic-link form (ui.js signInForm) re-renders itself; this watches a container and replaces the
 *  browser's validation bubble for its email field with an inline, announced error that clears as you type. */
export function guardEmailForms(root) {
  const msg = (input) => (input.validity.valueMissing ? "Enter your email address." : "Enter a valid email address, like you@example.com.");
  root.addEventListener("invalid", (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "email") return;
    e.preventDefault(); // no native bubble: the message lives next to the field, where it's read out
    setFieldError(input, msg(input));
    if (!root.contains(document.activeElement) || document.activeElement !== input) input.focus();
  }, true);
  root.addEventListener("input", (e) => {
    const input = e.target;
    if (input instanceof HTMLInputElement && input.getAttribute("aria-invalid") === "true" && input.checkValidity()) setFieldError(input, "");
  });
}
