"""Transactional email via the Resend HTTP API. Without RESEND_API_KEY (dev) the message is logged instead."""
from __future__ import annotations

import html
import logging

import httpx

from . import config

log = logging.getLogger("slopchat.email")

RESEND_URL = "https://api.resend.com/emails"


class EmailNotConfigured(Exception):
    pass


def config_problem() -> str | None:
    """Why production email can't work as configured (None = fine). Shown in /api/health warnings and preflight."""
    s = config.get()
    if s.dev:
        return None
    if not s.resend_api_key:
        return "RESEND_API_KEY is not set: sign-in emails and owner alerts can't be sent"
    if not s.email_from_set:
        return ("EMAIL_FROM is not set (nor APP_URL, which it follows): set APP_URL, and the sign-in emails come from "
                "login@ that domain")
    return None


def send(to: list[str] | str, subject: str, text: str, html_body: str | None = None, *, kind: str = "email") -> str:
    """Send one email. Returns "email" (sent via Resend) or "console" (dev without a key: logged).
    Raises EmailNotConfigured (production without key / sender) or RuntimeError (Resend refused)."""
    s = config.get()
    to = [to] if isinstance(to, str) else list(to)
    if not s.resend_api_key:
        if s.dev:
            log.warning("DEV %s to %s: %s\n%s", kind, ", ".join(to), subject, text)
            return "console"
        raise EmailNotConfigured("RESEND_API_KEY is not set")
    if not s.dev and not s.email_from_set:
        # the built-in placeholder sender would be rejected by Resend anyway; say why instead
        raise EmailNotConfigured("EMAIL_FROM is not set")
    body = {"from": s.email_from, "to": to, "subject": subject, "text": text}
    if html_body:
        body["html"] = html_body
    r = httpx.post(RESEND_URL, json=body, timeout=15, headers={"Authorization": f"Bearer {s.resend_api_key}"})
    if r.status_code >= 300:
        log.error("Resend error %s for %s: %s", r.status_code, kind, r.text[:300])
        raise RuntimeError("email send failed")
    return "email"


def send_magic_link(to: str, link: str) -> None:
    s = config.get()
    if not s.resend_api_key and s.dev:
        log.warning("DEV magic link for %s: %s", to, link)
        return
    safe = html.escape(link, quote=True)
    send(to, "Your AI Slop Livechat sign-in link",
         f"Sign in to AI Slop Livechat:\n\n{link}\n\nThis link works once and expires in "
         f"{s.magic_ttl_min} minutes. If you didn't ask for it, ignore this email.",
         (f"<p>Sign in to <b>AI Slop Livechat</b>:</p><p><a href=\"{safe}\">Sign in</a></p>"
          f"<p style=\"color:#666;font-size:13px\">This link works once and expires in {s.magic_ttl_min} "
          f"minutes. If you didn't ask for it, ignore this email.</p>"), kind="magic link")
