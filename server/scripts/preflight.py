#!/usr/bin/env python3
"""Preflight: is this configuration ready to run AI Slop Livechat in production?

    python scripts/preflight.py                      # checks the current environment (e.g. inside `railway run`)
    python scripts/preflight.py --env-file prod.env  # checks a .env file (its values win over the environment)
    python scripts/preflight.py --offline            # skip the API calls (format checks only)

Prints a checklist (✓ ok, ! worth a look, ✗ must fix) with a plain-language fix for every problem, and exits 1 if
anything must be fixed. It never prints secret values, only whether they are set and which mode they are in.
Network checks (each is free or nearly free): Stripe prices (read-only), Resend domains (read-only), OpenAI model
list (free), YouTube Data API (1 quota unit). Nothing is created, sent or charged.

Railway: `railway run python server/scripts/preflight.py` runs it locally with the service's variables.
"""
from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from unittest import mock

import httpx

SERVER = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SERVER))

OK, WARN, FAIL, INFO = "✓", "!", "✗", "·"
EMAIL_RE = re.compile(r"^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$")
# What only the owner can supply, in plain words. Everything else has a default (the image sets APP_ENV, DATA_DIR
# and WEB_DIR; EMAIL_FROM and the support address follow APP_URL; APP_SECRET is made once and kept on the volume).
REQUIRED = {
    "APP_URL": "your site's address, e.g. https://aisloplivechat.com",
    "ADMIN_EMAILS": "your own email address (you sign in with it and get the owner emails)",
    "OPENAI_API_KEY": "the AI: platform.openai.com -> API keys",
    "RESEND_API_KEY": "the sign-in emails: resend.com -> API Keys",
    "LEGAL_NAME": "your own name or trading name, for the legal pages",
    "LEGAL_COUNTRY": "where you're based: AU or NZ",
}


@dataclass
class Check:
    status: str
    name: str
    detail: str = ""
    fix: str = ""


def parse_env_file(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[7:]
        k, v = line.split("=", 1)
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
            v = v[1:-1]
        out[k.strip()] = v
    return out


def sender_domain(email_from: str) -> str:
    m = re.search(r"<([^>]+)>", email_from)
    addr = (m.group(1) if m else email_from).strip()
    return addr.rsplit("@", 1)[1].lower() if "@" in addr else ""


class Preflight:
    def __init__(self, env: dict[str, str], http: httpx.Client | None = None, offline: bool = False):
        self.env = {k: v.strip() for k, v in env.items()}
        self.http = http or httpx.Client(timeout=15)
        self.offline = offline
        self.checks: list[Check] = []

    # helpers
    def g(self, key: str) -> str:
        return self.env.get(key, "")

    def add(self, status: str, name: str, detail: str = "", fix: str = "") -> None:
        self.checks.append(Check(status, name, self.scrub(detail), fix))

    def scrub(self, text: str) -> str:
        """Belt and braces: no secret value may reach the output, even inside an error message."""
        for k, v in self.env.items():
            if len(v) >= 6 and re.search(r"KEY|SECRET|TOKEN|PASSWORD", k):
                text = text.replace(v, "***")
        return text

    @property
    def prod(self) -> bool:
        # unset = production: the image sets APP_ENV=production, so Railway's variables usually don't have it
        return (self.g("APP_ENV") or "production").lower() == "production"

    def run(self) -> list[Check]:
        for fn in (self.required, self.app_config, self.app_url, self.app_secret, self.admins, self.email,
                   self.openai, self.stripe, self.youtube, self.discord, self.media, self.data_dir, self.soft_launch,
                   self.proxy, self.backups, self.alerts, self.margin, self.legal):
            try:
                fn()
            except Exception as e:  # one broken check must not hide the others
                self.add(FAIL, fn.__name__.replace("_", " "), f"check crashed: {type(e).__name__}: {e}")
        return self.checks

    # ---- checks ----
    def settings(self):
        """The app's own settings, read from this environment exactly as the server reads them (None: a bad value)."""
        from app import config
        with mock.patch.dict(os.environ, self.env | {"APP_ENV": self.g("APP_ENV") or "production"}, clear=True):
            try:
                return config._load()
            except ValueError:
                return None  # "App settings" explains the bad value

    def legal(self):
        from app import legal
        found = legal.blanks()
        if found:
            self.add(FAIL, "Legal pages", f"the text has something nobody fills in: {found[0]}",
                     "Ask Claude: server/legal/*.md must only have the {{tokens}} app/legal.py knows.")
            return
        s = self.settings()
        if s is None or s.missing_for_launch:
            return  # "Required variables" / "App settings" say what's missing
        seller = "Stripe's Link sells the packs" if s.stripe_managed_payments else "you sell the packs yourself"
        number = f", {legal._number(s.legal_country, s.legal_business_number)}" if s.legal_business_number else ""
        self.add(OK, "Legal pages", f"filled in for {s.legal_name}{number}, "
                 f"{'New Zealand' if s.legal_country == 'NZ' else s.legal_state + ', Australia'}; {seller}; "
                 f"support address {s.support_email}")
        if s.legal_country == "NZ" and s.stripe_managed_payments and self.g("STRIPE_SECRET_KEY"):
            self.add(WARN, "Stripe Managed Payments", "on, but Stripe doesn't offer it to New Zealand businesses",
                     "Remove STRIPE_MANAGED_PAYMENTS (New Zealand defaults to 0: you are the seller, and NZ GST is "
                     "yours once sales pass NZ$60,000 a year). COST.md, Who sells it.")

    def required(self):
        need = dict(REQUIRED)
        if self.g("LEGAL_COUNTRY").lower() in ("au", "australia"):
            need["LEGAL_STATE"] = "your state or territory, e.g. NSW"
        missing = [k for k in need if not self.g(k)]
        if missing:
            self.add(FAIL, "Still missing", "; ".join(f"{k} ({need[k]})" for k in missing),
                     "Add them in Railway -> the service -> Variables (names and where to get each: OWNER.md, "
                     "section 6).")
        else:
            self.add(OK, "Required variables", "all set")
        if self.g("APP_ENV") and not self.prod:
            self.add(WARN, "APP_ENV", f"is {self.g('APP_ENV')!r}", "Use APP_ENV=production on the live server "
                     "(secure cookies, no dev console links, no API docs).")

    def app_config(self):
        """Load the app's own settings with this environment: catches invalid values exactly as the server would."""
        from app import config
        with mock.patch.dict(os.environ, self.env | {"APP_ENV": self.g("APP_ENV") or "production"}, clear=True):
            try:
                config._load()
            except ValueError as e:
                self.add(FAIL, "App settings", str(e), "Fix that variable's value (see .env.example).")
                return
        self.add(OK, "App settings", "the server accepts every value")

    def app_url(self):
        url = self.g("APP_URL")
        if not url:
            return
        if not url.startswith("https://"):
            self.add(FAIL if self.prod else WARN, "APP_URL", f"{url} is not https",
                     "Use the public https address, e.g. https://aisloplivechat.com (sign-in links, Stripe and "
                     "Discord redirects and the CSRF check all use it).")
        elif url.endswith("/") or url.count("/") > 2:
            self.add(FAIL, "APP_URL", "must be just the origin", "e.g. https://aisloplivechat.com (no path, no "
                     "trailing slash).")
        else:
            self.add(OK, "APP_URL", url)

    def app_secret(self):
        sec = self.g("APP_SECRET")
        if not sec:
            self.add(INFO, "APP_SECRET", "not set: the server makes its own once and keeps it on the /data volume")
            return
        if len(sec) < 32 or len(set(sec)) < 12:
            self.add(FAIL, "APP_SECRET strength", f"too weak ({len(sec)} characters)",
                     "Generate one: python3 -c \"import secrets;print(secrets.token_hex(32))\" and set it once; "
                     "changing it later invalidates pending sign-in links and comment challenges.")
        else:
            self.add(OK, "APP_SECRET strength", f"{len(sec)} characters")

    def admins(self):
        raw = [e.strip() for e in self.g("ADMIN_EMAILS").replace(";", ",").split(",") if e.strip()]
        bad = [e for e in raw if not EMAIL_RE.match(e)]
        if raw and not bad:
            self.add(OK, "ADMIN_EMAILS", f"{len(raw)} owner address{'es' if len(raw) > 1 else ''}")
        elif bad:
            self.add(FAIL, "ADMIN_EMAILS", f"{len(bad)} invalid address(es)", "Comma-separated email addresses.")

    def email(self):
        from app import config
        site = config.site_domain(self.g("APP_URL")) if self.g("APP_URL") else ""
        key = self.g("RESEND_API_KEY")
        # unset, the sender follows the site's domain (config.py), so that's the domain Resend must have verified
        sender = self.g("EMAIL_FROM") or (f"AI Slop Livechat <login@{site}>" if site else "")
        dom = sender_domain(sender)
        if sender and not dom:
            self.add(FAIL, "EMAIL_FROM", "no email address in it",
                     f"e.g. EMAIL_FROM=AI Slop Livechat <login@{site or 'aisloplivechat.com'}>, or remove it: it "
                     "follows APP_URL by itself")
        app_host = re.sub(r"^https?://", "", self.g("APP_URL")).split("/")[0].split(":")[0].lower()
        if dom and app_host and dom != app_host and not dom.endswith("." + app_host):
            self.add(WARN, "EMAIL_FROM domain", f"{dom} differs from the site ({app_host})",
                     "Fine if that domain is verified in Resend; mail from the site's own domain is trusted more.")
        if not key:
            return
        if not key.startswith("re_"):
            self.add(FAIL, "Resend key", "doesn't look like a Resend API key (re_...)", "Create one at resend.com/api-keys.")
            return
        if self.offline:
            self.add(INFO, "Resend key", "set (not checked: --offline)")
            return
        r = self.http.get("https://api.resend.com/domains", headers={"Authorization": f"Bearer {key}"})
        body = _json(r)
        if r.status_code == 200:
            domains = {d.get("name", "").lower(): d.get("status", "") for d in body.get("data", [])}
            if dom and domains.get(dom) == "verified":
                self.add(OK, "Resend", f"key works, sending domain {dom} is verified")
            elif dom and dom in domains:
                self.add(FAIL, "Resend sending domain", f"{dom} is {domains[dom] or 'not verified'}",
                         "resend.com/domains -> the domain -> add the DNS records it shows (at Cloudflare: DNS only, "
                         "not proxied), then press Verify. Sign-in emails fail until it says Verified.")
            else:
                sub = sorted(d for d, st in domains.items() if st == "verified" and d.endswith("." + dom))
                self.add(FAIL, "Resend sending domain", f"{dom or 'EMAIL_FROM domain'} isn't in this Resend account",
                         f"Set EMAIL_FROM=AI Slop Livechat <login@{sub[0]}> (that one is verified)." if sub else
                         f"resend.com/domains -> Add domain -> {dom or 'your domain'}, add its DNS records, verify.")
        elif r.status_code in (401, 403) and body.get("name") == "restricted_api_key":
            self.add(WARN, "Resend", "key works (sending-only key: can't read the domain list)",
                     f"Check resend.com/domains shows {dom or 'your domain'} as Verified (or run preflight once with "
                     "a full-access key).")
        else:
            self.add(FAIL, "Resend key", f"rejected (HTTP {r.status_code})", "Create a new key at resend.com/api-keys "
                     "(Sending access is enough) and paste it into RESEND_API_KEY.")

    def openai(self):
        key = self.g("OPENAI_API_KEY")
        # provider hedge: OPENAI_BASE_URL sends every AI request (and the key) to another OpenAI-compatible API
        base = self.g("OPENAI_BASE_URL").rstrip("/")
        base = (base[:-3] if base.endswith("/v1") else base) or "https://api.openai.com"
        custom = base != "https://api.openai.com"
        if custom:
            host = re.sub(r"^https?://", "", base).split("/")[0]
            self.add(WARN, "AI provider", f"OPENAI_BASE_URL sends every AI request to {host}, not OpenAI",
                     "It must support structured outputs (response_format json_schema) and image input on chat "
                     "completions, /v1/audio/transcriptions with whisper-1 segment timestamps, and /v1/moderations. "
                     "OPENAI_API_KEY is sent there, so it must be that provider's key. Remove the variable to go back.")
        if not key:
            return
        if not key.startswith("sk-") and not custom:
            self.add(FAIL, "OpenAI key", "doesn't look like an OpenAI key (sk-...)", "platform.openai.com/api-keys")
            return
        if self.offline:
            self.add(INFO, "OpenAI key", "set (not checked: --offline)")
            return
        if str(SERVER.parent) not in sys.path:
            sys.path.insert(0, str(SERVER.parent))
        from slopchat import settings as st  # the engine's model chains (MODEL_FALLBACKS)
        r = self.http.get(f"{base}/v1/models", headers={"Authorization": f"Bearer {key}"})
        if r.status_code != 200:
            self.add(FAIL, "OpenAI key", f"rejected (HTTP {r.status_code})",
                     "Check the key at platform.openai.com/api-keys and that the project has billing set up.")
            return
        have = {m.get("id") for m in _json(r).get("data", [])}

        def chain(override: str, role: str) -> list[str]:  # what openai_api.model_chain will try, in order
            fb = st.MODEL_FALLBACKS[role]
            return [override] + [m for m in fb if m != override] if override else fb
        chains = {"chat writer": chain(self.g("CHAT_MODEL"), "chat"), "vision": chain(self.g("VISION_MODEL"), "vision")}
        for role, chain in chains.items():
            usable = [m for m in chain if m in have]
            if chain[0] in have:
                self.add(OK, f"OpenAI {role} model", chain[0] + (f" (+{len(usable) - 1} fallbacks)" if len(usable) > 1 else ""))
            elif usable:
                self.add(WARN, f"OpenAI {role} model", f"{chain[0]} unavailable: the app will fall back to {usable[0]}",
                         "Check the model's access / deprecation in your OpenAI project.")
            else:
                self.add(FAIL, f"OpenAI {role} model", "no model in the chain is available: " + ", ".join(chain),
                         "Your OpenAI project has no access to these models; check Limits -> Model access.")
        if "whisper-1" in have:
            self.add(OK, "OpenAI transcription", "whisper-1")
        else:
            self.add(WARN, "OpenAI transcription", "whisper-1 unavailable: chat will work from visuals only",
                     "Enable whisper-1 for the project (it is the only model with segment timestamps).")
        mod = "omni-moderation-latest"
        if mod not in have and not any(str(m).startswith("omni-moderation") for m in have):
            self.add(WARN, "OpenAI moderation", f"{mod} not listed", "Moderation guards generated chat; check access.")
        eco = self.g("ECONOMY_CHAT_MODEL") or "gpt-5.4-nano"
        if eco not in have:
            self.add(WARN, "Economy chat model", f"{eco} isn't offered: economy mode would fall back to the normal "
                     "chat models (and save nothing)", "Set ECONOMY_CHAT_MODEL to a cheaper model this provider has.")

    def stripe(self):
        key = self.g("STRIPE_SECRET_KEY")
        if not key:
            self.add(INFO, "Stripe", "not configured: payments are off (fine for a soft launch)")
            return
        mode = "live" if key.startswith(("sk_live_", "rk_live_")) else "test" if key.startswith(("sk_test_", "rk_test_")) else ""
        if not mode:
            self.add(FAIL, "Stripe key", "doesn't look like a Stripe secret key", "dashboard.stripe.com/apikeys")
            return
        self.add(WARN if (self.prod and mode == "test") else OK, "Stripe key", f"{mode} mode",
                 "Test mode on the live site: real cards won't work. Switch to the live keys when you start charging."
                 if self.prod and mode == "test" else "")
        wh = self.g("STRIPE_WEBHOOK_SECRET")
        if not wh.startswith("whsec_"):
            self.add(FAIL, "STRIPE_WEBHOOK_SECRET", "missing or not a whsec_ secret",
                     f"Run scripts/stripe_setup.py --webhook-url {self.g('APP_URL') or 'https://YOUR-SITE'}"
                     "/api/webhooks/stripe and "
                     "paste the whsec_ it prints (test and live mode have different secrets).")
        if self.offline:
            self.add(INFO, "Stripe packs", "not checked (--offline)")
            return
        from app import plans  # the packs the server sells, each found in Stripe by its lookup key
        run_setup = "Run scripts/stripe_setup.py with this key (it makes or fixes the three pack prices)."
        for pack in plans.PACKS:
            name = f"Stripe {pack.name} (${pack.price_usd})"
            r = self.http.get("https://api.stripe.com/v1/prices", auth=(key, ""),
                              params={"lookup_keys[]": pack.lookup_key, "active": "true", "limit": "1"})
            if r.status_code != 200:
                self.add(FAIL, name, f"Stripe answered HTTP {r.status_code}", "Check STRIPE_SECRET_KEY.")
                continue
            found = (_json(r).get("data") or [None])[0]
            if not found:
                self.add(FAIL, name, f"no active price with lookup key {pack.lookup_key} in {mode} mode", run_setup)
            elif found.get("unit_amount") != pack.price_usd * 100 or found.get("currency") != "usd" \
                    or found.get("recurring"):
                self.add(FAIL, name, f"Stripe's price is {found.get('unit_amount')} {found.get('currency')}, not "
                         f"{pack.price_usd * 100} usd once: checkout refuses it", run_setup)
            elif bool(found.get("livemode")) != (mode == "live"):
                self.add(FAIL, name, "price and key are in different modes", run_setup)
            else:
                self.add(OK, name, f"active ({mode})")

    def youtube(self):
        key = self.g("YOUTUBE_API_KEY")
        if not key:
            self.add(INFO, "YouTube import", "not configured (optional)")
            return
        if self.offline:
            self.add(INFO, "YouTube key", "set (not checked: --offline)")
            return
        r = self.http.get("https://www.googleapis.com/youtube/v3/videos",
                          params={"part": "id", "id": "jNQXAC9IVRw", "key": key})  # 1 quota unit
        reason = ""
        try:
            reason = _json(r)["error"]["errors"][0]["reason"]
        except (KeyError, IndexError, TypeError):
            pass
        if r.status_code == 200:
            self.add(OK, "YouTube key", "works (1 quota unit used)")
        elif reason == "quotaExceeded":
            self.add(WARN, "YouTube key", "valid, but today's quota is used up", "It resets at midnight Pacific time.")
        elif reason in ("accessNotConfigured", "SERVICE_DISABLED") or r.status_code == 403:
            self.add(FAIL, "YouTube key", "the YouTube Data API v3 isn't enabled for this key's project (or the key "
                     "is restricted to other APIs)", "console.cloud.google.com -> APIs & Services -> Library -> "
                     "YouTube Data API v3 -> Enable; key restrictions -> allow YouTube Data API v3.")
        else:
            self.add(FAIL, "YouTube key", f"rejected (HTTP {r.status_code})", "Create a new API key in Google Cloud "
                     "-> Credentials.")

    def discord(self):
        app_id, pub, secret = self.g("DISCORD_APP_ID"), self.g("DISCORD_PUBLIC_KEY"), self.g("DISCORD_CLIENT_SECRET")
        if not (app_id or pub or secret):
            self.add(INFO, "Discord", "not configured (optional)")
            return
        ok = True
        if not re.fullmatch(r"\d{17,20}", app_id):
            ok = False
            self.add(FAIL, "DISCORD_APP_ID", "should be the 17-20 digit Application ID",
                     "Developer Portal -> your app -> General Information -> Application ID.")
        if not re.fullmatch(r"[0-9a-fA-F]{64}", pub):
            ok = False
            self.add(FAIL, "DISCORD_PUBLIC_KEY", "should be 64 hex characters",
                     "Developer Portal -> General Information -> Public Key (not the bot token).")
        if secret and not re.fullmatch(r"[A-Za-z0-9_\-]{20,64}", secret):
            ok = False
            self.add(FAIL, "DISCORD_CLIENT_SECRET", "doesn't look like an OAuth2 client secret",
                     "Developer Portal -> OAuth2 -> Reset Secret.")
        if ok:
            self.add(OK, "Discord", "app id + public key look right" + (" + one-click install" if secret else ""))

    def media(self):
        missing = [b for b in ("ffmpeg", "ffprobe") if not shutil.which(b)]
        if missing:
            self.add(FAIL, "ffmpeg / ffprobe", "not found: " + ", ".join(missing),
                     "The Docker image installs them; on a VPS: apt install ffmpeg.")
        else:
            self.add(OK, "ffmpeg / ffprobe", "installed")

    def data_dir(self):
        d = Path(self.g("DATA_DIR") or SERVER / "data")
        if d == Path("/data") and not d.exists():  # the Railway volume, checked from the owner's own computer
            self.add(INFO, "DATA_DIR", "/data is the Railway volume: it's only there on Railway (not checked here)")
            return
        try:
            d.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=d, prefix=".preflight-") as f:
                f.write(b"ok")
            free = shutil.disk_usage(d).free
        except OSError as e:
            self.add(FAIL, "DATA_DIR", f"{d} isn't writable ({e.strerror})",
                     "Railway: attach a volume mounted at /data and set DATA_DIR=/data.")
            return
        if free < 1024 ** 3:
            self.add(WARN, "DATA_DIR space", f"{free / 1024 ** 2:.0f} MB free on {d}",
                     "Grow the volume (Railway -> the service -> Volume) before it fills up.")
        else:
            self.add(OK, "DATA_DIR", f"{d} writable, {free / 1024 ** 3:.1f} GB free")

    def soft_launch(self):
        mode = (self.g("SIGNUPS") or "open").lower()
        invites = [e for e in self.g("INVITE_EMAILS").replace(";", ",").split(",") if e.strip()]
        if mode == "open":
            self.add(INFO, "Sign-ups", "open: anyone can create an account", "")
        elif mode == "invite":
            self.add(WARN if not invites else OK, "Sign-ups", f"invite only ({len(invites)} invited + owners)",
                     "INVITE_EMAILS is empty: only ADMIN_EMAILS and existing accounts can sign in." if not invites else "")
        else:
            self.add(OK, "Sign-ups", f"{mode}: only existing accounts and ADMIN_EMAILS (soft launch)")

    def proxy(self):
        from app import config
        on_railway = any(self.g(k) for k in config.ON_RAILWAY_VARS)
        with mock.patch.dict(os.environ, self.env, clear=True):
            try:
                mode = config._proxy_mode(self.prod, on_railway)
            except ValueError as e:
                self.add(FAIL, "Client IP", str(e))
                return
        if on_railway and mode != "railway":
            self.add(FAIL, "Client IP (rate limits)", f"TRUST_PROXY_HEADERS resolves to {mode!r} on Railway",
                     "Remove TRUST_PROXY_HEADERS (or set it to railway): otherwise every visitor shares the edge's "
                     "address and per-IP limits lock everyone out.")
        else:
            self.add(OK, "Client IP (rate limits)", {"railway": "Railway edge X-Real-IP", "xff": "X-Forwarded-For from "
                     "a local proxy (Caddy)", "off": "TCP peer (no proxy)"}[mode])

    def backups(self):
        keys = ("BACKUP_S3_ENDPOINT", "BACKUP_S3_BUCKET", "BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY")
        have = [k for k in keys if self.g(k)]
        enabled = self.g("BACKUPS").lower() not in ("0", "off", "false", "no") if self.g("BACKUPS") else self.prod
        if not enabled:
            self.add(WARN if self.prod else INFO, "Backups", "nightly backups are off", "Set BACKUPS=on.")
        if have and len(have) < len(keys):
            self.add(FAIL, "Off-site backups", "partly configured; missing " + ", ".join(k for k in keys if k not in have),
                     "Set all four BACKUP_S3_* values (Cloudflare R2: R2 -> Manage API tokens) or none.")
        elif have:
            ep = self.g("BACKUP_S3_ENDPOINT")
            self.add(OK if ep.startswith("https://") else FAIL, "Off-site backups",
                     f"to bucket {self.g('BACKUP_S3_BUCKET')}" if ep.startswith("https://") else "endpoint must be https",
                     "" if ep.startswith("https://") else "e.g. https://<account id>.r2.cloudflarestorage.com")
        elif enabled:
            self.add(WARN, "Off-site backups", "local only (same volume as the database)",
                     "Add a free Cloudflare R2 bucket (BACKUP_S3_*) so a lost volume isn't lost data.")

    def alerts(self):
        to = self.g("ALERT_EMAILS") or self.g("ADMIN_EMAILS")
        if self.g("ALERTS").lower() in ("0", "off", "false", "no"):
            self.add(WARN, "Owner alerts", "ALERTS=off", "You won't hear about spend caps, crashes or failed backups.")
        elif not to:
            self.add(FAIL, "Owner alerts", "no recipient", "Set ADMIN_EMAILS (or ALERT_EMAILS).")
        else:
            weekly = self.g("WEEKLY_SUMMARY").lower() in ("1", "on", "true", "yes")
            self.add(OK, "Owner alerts", f"to {len([e for e in to.split(',') if e.strip()])} address(es); weekly "
                                         f"summary {'on' if weekly else 'off'}")


    def margin(self):
        """The cost-drift alarm and economy mode (margin protection), read exactly as the server reads them."""
        s = self.settings()
        if s is None:
            return  # "App settings" already explains the bad value
        thr = s.cost_alert_usd_per_min
        if thr <= 0:
            self.add(WARN, "Cost alarm", "off (COST_ALERT_USD_PER_MIN=0)",
                     "Remove COST_ALERT_USD_PER_MIN (default 0.04) so you hear when the AI cost per video-minute "
                     "climbs and eats the margin (normal ~$0.02-0.03; Pro breaks even at $0.048).")
        else:
            self.add(OK, "Cost alarm", f"emails you above ${thr:.3f} per video-minute (last {s.cost_window_days} "
                                       f"days, once {s.cost_alert_min_minutes:g}+ minutes were used)")
        models = s.economy_chat_model + (f", vision {s.economy_vision_model}" if s.economy_vision_model else "")
        if s.economy == "auto" and thr <= 0:
            self.add(WARN, "Economy mode", "auto, but the cost alarm is off, so it never switches on",
                     "Set COST_ALERT_USD_PER_MIN (default 0.04), or use ECONOMY=off and the owner-panel switch.")
        elif s.economy == "on":
            self.add(WARN, "Economy mode", f"always on (ECONOMY=on): chat written by {models}",
                     "Fine if deliberate (cheaper, slightly plainer chat). ECONOMY=off or auto for the normal models.")
        elif s.economy == "auto":
            self.add(OK, "Economy mode", f"auto: on above ${thr:.3f}/min, off below ${thr * 0.8:.3f}/min ({models})")
        else:
            self.add(OK, "Economy mode", f"off (owner panel switch turns it on; uses {models})")
        if s.chat_model or s.vision_model:
            self.add(INFO, "Model overrides", ", ".join(f"{k} {v}" for k, v in (("chat", s.chat_model),
                                                                                ("vision", s.vision_model)) if v))


def _json(r: httpx.Response) -> dict:
    try:
        data = r.json()
        return data if isinstance(data, dict) else {}
    except ValueError:
        return {}


def report(checks: list[Check], out=sys.stdout) -> int:
    width = max((len(c.name) for c in checks), default=10)
    for c in checks:
        print(f" {c.status} {c.name.ljust(width)}  {c.detail}", file=out)
        if c.fix and c.status in (FAIL, WARN):
            print(f"   {' ' * width}  -> {c.fix}", file=out)
    fails = [c for c in checks if c.status == FAIL]
    warns = sum(c.status == WARN for c in checks)
    print(f"\n{len(fails)} to fix, {warns} to look at." + (" Ready to launch." if not fails else ""), file=out)
    if fails:
        todo = [("add " + ", ".join(re.findall(r"\b([A-Z][A-Z0-9_]{2,}) \(", c.detail))) if c.name == "Still missing"
                else f"fix {c.name}" for c in fails]
        print("Still to do: " + "; then ".join(todo) + ".", file=out)
    return 1 if fails else 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--env-file", type=Path, help="a .env file to check (its values override the environment)")
    ap.add_argument("--offline", action="store_true", help="skip the network checks")
    args = ap.parse_args(argv)
    env = dict(os.environ)
    if args.env_file:
        if not args.env_file.is_file():
            print(f"{args.env_file} not found", file=sys.stderr)
            return 2
        env.update(parse_env_file(args.env_file))
    print("AI Slop Livechat preflight" + (f" ({args.env_file})" if args.env_file else "") + "\n")
    return report(Preflight(env, offline=args.offline).run())


if __name__ == "__main__":
    raise SystemExit(main())
