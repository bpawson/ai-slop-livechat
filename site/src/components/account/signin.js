// @ts-check
// The sign-in form: an email, then "check your inbox". One form signs in and makes an account (10 free minutes,
// no card). Used on the Sign in face, and inline wherever a signed-out visitor needs an account (Community,
// Account, the owner panel). While new accounts are paused the server answers 403 signups_closed for a new address,
// and the form offers the waitlist instead.
//
//   const form = signInForm({ next: '/account/' });   el.append(form.el);   ...   form.stop();

import { browserApi, isSignupsClosed, ApiError } from '../../lib/api.js';
import { h, announce } from './ui.js';
import { landingAfterSignIn, remember } from './session.js';

/**
 * What the Sign in face says about ?login_error= (where the server's verify step sends a bad, expired or used link,
 * server/app/auth.py). Only the server's own messages are recognised, and the face says them in its own words:
 * anything else in the address (a link anyone could have made) becomes one plain line, so a page of ours never
 * shows words a stranger typed. @param {string | null} raw @returns {{ said: string, todo: string } | null}
 */
export function loginError(raw) {
  const m = String(raw || '').trim().toLowerCase();
  if (!m) return null;
  const fresh = 'Put your email in below for a fresh one.';
  if (m === 'this sign-in link was already used. request a new one.') return { said: 'That sign-in link was already used.', todo: `Each link works once. ${fresh}` };
  if (m === 'this sign-in link expired. request a new one.') return { said: 'That sign-in link expired.', todo: `Links last 15 minutes. ${fresh}` };
  if (m === 'this sign-in link is invalid.') return { said: "That sign-in link didn't work.", todo: `It may have been cut off when it was copied. ${fresh}` };
  if (m === 'this account is suspended.') return { said: 'This account is suspended.', todo: 'Contact support if you think this is a mistake.' };
  if (m === "ai slop livechat isn't open for new accounts yet.") return { said: "AI Slop Livechat isn't open for new accounts yet.", todo: 'Put your email in below to join the waitlist.' };
  return { said: "That sign-in link didn't work.", todo: 'Put your email in below to get a new one.' };
}

const RESEND_AFTER_S = 30;
const LINK_TTL_MIN = 15;
const CLOSED = 'New accounts are paused for the moment. Existing accounts can still sign in.';

/** What went wrong, said for a person. @param {unknown} err */
function problem(err) {
  if (!(err instanceof ApiError)) return String(/** @type {any} */ (err)?.message || err);
  if (err.status === 429) return "That's a lot of sign-in emails in a short time. Wait about 10 minutes, then try again. A link we already sent still works for 15 minutes.";
  if (err.status === 503) return "Sign-in by email isn't available yet. Try the demo meanwhile.";
  if (err.status === 502) return "Our email provider didn't take the message. Try again in a minute.";
  return err.friendly;
}

let n = 0;

/**
 * The form. `title` is its heading; '' leaves it out (the Sign in face's own heading says it).
 * @param {{ next: string, title?: string, focus?: boolean }} o
 * @returns {{ el: HTMLElement, stop: () => void }}
 */
export function signInForm({ next, title = 'Sign in', focus = false }) {
  const { api, demo } = browserApi();
  const id = `signin-${++n}`;
  const box = h('div', { class: 'signin card' });
  let sentTo = '', timer = 0, poll = 0;
  const stop = () => { clearInterval(timer); clearInterval(poll); };

  function showForm(prefill = '') {
    stop();
    const email = /** @type {HTMLInputElement} */ (h('input', { type: 'email', id: `${id}-email`, name: 'email', required: true, autocomplete: 'email',
      inputmode: 'email', placeholder: 'you@channel.com', value: prefill, 'aria-describedby': `${id}-err` }));
    const err = h('p', { class: 'err', id: `${id}-err`, hidden: true });
    const status = h('p', { class: 'small', role: 'status' });
    const closed = h('div', { hidden: true });
    const btn = /** @type {HTMLButtonElement} */ (h('button', { type: 'submit', class: 'go' }, 'Email me a sign-in link'));
    const fieldError = (/** @type {string} */ msg) => {
      err.textContent = msg; err.hidden = !msg;
      if (msg) { email.setAttribute('aria-invalid', 'true'); email.focus(); announce(msg, 'assertive'); } else email.removeAttribute('aria-invalid');
    };
    email.addEventListener('input', () => { if (!err.hidden && email.checkValidity() && email.value.trim()) fieldError(''); closed.hidden = true; });

    /** @param {string} addr @param {string} msg */
    function showClosed(addr, msg) {
      status.textContent = '';
      const note = h('p', { class: 'small', role: 'status' });
      const join = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'pick' }, 'Tell me when it opens'));
      join.addEventListener('click', async () => {
        join.disabled = true; note.textContent = 'Adding you to the list...';
        try {
          await api.waitlist(addr);
          const done = h('p', { tabindex: '-1' }, h('b', {}, "You're on the list. "), `We'll email ${addr} once, when new accounts open.`);
          closed.replaceChildren(done); done.focus();
        } catch (e) { join.disabled = false; note.textContent = e instanceof ApiError ? e.friendly : "Couldn't add you just now. Try again in a minute."; }
      });
      closed.replaceChildren(h('div', { class: 'note' }, h('p', {}, msg && !msg.startsWith('Request failed') ? msg : CLOSED),
        h('p', { class: 'small' }, 'Want one email the day it opens? Nothing else.'), join, note));
      closed.hidden = false;
      announce(`${msg || CLOSED} You can ask to be told when it opens.`, 'assertive');
    }

    const form = h('form', { class: 'stack', novalidate: true, ...(title ? {} : { 'aria-label': 'Sign in' }) },
      title ? h('h2', {}, title) : null,
      h('div', { class: 'field' }, h('label', { for: email.id }, 'Email'), email, err),
      h('div', {}, btn), status, closed,
      h('p', { class: 'small' }, 'You must be 18 or older. By continuing you agree to the ', h('a', { href: '/legal/terms/' }, 'Terms'), ' and the ',
        h('a', { href: '/legal/privacy/' }, 'Privacy Policy'), '. We only email you sign-in links and important account notices.'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const addr = email.value.trim();
      if (!addr) return fieldError('Enter your email address.');
      if (!email.checkValidity()) return fieldError('Enter a whole email address, like you@example.com.');
      fieldError('');
      btn.disabled = true; status.textContent = 'Sending your link...';
      try {
        await api.magicLink(addr, next);
        sentTo = addr;
        showSent();
      } catch (ex) {
        if (isSignupsClosed(ex)) { showClosed(addr, /** @type {ApiError} */ (ex).message); return; }
        const msg = problem(ex);
        if (ex instanceof ApiError && (ex.status === 400 || ex.status === 422)) { status.textContent = ''; fieldError(msg); }
        else { status.textContent = msg; announce(msg, 'assertive'); }
      } finally { btn.disabled = false; }
    });
    box.replaceChildren(form);
    if (focus) email.focus();
    return email;
  }

  function showSent() {
    const status = h('p', { class: 'small', role: 'status' });
    const resend = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'pick', disabled: true }));
    let left = RESEND_AFTER_S;
    const tick = () => {
      if (left > 0) { resend.disabled = true; resend.textContent = `Resend link (${left--} s)`; }
      else { resend.disabled = false; resend.textContent = 'Resend link'; clearInterval(timer); }
    };
    clearInterval(timer); tick(); timer = window.setInterval(tick, 1000);
    resend.addEventListener('click', async () => {
      resend.disabled = true; status.textContent = 'Sending another link...';
      try {
        await api.magicLink(sentTo, next);
        status.textContent = 'Sent again. Use the newest email: each link works once.';
        left = RESEND_AFTER_S * 2; clearInterval(timer); tick(); timer = window.setInterval(tick, 1000);
      } catch (e) { status.textContent = problem(e); resend.disabled = false; }
    });
    const head = h('h2', { tabindex: '-1' }, 'Check your inbox');
    box.replaceChildren(h('div', { class: 'stack' },
      head,
      h('p', {}, 'We sent a sign-in link to ', h('b', {}, sentTo), `. Click it and you're signed in. It works once and runs out in ${LINK_TTL_MIN} minutes.`),
      h('p', { class: 'small' }, "Opened it on this device? This page carries on by itself. Opened it on your phone? You'll see a Continue button there that signs that device in instead."),
      demo ? h('p', { class: 'note' }, "Demo: no email is sent, and you're already signed in to the demo. ", h('a', { href: '/make/?demo=1&sample=1' }, 'Open the demo')) : null,
      h('div', { class: 'row' }, resend, h('button', { type: 'button', class: 'pick', onclick: () => showForm(sentTo).focus() }, 'Use a different email')),
      status,
      h('details', { class: 'tips' }, h('summary', {}, "Didn't get it?"),
        h('ul', {},
          h('li', {}, 'Give it a minute, then look in spam, junk and the Promotions or Updates tabs. The subject is ', h('i', {}, 'Your AI Slop Livechat sign-in link'), '.'),
          h('li', {}, 'Check the address above for typos. If it’s wrong, use a different email.'),
          h('li', {}, 'Work and school inboxes sometimes hold links for scanning. A personal address is usually faster.'),
          h('li', {}, 'Resend gives you a fresh link. You can ask for 3 links per 10 minutes.'),
          h('li', {}, 'Still stuck? ', h('a', { href: '/help/#signin' }, 'Sign-in help'), '.')))));
    head.focus();
    // the link opens in another tab of this browser: notice the new session and carry on
    clearInterval(poll);
    const started = Date.now();
    poll = window.setInterval(async () => {
      if (document.hidden || !box.isConnected) return;
      if (Date.now() - started > LINK_TTL_MIN * 60e3) { clearInterval(poll); return; }
      try {
        const st = await api.session();
        if (st?.signed_in && !demo) { clearInterval(poll); remember(true); location.assign(landingAfterSignIn(next, st)); }
      } catch { /* offline: keep waiting */ }
    }, 4000);
  }

  showForm();
  return { el: box, stop };
}

/**
 * What a signed-in face shows a signed-out visitor, the same on Account, Community and the owner panel: one line of
 * what's here, the form, and (if there's one) the line for someone new.
 * @param {{ next: string, lede: string, newHere?: (string | Node)[] }} o
 * @returns {{ el: HTMLElement, stop: () => void }}
 */
export function signInGate({ next, lede, newHere }) {
  const form = signInForm({ next });
  const el = h('div', { class: 'gatebox' }, h('p', { class: 'lede' }, lede), form.el, newHere ? h('p', { class: 'small newhere' }, ...newHere) : null);
  return { el, stop: form.stop };
}
