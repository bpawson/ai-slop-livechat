"""FastAPI app: API under /api, the static site (WEB_DIR: the block site, site/dist) at /."""
from __future__ import annotations

import logging
import re
import shutil
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import (account, admin, auth, billing, community, config, db, discord, engine, guard, headers, integrations,
               jobs, looks, styles)
from . import editor  # chat editor routes
from . import referrals, watch  # referral codes; watch-with-chat pages (/w/{slug})
from . import discord_oauth, setup  # easy setup (/start): progress, channel lookup, one-click Discord install
from . import alerts, email, ops, waitlist  # owner alerts, watchdogs + backups, soft-launch waitlist
from . import pages  # moved pages, share tags on the drop / watch shells
from . import legal  # the legal pages, filled in with the owner's details
from .worker import WORKER

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("slopchat")

_TOKEN_QS = re.compile(r"(token=|(?<![A-Za-z_])(?:code|state)=|/api/integrations/webhook/)[^&\s/?\"]+")


class _RedactTokens(logging.Filter):
    """Keep magic-link tokens, webhook secrets and Discord OAuth codes/states out of uvicorn's access log."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(_TOKEN_QS.sub(r"\1REDACTED", a) if isinstance(a, str) else a for a in record.args)
        return True


logging.getLogger("uvicorn.access").addFilter(_RedactTokens())


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = config.get()
    s.check_launch()  # production without APP_URL or the owner's details for the legal pages: refuses to start
    db.init()
    community.backfill_handle_keys()
    s.jobs_dir.mkdir(parents=True, exist_ok=True)
    if not s.dev and not s.app_secret_env:
        log.warning("APP_SECRET not set: using DATA_DIR/secret.key (keep it out of backups you share)")
    try:
        engine.mod()
    except Exception as e:
        log.error("engine import failed: %s", e)
    if email.config_problem():
        log.error("EMAIL NOT READY: %s. Magic-link sign-in returns 503 and owner alerts can't be emailed.",
                  email.config_problem())
    if s.worker_enabled:
        await WORKER.start()
    await ops.MONITOR.start(WORKER)  # watchdog alerts, weekly summary, nightly backups
    yield
    await ops.MONITOR.stop()
    if s.worker_enabled:
        await WORKER.stop()
    alerts.drain(3)


def _origin(url: str) -> str:
    p = urlsplit(url)
    return f"{p.scheme}://{p.netloc}"


def cross_site_reason(request: Request) -> str | None:
    """CSRF defence in depth for state-changing /api requests (cookies are also SameSite=Lax).

    Blocks: Sec-Fetch-Site: cross-site (sent by every current browser, can't be forged by a page); an Origin
    that isn't ours; and Origin: null unless the browser vouches it is same-origin (a sandboxed iframe or
    data: page posting a form sends null - e.g. login CSRF with the attacker's own magic link).
    Requests without either header (curl, old browsers) pass: they carry no ambient credentials risk."""
    st = config.get()
    origin = request.headers.get("origin")
    sfs = request.headers.get("sec-fetch-site", "")
    dev_local = st.dev and origin and (urlsplit(origin).hostname or "") in ("localhost", "127.0.0.1", "[::1]", "::1")
    if dev_local:
        return None
    if sfs == "cross-site":
        return "cross-site request"
    if origin is None:
        return None
    if origin == "null":
        return None if sfs == "same-origin" else "opaque origin"
    return None if origin == _origin(st.app_url) else "foreign origin"


SERVER_TO_SERVER = ("/api/webhooks/", "/api/integrations/discord/interactions", "/api/integrations/webhook/")

# Only these routes take large bodies (each enforces its own exact limit); everything else is small JSON.
_UPLOAD_ROUTE = re.compile(r"^/api/jobs/[^/]+/(audio/\d+|frames|replay|chat)$")  # chat: editor.py, <= 4 MB
SMALL_BODY = 1024 * 1024


def body_too_big(request: Request) -> tuple[int, str] | None:
    """Refuse oversized or length-less bodies before any handler buffers them in memory."""
    if _UPLOAD_ROUTE.match(request.url.path):
        return None
    raw = request.headers.get("content-length")
    if raw is None:
        if "chunked" in request.headers.get("transfer-encoding", "").lower():
            return 411, "Content-Length required."
        return None
    if not raw.isdigit():
        return 400, "Bad Content-Length."
    if int(raw) > SMALL_BODY:
        return 413, "Request body too large."
    return None


class SiteFiles(StaticFiles):
    """The static site, except under /api/: an API path no route answers is a JSON 404 (what every API client
    reads), never the site's 404 page, and no file in WEB_DIR can ever be served as if it were the API."""

    async def get_response(self, path: str, scope):
        if scope["method"] in ("GET", "HEAD") and (path == "api" or path.startswith("api/")):
            raise StarletteHTTPException(404, "Not found")
        return await super().get_response(path, scope)


def create_app() -> FastAPI:
    s = config.get()
    HSTS_ON = not s.dev and s.app_url.startswith("https://")
    app = FastAPI(title="AI Slop Livechat API", version="1.0", lifespan=lifespan,
                  docs_url="/api/docs" if s.dev else None, redoc_url=None,
                  openapi_url="/api/openapi.json" if s.dev else None)

    @app.middleware("http")
    async def origin_and_headers(request: Request, call_next):
        path = request.url.path
        if request.method not in ("GET", "HEAD", "OPTIONS") and path.startswith("/api/"):
            # Server-to-server endpoints (Stripe, Discord, creators' automations) carry no cookies, are
            # authenticated by signature / secret URL, and come without a browser Origin.
            if not path.startswith(SERVER_TO_SERVER):
                reason = cross_site_reason(request)
                if reason:
                    log.info("blocked %s %s: %s", request.method, path, reason)
                    return JSONResponse({"detail": "Cross-origin request blocked."}, status_code=403)
            too_big = body_too_big(request)
            if too_big:
                return JSONResponse({"detail": too_big[1]}, status_code=too_big[0])
        resp = await call_next(request)
        h = resp.headers
        h.setdefault("X-Content-Type-Options", "nosniff")
        h.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        h.setdefault("X-Frame-Options", "SAMEORIGIN")
        h.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        h.setdefault("Permissions-Policy", headers.PERMISSIONS_POLICY)
        if HSTS_ON:  # production over https (Railway terminates TLS at its edge; Caddy sets the same header)
            h.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        if path == "/api" or path.startswith("/api/"):
            h.setdefault("Cache-Control", "no-store")
            h.setdefault("Content-Security-Policy", headers.API_CSP)
        else:
            csp = headers.csp_for(path)  # /w/* pages also allow the YouTube player
            if csp:
                h.setdefault("Content-Security-Policy", csp)
            # long caching only for a file that is really there (a 404 must never stick in a browser for a year)
            h.setdefault("Cache-Control", headers.static_cache_control(path) if resp.status_code in (200, 206, 304)
                         else "no-cache")
            if request.method == "GET" and "ref" in request.query_params:
                referrals.capture(request, resp)  # ?ref=CODE on any page -> 30-day first-party cookie
        return resp

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, exc: RequestValidationError):
        # API contract: detail is always a readable string (and never echoes the submitted values back)
        parts = []
        for e in exc.errors()[:3]:
            where = ".".join(str(p) for p in e.get("loc", ())[1:]) or "body"
            parts.append(f"{where}: {e.get('msg', 'invalid')}")
        return JSONResponse({"detail": "Invalid request - " + "; ".join(parts)}, status_code=422)

    @app.exception_handler(Exception)
    async def unhandled(request: Request, exc: Exception):
        # Log the traceback for the owner; never send paths, SQL or keys to the client.
        log.error("unhandled error on %s %s", request.method, request.url.path, exc_info=exc)
        return JSONResponse({"detail": "Something went wrong on our side. Please try again."}, status_code=500)

    app.add_middleware(ops.ErrorRateMiddleware)  # 5xx spike -> owner alert
    app.include_router(ops.router)  # /api/health/live
    app.include_router(waitlist.router)
    for r in (auth.router, account.router, jobs.router, styles.router, looks.router, billing.router, admin.router,
              community.creator_router, community.public_router, integrations.creator_router,
              integrations.public_router, discord.router):
        app.include_router(r)
    app.include_router(editor.router)  # chat editor: save edits, redo a window
    app.include_router(watch.router)
    app.include_router(referrals.router)
    app.include_router(setup.router)
    app.include_router(discord_oauth.router)

    @app.get("/api/health")
    def health():
        st = config.get()
        try:
            db.one("SELECT 1")
            db_ok = True
        except Exception:
            db_ok = False
        try:
            engine.mod()
            engine_ok = True
        except Exception:
            engine_ok = False
        g = guard.state()
        media = bool(shutil.which("ffprobe")) and bool(shutil.which("ffmpeg"))  # uploads are measured with both
        worker_ok = not st.worker_enabled or WORKER.healthy()
        ok = db_ok and engine_ok and media and worker_ok
        return JSONResponse({
            "ok": ok, "db": db_ok, "engine": engine_ok, "ffprobe": media,
            "worker": {"running": WORKER.running, "healthy": worker_ok, "active": WORKER.active,
                       "queued": WORKER.depth()},
            "warnings": ops.config_warnings(),  # short codes only (this endpoint is public)
            "email": bool(st.resend_api_key) or ("dev-console" if st.dev else False),
            "billing": st.stripe_enabled and bool(st.stripe_webhook_secret),
            "paused": {"all": g["paused_all"], "free": g["paused_free"]},
        }, status_code=200 if ok else 503)

    if s.web_dir.is_dir():
        # Static site routing. Merged and renamed pages answer 301 (query kept; a #fragment survives in the browser;
        # pages.py says which), and the living style guide is a dev-only page. These routes sit in front of the static mount below.
        from fastapi.responses import RedirectResponse

        moved = pages.moved_pages(s.web_dir)

        def moved_page(request: Request):
            to, q = moved[request.url.path], request.url.query
            return RedirectResponse(f"{to}?{q}" if q else to, status_code=301)

        for old_path in moved:
            app.add_api_route(old_path, moved_page, methods=["GET", "HEAD"], include_in_schema=False)

        def not_found_page():
            page = s.web_dir / "404.html"
            if page.is_file():
                return FileResponse(page, status_code=404, headers={"Cache-Control": "no-cache"})
            return JSONResponse({"detail": "Not found"}, status_code=404)

        if s.env != "dev":
            for dev_path in ("/styleguide.html", "/css/styleguide.css", "/js/styleguide.js"):
                app.add_api_route(dev_path, not_found_page, methods=["GET", "HEAD"], include_in_schema=False)

        def legal_page(doc: str):
            def serve():
                filled = legal.page(s.web_dir, doc)
                return HTMLResponse(filled) if filled is not None else not_found_page()
            return serve

        for doc in legal.DOCS:  # the Terms, Privacy and Refunds faces, with the owner's details written in
            for path in (f"/legal/{doc}/", f"/legal/{doc}/index.html"):
                app.add_api_route(path, legal_page(doc), methods=["GET", "HEAD"], include_in_schema=False)

        @app.get("/c/{handle}", include_in_schema=False)
        def creator_page(handle: str):
            """Public creator pages: the drop-page shell with this creator's Open Graph tags (it reads /api/public/{handle})."""
            return community.page_html(handle)

        @app.get("/w/{slug}", include_in_schema=False)
        def watch_page(slug: str):
            """Watch-with-chat pages: the player shell with this page's Open Graph tags (it reads /api/public/watch)."""
            return watch.page_html(slug)

        app.mount("/", SiteFiles(directory=s.web_dir, html=True), name="web")
    else:
        @app.get("/", include_in_schema=False)
        def root():
            return {"name": "AI Slop Livechat API", "docs": "/api/docs" if config.get().dev else None}

    return app


app = create_app()
