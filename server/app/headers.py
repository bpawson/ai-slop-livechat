"""Security headers for the static site: a Content-Security-Policy that allows exactly the inline scripts the
shipped HTML contains (by sha256), plus cache rules. The API gets a lock-down CSP of its own (see main.py)."""
from __future__ import annotations

import base64
import hashlib
import html
import re
import threading
import time
from pathlib import Path

from . import config

# {hashes} is replaced with 'sha256-...' sources for every inline <script> and on*="..." handler in WEB_DIR, and
# {jsdelivr} / {fonts_css} / {fonts} with the outside hosts in OUTSIDE, each only when the served site's files
# name it (v1 loads mediabunny from jsdelivr and its fonts from Google; the block site bundles both, so it gets
# neither: a script host that serves any npm package would let an injected script past the policy).
# Allows: own files, WebAssembly compilation, workers from blob:, images from anywhere over https (creators'
# avatar_url), blob:/data: images and media (local video previews, canvas exports), fetch() to our own API.
# Not allowed: other script hosts, injected inline scripts, eval(), plugins, <base> hijacks, being framed
# by other sites, posting forms to other sites.
DEFAULT_CSP = ("default-src 'self'; "
               "script-src 'self'{jsdelivr} 'wasm-unsafe-eval'{hashes}; "
               "style-src 'self' 'unsafe-inline'{fonts_css}; "
               "font-src 'self' data:{fonts}; "
               "img-src 'self' data: blob: https:; media-src 'self' data: blob:; "
               "connect-src 'self'{jsdelivr}; worker-src 'self' blob:; "
               "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'")

# placeholder -> (the host the site's HTML / JS / CSS must name, the source it adds)
OUTSIDE = {"jsdelivr": ("cdn.jsdelivr.net", " https://cdn.jsdelivr.net"),
           "fonts_css": ("fonts.googleapis.com", " https://fonts.googleapis.com"),
           "fonts": ("fonts.gstatic.com", " https://fonts.gstatic.com")}
_CODE = ("*.html", "*.js", "*.mjs", "*.css")

API_CSP = "default-src 'none'; frame-ancestors 'none'"

# Device features neither site uses: no page (or anything injected into one, or a frame it embeds) may ask for them.
# Fullscreen, autoplay and picture-in-picture stay allowed: the watch page's YouTube player uses them.
PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), payment=(), usb=()"

_SCRIPT = re.compile(r"<script\b([^>]*)>(.*?)</script\s*>", re.S | re.I)
_HANDLER = re.compile(r"""\son[a-z]+\s*=\s*("([^"]*)"|'([^']*)')""", re.I)


def _sha(text: str) -> str:
    return "'sha256-" + base64.b64encode(hashlib.sha256(text.encode()).digest()).decode() + "'"


def inline_hashes(web_dir: Path) -> tuple[list[str], list[str]]:
    """(hashes of inline <script> bodies, hashes of inline event-handler attributes) across WEB_DIR/**/*.html."""
    scripts: set[str] = set()
    handlers: set[str] = set()
    for p in sorted(web_dir.rglob("*.html")):
        try:
            text = p.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        for attrs, body in _SCRIPT.findall(text):
            if not re.search(r"\bsrc\s*=", attrs, re.I) and body.strip():
                scripts.add(_sha(body))
        for m in _HANDLER.finditer(text):
            value = m.group(2) if m.group(2) is not None else m.group(3)
            handlers.add(_sha(html.unescape(value)))
    return sorted(scripts), sorted(handlers)


def outside_sources(web_dir: Path) -> dict[str, str]:
    """{placeholder: source} for each outside host the site's HTML, JS or CSS names; "" for the others."""
    found = {k: "" for k in OUTSIDE}
    for pattern in _CODE:
        for p in web_dir.rglob(pattern):
            try:
                text = p.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            for k, (host, source) in OUTSIDE.items():
                if not found[k] and host in text:
                    found[k] = source
            if all(found.values()):
                return found
    return found


class _CspCache:
    """Rebuilt when any HTML file under WEB_DIR changes (checked at most every few seconds; every build rewrites
    the HTML, since each page names its content-hashed scripts)."""

    def __init__(self):
        self.lock = threading.Lock()
        self.key: tuple | None = None
        self.checked = 0.0
        self.value = ""

    def get(self) -> str:
        s = config.get()
        if s.csp:
            return "" if s.csp.lower() == "off" else s.csp
        now = time.monotonic()
        with self.lock:
            web = s.web_dir
            if self.key is not None and self.key[0] == str(web) and now - self.checked < 5:
                return self.value
            self.checked = now
            files = sorted(web.rglob("*.html")) if web.is_dir() else []
            key = (str(web), tuple((str(f), f.stat().st_mtime_ns) for f in files if f.exists()))
            if key != self.key:
                scripts, handlers = inline_hashes(web) if web.is_dir() else ([], [])
                extra = "".join(" " + h for h in scripts)
                if handlers:
                    extra += " 'unsafe-hashes'" + "".join(" " + h for h in handlers)
                outside = outside_sources(web) if web.is_dir() else {k: "" for k in OUTSIDE}
                self.value, self.key = DEFAULT_CSP.format(hashes=extra, **outside), key
            return self.value


CSP = _CspCache()

# Watch-with-chat pages (/w/...) embed the creator's YouTube video with the IFrame Player API: the loader
# (www.youtube.com/iframe_api) injects www.youtube.com/s/player/.../www-widgetapi.js, and the player is an iframe
# on youtube-nocookie.com (thumbnails from i.ytimg.com are already covered by img-src https:). Only those pages get
# the extra sources. An owner-set CONTENT_SECURITY_POLICY is used as-is everywhere.
WATCH_PREFIX = "/w/"
WATCH_SCRIPT_SRC = "https://www.youtube.com"
WATCH_FRAME_SRC = "frame-src https://www.youtube-nocookie.com https://www.youtube.com"


def csp_for(path: str) -> str:
    csp = CSP.get()
    if not csp or not path.startswith(WATCH_PREFIX) or config.get().csp:
        return csp
    return csp.replace("script-src 'self'", f"script-src 'self' {WATCH_SCRIPT_SRC}", 1) + "; " + WATCH_FRAME_SRC


_MEDIA = frozenset(".png .jpg .jpeg .gif .webp .avif .svg .ico .mp4 .webm .mp3 .ogg .wav .m4a .woff .woff2 .ttf "
                   ".otf".split())
_HASHED = re.compile(r"[.-][0-9a-fA-F]{8,}\.[a-z0-9]+$")
# The block site's build output: Vite names each file in /_astro/ after a hash of its content, so a new build never
# reuses a name and a browser may keep one for good.
IMMUTABLE_PREFIX = "/_astro/"
# Media folders (v1's /assets/; the block site's films, textures, fonts and icons).
MEDIA_PREFIXES = ("/assets/", "/media/", "/memefx/", "/fonts/", "/icons/")


def static_cache_control(path: str) -> str:
    """Revalidate pages, JS and CSS on every load (ETag / Last-Modified make that a cheap 304); the block site's
    content-hashed build files are kept for a year, hashed or media files in the media folders for a day."""
    if path.startswith(IMMUTABLE_PREFIX) and path.count("/") == 2:
        return "public, max-age=31536000, immutable"
    if path.startswith(MEDIA_PREFIXES):
        name = path.rsplit("/", 1)[-1]
        ext = name[name.rfind("."):].lower() if "." in name else ""
        if _HASHED.search(name) or ext in _MEDIA:
            return "public, max-age=86400"
    return "no-cache"
