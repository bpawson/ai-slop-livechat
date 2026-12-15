// Sign-in for returning users. New accounts start at Easy setup (/start/), which has its own sign-in step.
import { renderHeader, getMe, signInForm, footer, $ } from "./ui.js";
import { guardEmailForms } from "./form-errors.js";

const qs = new URLSearchParams(location.search);
const raw = qs.get("next") || "/app.html";
// same-site paths only (the server checks again)
const next = /^\/(?![/\\])/.test(raw) && !/[\s\\]/.test(raw) ? raw : "/app.html";

// what the server's verify step can send back in ?login_error=, with what to do about it
function explain(msg) {
  const m = msg.toLowerCase();
  if (m.includes("already used")) return "Each link works once. Enter your email below for a fresh one.";
  if (m.includes("expired")) return "Links last 15 minutes. Enter your email below for a fresh one.";
  if (m.includes("invalid")) return "The link may have been cut off when it was copied. Enter your email below for a fresh one.";
  if (m.includes("suspended")) return "Contact support if you think this is a mistake.";
  return "Enter your email below to get a new sign-in link.";
}

(async () => {
  let me = null;
  try { me = await getMe(); } catch { /* offline: still show the form */ }
  if (me) { location.replace(next); return; }
  renderHeader({ active: "login.html", me: null });
  const err = (qs.get("login_error") || "").slice(0, 200);
  if (err) {
    const box = $("#login-error");
    box.replaceChildren();
    const b = document.createElement("b");
    b.textContent = err;
    box.append(b, " ", explain(err));
    box.hidden = false;
  }
  if (qs.get("signed_out")) { $("#login-note").textContent = "You're signed out on this browser."; $("#login-note").hidden = false; }
  if (qs.get("deleted")) { $("#login-note").textContent = "Your account was deleted and you're signed out. Thanks for trying AI Slop Livechat."; $("#login-note").hidden = false; }
  guardEmailForms($("#login-slot"));
  $("#login-slot").append(signInForm({ next, title: "Sign in", compact: true })); // the line under "Welcome back" explains it
  if (!err) $("#signin-email").focus();
  document.body.append(footer());
})();
