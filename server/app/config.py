"""Environment-driven settings. Read once; `reload()` re-reads (tests, admin)."""
from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = SERVER_DIR.parent


def _bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _float(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    return float(raw) if raw else default


def _int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    return int(raw) if raw else default


def _str(name: str, default: str = "") -> str:
    # a blank value (e.g. "DATA_DIR=" pasted from .env.example) means "use the default", like _bool/_int/_float
    return os.environ.get(name, "").strip() or default


@dataclass(frozen=True)
class Settings:
    env: str
    app_url: str
    data_dir: Path
    web_dir: Path
    engine_root: Path
    cookie_secure: bool
    cookie_name: str
    session_days: int
    magic_ttl_min: int
    trust_proxy: bool
    resend_api_key: str
    email_from: str
    admin_emails: frozenset[str]
    stripe_secret_key: str
    stripe_webhook_secret: str
    # Packs are found in Stripe by lookup key (plans.PACKS), so they need no variable. These two only map a renewal
    # of a subscription sold before packs back to its plan (plan_for_price, read by billing); a new deploy leaves
    # them unset.
    stripe_price_creator: str
    stripe_price_pro: str
    stripe_managed_payments: bool
    daily_spend_cap_usd: float
    free_pause_fraction: float
    pause_free: bool
    pause_all: bool
    worker_concurrency: int
    worker_enabled: bool
    # --- riding out OpenAI outages (worker.outage_delay) and long-video transcription (worker.transcribe_all) ---
    outage_retry_first_s: int             # first wait before re-trying work an OpenAI outage failed (then x2 each time)
    outage_retry_max_s: int               # total waiting before it is failed + refunded after all; 0 = fail at once
    transcribe_parallel: int              # audio segments of one job transcribed at once (the shared whisper-1
                                          # limiter caps the whole process)
    upload_mb_per_min: float
    upload_mb_per_min_wav: float
    max_request_mb: float
    retention_days: int
    failed_purge_hours: int
    upload_expire_hours: int
    app_secret_env: str
    pow_bits: int
    pow_min_wait_s: int
    max_replay_mb: float
    free_grants_per_ip_week: int
    csp: str
    discord_app_id: str
    discord_public_key: str
    discord_client_secret: str
    youtube_api_key: str
    youtube_daily_units: int
    # --- hosting / proxy (see ratelimit.client_ip) ---
    trust_proxy_headers: str              # off | xff | railway
    trusted_proxies: tuple                # ip_network objects allowed to send forwarding headers (besides loopback)
    on_railway: bool
    email_from_set: bool
    # --- soft launch ---
    signups: str                          # open | invite | closed
    invite_emails: frozenset[str]
    # --- the owner's details, written into the legal pages (legal.py) ---
    app_url_set: bool                     # APP_URL given (a production start refuses without it)
    support_email: str                    # support@ the site's own domain (APP_URL)
    legal_name: str                       # LEGAL_NAME: the owner's own name or a registered trading / company name
    legal_country: str                    # LEGAL_COUNTRY: "AU" or "NZ" ("" = not set)
    legal_state: str                      # LEGAL_STATE, Australia only: the state or territory, in full
    legal_business_number: str            # LEGAL_BUSINESS_NUMBER: an ABN (AU) or NZBN (NZ), digits only; "" = none
    legal_address: str                    # LEGAL_ADDRESS: a postal address for the Terms; "" = just where the owner is based
    # --- owner alerts (alerts.py) ---
    alerts_enabled: bool
    alert_emails: frozenset[str]
    alert_failed_jobs_per_hour: int
    alert_5xx_per_10min: int
    weekly_summary: bool
    # --- backups (backup.py) ---
    backups_enabled: bool
    backup_dir: Path
    backup_hour_utc: int
    backup_keep_daily: int
    backup_keep_weekly: int
    backup_s3_endpoint: str
    backup_s3_bucket: str
    backup_s3_access_key_id: str
    backup_s3_secret_access_key: str
    backup_s3_region: str
    backup_s3_prefix: str
    # --- margin protection (ops.check_costs, guard.economy / guard.model_overrides) ---
    cost_alert_usd_per_min: float         # API cost per consumed video-minute that raises "cost_drift"; 0 = off
    cost_alert_min_minutes: float         # fewer consumed minutes than this in the window = not enough data
    cost_window_days: int                 # rolling window, from the start of that UTC day
    economy: str                          # off | on | auto
    economy_chat_model: str
    economy_vision_model: str             # "" = keep the normal vision model
    chat_model: str                       # "" = the engine's default (server-level override, e.g. another provider)
    vision_model: str                     # "" = the engine's default (also used for the per-video story call)
    openai_base_url: str                  # "" = https://api.openai.com (read by slopchat/openai_api.py itself)

    @property
    def backup_s3_enabled(self) -> bool:
        return bool(self.backup_s3_endpoint and self.backup_s3_bucket and self.backup_s3_access_key_id
                    and self.backup_s3_secret_access_key)

    @property
    def dev(self) -> bool:
        return self.env != "production"

    @property
    def missing_for_launch(self) -> list[tuple[str, str]]:
        """The settings a production server can't start without, as (variable, what to put in it). Empty = ready."""
        out = []
        if not self.app_url_set:
            out.append(("APP_URL", "your site's address, e.g. https://aisloplivechat.com"))
        if not self.legal_name:
            out.append(("LEGAL_NAME", "your own name or your trading name, for the Terms and Privacy pages"))
        if not self.legal_country:
            out.append(("LEGAL_COUNTRY", "where you're based: AU or NZ"))
        elif self.legal_country == "AU" and not self.legal_state:
            out.append(("LEGAL_STATE", "your state or territory, e.g. NSW, whose laws govern the Terms"))
        return out

    def check_launch(self) -> None:
        """A production server stops at start while a required setting is missing, naming each one (dev: no-op)."""
        missing = [] if self.dev else self.missing_for_launch
        if missing:
            raise RuntimeError("The live site can't start: " + "; ".join(f"{var} is missing ({what})"
                                                                         for var, what in missing)
                               + ". Add them in Railway -> the service -> Variables (OWNER.md, section 6) and deploy "
                               "again.")

    @property
    def db_path(self) -> Path:
        return self.data_dir / "app.db"

    @property
    def jobs_dir(self) -> Path:
        return self.data_dir / "jobs"

    @property
    def stripe_enabled(self) -> bool:
        return bool(self.stripe_secret_key)

    @property
    def app_secret(self) -> bytes:
        """HMAC key for challenges and IP hashing: APP_SECRET, else a random key persisted in DATA_DIR."""
        if self.app_secret_env:
            return self.app_secret_env.encode()
        path = self.data_dir / "secret.key"
        if not path.exists():
            import secrets as _secrets
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".tmp")
            tmp.write_text(_secrets.token_hex(32))
            tmp.chmod(0o600)
            tmp.replace(path)
        return path.read_text().strip().encode()

    def plan_for_price(self, price_id: str) -> str | None:
        return {self.stripe_price_creator: "creator", self.stripe_price_pro: "pro"}.get(price_id) if price_id else None


def _emails(name: str) -> frozenset[str]:
    return frozenset(e.strip().lower() for e in _str(name).replace(";", ",").split(",") if e.strip())


# ---------- the owner's details (legal.py writes them into the Terms, Privacy and Refunds pages) ----------

PRODUCT_DOMAIN = "aisloplivechat.com"
COUNTRIES = {"au": "AU", "australia": "AU", "nz": "NZ", "new zealand": "NZ", "aotearoa": "NZ",
             "aotearoa new zealand": "NZ"}
AU_STATES = {"NSW": "New South Wales", "VIC": "Victoria", "QLD": "Queensland", "WA": "Western Australia",
             "SA": "South Australia", "TAS": "Tasmania", "ACT": "the Australian Capital Territory",
             "NT": "the Northern Territory"}


def site_domain(app_url: str) -> str:
    """The site's own domain (www. dropped), or PRODUCT_DOMAIN while APP_URL is a local address."""
    from urllib.parse import urlsplit
    host = (urlsplit(app_url).hostname or "").lower().removeprefix("www.")
    if "." not in host or host.replace(".", "").isdigit():
        return PRODUCT_DOMAIN
    return host


def _country() -> str:
    raw = _str("LEGAL_COUNTRY")
    if raw and raw.lower() not in COUNTRIES:
        raise ValueError(f"LEGAL_COUNTRY must be AU or NZ (got {raw[:40]!r})")
    return COUNTRIES.get(raw.lower(), "")


def _state(country: str) -> str:
    raw = _str("LEGAL_STATE")
    if not raw:
        return ""
    if country == "NZ":
        raise ValueError("LEGAL_STATE is only for Australia (New Zealand has one set of laws): remove it")
    named = {v.lower().removeprefix("the "): v for v in AU_STATES.values()}
    key = raw.lower().removeprefix("the ")
    if raw.upper().replace(".", "") in AU_STATES:
        return AU_STATES[raw.upper().replace(".", "")]
    if key in named:
        return named[key]
    raise ValueError(f"LEGAL_STATE must be one of {', '.join(AU_STATES)} (got {raw[:40]!r})")


def _abn_ok(d: str) -> bool:
    """The ATO's ABN check: take 1 from the first digit, weigh the digits, and the total divides by 89."""
    if len(d) != 11:
        return False
    n = [int(c) for c in d]
    n[0] -= 1
    return sum(a * b for a, b in zip(n, (10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19))) % 89 == 0


def _nzbn_ok(d: str) -> bool:
    """An NZBN is a 13-digit GS1 number: the last digit is its GS1 check digit."""
    if len(d) != 13:
        return False
    total = sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(d[:12]))
    return (10 - total % 10) % 10 == int(d[12])


def _business_number(country: str) -> str:
    raw = _str("LEGAL_BUSINESS_NUMBER")
    if not raw:
        return ""
    digits = re.sub(r"[\s-]", "", raw)
    if not digits.isdigit():
        raise ValueError("LEGAL_BUSINESS_NUMBER must be digits only (an ABN or an NZBN)")
    if country == "NZ" and not _nzbn_ok(digits):
        raise ValueError("LEGAL_BUSINESS_NUMBER isn't a valid NZBN (13 digits): check it on nzbn.govt.nz")
    if country != "NZ" and not _abn_ok(digits):
        raise ValueError("LEGAL_BUSINESS_NUMBER isn't a valid ABN (11 digits): check it on abr.business.gov.au")
    return digits


def _choice(name: str, allowed: tuple[str, ...], default: str) -> str:
    raw = _str(name).lower() or default
    if raw not in allowed:
        raise ValueError(f"{name} must be one of {', '.join(allowed)} (got {raw!r})")
    return raw


# ---------- margin protection settings (validated: a typo must fail loudly, not silently disable the alarm) ----------

def _num(name: str, default: float, lo: float, hi: float) -> float:
    raw = _str(name)
    try:
        v = float(raw) if raw else default
    except ValueError:
        raise ValueError(f"{name} must be a number (got {raw!r})") from None
    if not (lo <= v <= hi):  # also rejects NaN
        raise ValueError(f"{name} must be between {lo:g} and {hi:g} (got {raw!r})")
    return v


def _economy_mode() -> str:
    raw = _str("ECONOMY").lower() or "off"
    aliases = {"off": "off", "0": "off", "false": "off", "no": "off", "on": "on", "1": "on", "true": "on",
               "yes": "on", "auto": "auto"}
    if raw not in aliases:
        raise ValueError(f"ECONOMY must be off, on or auto (got {raw!r})")
    return aliases[raw]


_MODEL_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}")


def _model(name: str, default: str = "") -> str:
    """A model id as the provider spells it (e.g. gpt-5.4-nano, meta-llama/llama-3.3-70b); "" = not set."""
    raw = _str(name, default)
    if raw and not _MODEL_ID.fullmatch(raw):
        raise ValueError(f"{name} doesn't look like a model id (got {raw[:40]!r})")
    return raw


def _base_url() -> str:
    """OPENAI_BASE_URL: https (or http to this machine, e.g. a local gateway). The engine reads the variable itself;
    this only validates it at startup so a typo stops the deploy instead of failing every job."""
    raw = _str("OPENAI_BASE_URL").rstrip("/")
    if not raw:
        return ""
    local = re.match(r"http://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(/|$)", raw)
    if not (raw.startswith("https://") or local) or any(ch.isspace() for ch in raw):
        raise ValueError("OPENAI_BASE_URL must be an https:// address (or http://localhost for a local gateway)")
    return raw


APP_ENVS = ("dev", "test", "staging", "production")

ON_RAILWAY_VARS = ("RAILWAY_ENVIRONMENT", "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_PROJECT_ID", "RAILWAY_SERVICE_ID")


def _proxy_mode(prod: bool, on_railway: bool) -> str:
    """How the real client IP is found (ratelimit.client_ip). Unset: Railway (detected from the variables Railway
    injects into every deployment) uses its edge's X-Real-IP; elsewhere the old TRUST_PROXY switch decides between
    X-Forwarded-For from a trusted proxy (Caddy on loopback) and the raw TCP peer."""
    raw = _str("TRUST_PROXY_HEADERS").lower()
    aliases = {"off": "off", "none": "off", "0": "off", "false": "off", "no": "off",
               "xff": "xff", "x-forwarded-for": "xff", "on": "xff", "1": "xff", "true": "xff", "yes": "xff",
               "railway": "railway", "x-real-ip": "railway"}
    if raw:
        if raw not in aliases:
            raise ValueError(f"TRUST_PROXY_HEADERS must be off, xff or railway (got {raw!r})")
        return aliases[raw]
    if on_railway and prod:
        return "railway"
    return "xff" if _bool("TRUST_PROXY", prod) else "off"


def _networks(name: str) -> tuple:
    import ipaddress
    out = []
    for part in _str(name).replace(";", ",").split(","):
        part = part.strip()
        if part:
            try:
                out.append(ipaddress.ip_network(part, strict=False))
            except ValueError:
                raise ValueError(f"{name}: {part!r} is not an IP address or CIDR range") from None
    return tuple(out)


def _load() -> Settings:
    # Anything but "production" runs as a dev server (sign-in links in the log, API docs, cookies without Secure), so a
    # typo like APP_ENV=prod must stop the deploy instead of quietly going live in dev mode.
    env = _choice("APP_ENV", APP_ENVS, "dev")
    prod = env == "production"
    on_railway = any(_str(k) for k in ON_RAILWAY_VARS)
    data_dir = Path(_str("DATA_DIR", str(SERVER_DIR / "data")))
    admin_emails = _emails("ADMIN_EMAILS")
    app_url = _str("APP_URL", "http://localhost:8000").rstrip("/")
    domain = site_domain(app_url)  # the one place the domain comes from: emails, support address, links
    country = _country()
    return Settings(
        env=env,
        app_url=app_url,
        data_dir=data_dir,
        web_dir=Path(_str("WEB_DIR", str(PROJECT_DIR / "site" / "dist"))),  # the block site (build it: npm --prefix site run build); v1 is WEB_DIR=web
        engine_root=Path(_str("ENGINE_ROOT", str(PROJECT_DIR))),
        cookie_secure=_bool("COOKIE_SECURE", prod),
        cookie_name=_str("COOKIE_NAME", "slop_session"),
        session_days=_int("SESSION_DAYS", 30),
        magic_ttl_min=_int("MAGIC_LINK_TTL_MIN", 15),
        trust_proxy=_proxy_mode(prod, on_railway) != "off",  # legacy flag; see trust_proxy_headers
        resend_api_key=_str("RESEND_API_KEY"),
        # the sender follows the domain: login@ the site's own domain (the one verified in Resend)
        email_from=_str("EMAIL_FROM", f"AI Slop Livechat <login@{domain}>"),
        admin_emails=admin_emails,
        stripe_secret_key=_str("STRIPE_SECRET_KEY"),
        stripe_webhook_secret=_str("STRIPE_WEBHOOK_SECRET"),
        stripe_price_creator=_str("STRIPE_PRICE_CREATOR"),
        stripe_price_pro=_str("STRIPE_PRICE_PRO"),
        # Stripe as the seller (merchant of record) where Stripe offers it: Australia yes, New Zealand no
        # (docs.stripe.com/payments/managed-payments/eligibility), so a New Zealand owner sells the packs himself
        stripe_managed_payments=_bool("STRIPE_MANAGED_PAYMENTS", country != "NZ"),
        daily_spend_cap_usd=_float("DAILY_SPEND_CAP_USD", 25.0),
        free_pause_fraction=_float("FREE_PAUSE_FRACTION", 0.6),
        pause_free=_bool("PAUSE_FREE"),
        pause_all=_bool("PAUSE_ALL"),
        worker_concurrency=_int("WORKER_CONCURRENCY", 4),
        worker_enabled=_bool("WORKER_ENABLED", True),
        outage_retry_first_s=int(_num("OUTAGE_RETRY_FIRST_S", 60, 1, 3600)),       # 1, 2, 4, 8, 15 min =
        outage_retry_max_s=int(_num("OUTAGE_RETRY_MAX_S", 1800, 0, 86400)),        # 30 min of waiting in all
        transcribe_parallel=int(_num("TRANSCRIBE_PARALLEL", 6, 1, 32)),
        upload_mb_per_min=_float("UPLOAD_MB_PER_MIN", 1.5),
        upload_mb_per_min_wav=_float("UPLOAD_MB_PER_MIN_WAV", 2.5),
        max_request_mb=_float("MAX_REQUEST_MB", 10.0),
        retention_days=_int("RETENTION_DAYS", 30),
        failed_purge_hours=_int("FAILED_PURGE_HOURS", 24),
        upload_expire_hours=_int("UPLOAD_EXPIRE_HOURS", 6),
        app_secret_env=_str("APP_SECRET"),
        pow_bits=_int("COMMENT_POW_BITS", 14),
        pow_min_wait_s=_int("COMMENT_MIN_WAIT_S", 3),
        max_replay_mb=_float("MAX_REPLAY_MB", 20.0),
        free_grants_per_ip_week=_int("FREE_GRANTS_PER_IP_WEEK", 5),
        csp=_str("CONTENT_SECURITY_POLICY"),  # empty = headers.DEFAULT_CSP (+ inline hashes); "off" = none
        # Discord HTTP interactions (no bot process). The bot token is only needed by scripts/discord_setup.py.
        discord_app_id=_str("DISCORD_APP_ID"),
        discord_public_key=_str("DISCORD_PUBLIC_KEY"),
        # OAuth2 client secret: only for the one-click "Add to Discord" install (discord_oauth.py). Never logged.
        discord_client_secret=_str("DISCORD_CLIENT_SECRET"),
        # YouTube Data API v3 key for comment imports; the key's daily quota is 10,000 units (1 unit per page)
        youtube_api_key=_str("YOUTUBE_API_KEY"),
        youtube_daily_units=_int("YOUTUBE_DAILY_UNITS", 9000),
        trust_proxy_headers=_proxy_mode(prod, on_railway),
        trusted_proxies=_networks("TRUSTED_PROXIES"),
        on_railway=on_railway,
        email_from_set=bool(_str("EMAIL_FROM") or _str("APP_URL")),  # without either, login@aisloplivechat.com
        # soft launch: open = anyone; invite = INVITE_EMAILS + ADMIN_EMAILS + existing accounts; closed = existing + admins
        signups=_choice("SIGNUPS", ("open", "invite", "closed"), "open"),
        invite_emails=_emails("INVITE_EMAILS"),
        app_url_set=bool(_str("APP_URL")),
        support_email=f"support@{domain}",  # the site's Help says the same (site/src/components/faces/offer.js)
        legal_name=_str("LEGAL_NAME")[:120],
        legal_country=country,
        legal_state=_state(country),
        legal_business_number=_business_number(country),
        legal_address=_str("LEGAL_ADDRESS")[:200],
        alerts_enabled=_bool("ALERTS", True),
        alert_emails=_emails("ALERT_EMAILS") or admin_emails,
        alert_failed_jobs_per_hour=_int("ALERT_FAILED_JOBS_PER_HOUR", 5),
        alert_5xx_per_10min=_int("ALERT_5XX_PER_10MIN", 10),
        weekly_summary=_bool("WEEKLY_SUMMARY", False),
        backups_enabled=_bool("BACKUPS", prod),
        backup_dir=Path(_str("BACKUP_DIR", str(data_dir / "backups"))),
        backup_hour_utc=_int("BACKUP_HOUR_UTC", 3) % 24,
        backup_keep_daily=max(1, _int("BACKUP_KEEP_DAILY", 7)),
        backup_keep_weekly=max(0, _int("BACKUP_KEEP_WEEKLY", 4)),
        backup_s3_endpoint=_str("BACKUP_S3_ENDPOINT").rstrip("/"),
        backup_s3_bucket=_str("BACKUP_S3_BUCKET"),
        backup_s3_access_key_id=_str("BACKUP_S3_ACCESS_KEY_ID"),
        backup_s3_secret_access_key=_str("BACKUP_S3_SECRET_ACCESS_KEY"),
        backup_s3_region=_str("BACKUP_S3_REGION", "auto") or "auto",
        backup_s3_prefix=_str("BACKUP_S3_PREFIX", "slopchat").strip("/"),
        # margin protection: normal cost is ~$0.015-0.021 per consumed video-minute (alarm ~2x that); Pro breaks
        # even at $0.048
        cost_alert_usd_per_min=_num("COST_ALERT_USD_PER_MIN", 0.04, 0.0, 10.0),
        cost_alert_min_minutes=_num("COST_ALERT_MIN_MINUTES", 30.0, 0.0, 1e6),
        cost_window_days=int(_num("COST_ALERT_WINDOW_DAYS", 3, 1, 30)),
        economy=_economy_mode(),
        economy_chat_model=_model("ECONOMY_CHAT_MODEL", "gpt-5-nano"),  # the normal writer is gpt-5.4-nano
        economy_vision_model=_model("ECONOMY_VISION_MODEL"),
        chat_model=_model("CHAT_MODEL"),
        vision_model=_model("VISION_MODEL"),
        openai_base_url=_base_url(),
    )


_settings: Settings | None = None


def get() -> Settings:
    global _settings
    if _settings is None:
        _settings = _load()
    return _settings


def reload() -> Settings:
    global _settings
    _settings = _load()
    return _settings
