#!/usr/bin/env python3
"""Smoke test a deployed AI Slop Livechat from the outside (run it after every deploy; takes ~10 s).

    python scripts/smoke_live.py https://aisloplivechat.com
    python scripts/smoke_live.py https://aisloplivechat.com --email you@example.com   # also request a sign-in link
    SMOKE_SESSION=... python scripts/smoke_live.py https://aisloplivechat.com --with-ai

Checks: liveness + detailed health, security headers (CSP, nosniff, frame and referrer policy, HSTS) on pages and
the API, the main static pages, 404s, http -> https, the sign-in cookie's flags, and (with --email) that a magic
link can be sent to that address (it must be an owner/existing account if sign-ups are closed).

--with-ai runs one tiny synthetic job end to end (8 seconds of video, 2 frames, no audio: well under $0.01 of
OpenAI usage and 8 seconds of the account's minutes) and deletes it afterwards. It needs a signed-in session:
sign in on the site, copy the `slop_session` cookie value (browser dev tools -> Application -> Cookies) into the
SMOKE_SESSION environment variable. The value is never printed.

Exit code 1 if any check fails.
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
import time

import httpx

OK, WARN, FAIL = "✓", "!", "✗"
PAGES = ["/", "/pricing.html", "/login.html", "/start/", "/help/", "/legal/privacy.html", "/legal/terms.html",
         "/robots.txt"]


class Smoke:
    def __init__(self, base: str, client: httpx.Client, out=sys.stdout):
        self.base = base.rstrip("/")
        self.c = client
        self.out = out
        self.results: list[tuple[str, str, str]] = []

    def add(self, status: str, name: str, detail: str = "") -> None:
        self.results.append((status, name, detail))
        print(f" {status} {name}" + (f"  {detail}" if detail else ""), file=self.out)

    @property
    def https(self) -> bool:
        return self.base.startswith("https://")

    def get(self, path: str, **kw) -> httpx.Response:
        return self.c.get(self.base + path, **kw)

    # ---- checks ----
    def health(self) -> None:
        r = self.get("/api/health/live")
        self.add(OK if r.status_code == 200 and r.json().get("ok") else FAIL, "liveness /api/health/live",
                 f"HTTP {r.status_code}")
        r = self.get("/api/health")
        try:
            h = r.json()
        except ValueError:
            h = {}
        bad = [k for k in ("db", "engine", "ffprobe") if h.get(k) is False]
        if not h.get("worker", {}).get("healthy", h.get("worker", {}).get("running", True)):
            bad.append("worker")
        self.add(OK if r.status_code == 200 and h.get("ok") else FAIL, "health /api/health",
                 f"HTTP {r.status_code}" + (f", failing: {', '.join(bad)}" if bad else ""))
        if h.get("warnings"):
            self.add(WARN, "health warnings", ", ".join(h["warnings"]) + "  (run scripts/preflight.py for fixes)")
        if h.get("email") is False:
            self.add(FAIL, "email configured", "the server has no RESEND_API_KEY: nobody can sign in")
        paused = h.get("paused", {})
        if paused.get("all") or paused.get("free"):
            self.add(WARN, "generation paused", json.dumps(paused))

    def headers(self) -> None:
        r = self.get("/")
        h = r.headers
        csp = h.get("content-security-policy", "")
        self.add(OK if "default-src 'self'" in csp and "object-src 'none'" in csp else FAIL, "page CSP",
                 "present" if csp else "missing")
        for name, want in (("x-content-type-options", "nosniff"), ("x-frame-options", "SAMEORIGIN"),
                           ("referrer-policy", "strict-origin-when-cross-origin")):
            self.add(OK if h.get(name, "").lower() == want.lower() else FAIL, f"header {name}", h.get(name, "missing"))
        if self.https:
            hsts = h.get("strict-transport-security", "")
            self.add(OK if "max-age=" in hsts else FAIL, "header strict-transport-security", hsts or "missing")
        if "uvicorn" in h.get("server", "").lower():
            self.add(WARN, "server header", "reveals uvicorn (start it with --no-server-header)")
        api = self.get("/api/auth/session")
        self.add(OK if api.headers.get("cache-control") == "no-store" and "default-src 'none'" in
                 api.headers.get("content-security-policy", "") else FAIL, "API headers (no-store + locked CSP)")
        if self.https:
            plain = "http://" + self.base.split("://", 1)[1]
            try:
                r = self.c.get(plain + "/", follow_redirects=False)
                loc = r.headers.get("location", "")
                self.add(OK if r.status_code in (301, 302, 307, 308) and loc.startswith("https://") else WARN,
                         "http -> https redirect", f"HTTP {r.status_code}")
            except httpx.HTTPError as e:
                self.add(WARN, "http -> https redirect", type(e).__name__)

    def pages(self) -> None:
        broken = []
        for p in PAGES:
            r = self.get(p)
            if r.status_code != 200:
                broken.append(f"{p} ({r.status_code})")
        self.add(FAIL if broken else OK, f"{len(PAGES)} static pages", ", ".join(broken) or "all 200")
        r = self.get("/this-page-does-not-exist-smoke")
        self.add(OK if r.status_code == 404 else FAIL, "unknown page is a 404", f"HTTP {r.status_code}")

    def magic_link(self, email: str) -> None:
        r = self.c.post(self.base + "/api/auth/magic-link", json={"email": email},
                        headers={"Origin": self.base})
        if r.status_code == 200:
            self.add(OK, "sign-in email requested", f"check the inbox of {email}")
            cookie = r.headers.get("set-cookie", "").lower()
            if self.https:
                flags = all(f in cookie for f in ("secure", "httponly", "samesite=lax"))
                self.add(OK if flags else FAIL, "sign-in cookie flags", "Secure; HttpOnly; SameSite=Lax"
                         if flags else cookie[:120])
        else:
            detail = ""
            try:
                detail = r.json().get("detail", "")
            except ValueError:
                pass
            self.add(FAIL, "sign-in email requested", f"HTTP {r.status_code} {detail}")

    def ai_job(self, session: str, timeout_s: float = 240) -> None:
        jar = {"Cookie": f"slop_session={session}"}
        hdr = {"Origin": self.base, **jar}
        me = self.c.get(self.base + "/api/me", headers=jar)
        if me.status_code != 200:
            self.add(FAIL, "synthetic job", f"session not accepted (HTTP {me.status_code}); copy a fresh slop_session")
            return
        r = self.c.post(self.base + "/api/jobs", headers=hdr, json={
            "duration_s": 8, "interval": 4, "has_audio": False, "context": "smoke test: plain coloured screens",
            "title": "smoke test", "width": 512, "height": 288})
        if r.status_code != 201:
            self.add(FAIL, "synthetic job", f"create: HTTP {r.status_code} {r.text[:150]}")
            return
        job = r.json()
        jid = job["id"]
        try:
            ts = job["upload"]["frames"]["timestamps"]
            files = [("files", (f"f{i}.jpg", _jpeg(i), "image/jpeg")) for i in range(len(ts))]
            r = self.c.post(self.base + job["upload"]["frames"]["post_url"].replace("{id}", jid),
                            headers=hdr, files=files, data={"timestamps": json.dumps(ts)})
            if r.status_code != 200:
                self.add(FAIL, "synthetic job", f"frames: HTTP {r.status_code} {r.text[:150]}")
                return
            r = self.c.post(self.base + f"/api/jobs/{jid}/start", headers=hdr)
            if r.status_code != 200:
                self.add(FAIL, "synthetic job", f"start: HTTP {r.status_code} {r.text[:150]}")
                return
            deadline = time.monotonic() + timeout_s
            state = {}
            while time.monotonic() < deadline:
                state = self.c.get(self.base + f"/api/jobs/{jid}", headers=jar).json()
                if state.get("state") in ("done", "failed"):
                    break
                time.sleep(2)
            if state.get("state") != "done":
                self.add(FAIL, "synthetic job", f"ended as {state.get('state')}: {state.get('error') or state.get('stage')}")
                return
            chat = self.c.get(self.base + f"/api/jobs/{jid}/chat.json", headers=jar).json()
            n = len(chat.get("messages", []))
            self.add(OK if n else FAIL, "synthetic job (AI end to end)",
                     f"{n} messages, OpenAI cost ${state.get('api_usd', 0):.4f}")
        finally:
            self.c.delete(self.base + f"/api/jobs/{jid}", headers=hdr)

    def run(self, email: str | None = None, session: str | None = None) -> int:
        print(f"Smoke test {self.base}\n", file=self.out)
        for step in (self.health, self.headers, self.pages):
            try:
                step()
            except httpx.HTTPError as e:
                self.add(FAIL, step.__name__, f"{type(e).__name__}: {e}")
        if email:
            self.magic_link(email)
        if session:
            self.ai_job(session)
        fails = sum(1 for s, _, _ in self.results if s == FAIL)
        print(f"\n{fails} failed." if fails else "\nAll good.", file=self.out)
        return 1 if fails else 0


def _jpeg(seed: int) -> bytes:
    from PIL import Image  # Pillow is in the server's requirements
    im = Image.new("RGB", (512, 288), ((seed * 70) % 256, 120, 200 - seed * 40))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=70)
    return buf.getvalue()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("base_url", help="e.g. https://aisloplivechat.com")
    ap.add_argument("--email", help="request a sign-in link for this address (use an owner address)")
    ap.add_argument("--with-ai", action="store_true", help="run a tiny synthetic job (needs SMOKE_SESSION)")
    ap.add_argument("--session-env", default="SMOKE_SESSION", help="env var holding a slop_session cookie value")
    args = ap.parse_args(argv)
    session = None
    if args.with_ai:
        session = os.environ.get(args.session_env, "").strip()
        if not session:
            print(f"--with-ai needs a signed-in session in ${args.session_env} (see --help).", file=sys.stderr)
            return 2
    with httpx.Client(timeout=30, follow_redirects=True, headers={"User-Agent": "slopchat-smoke/1"}) as c:
        return Smoke(args.base_url, c).run(email=args.email, session=session)


if __name__ == "__main__":
    raise SystemExit(main())
