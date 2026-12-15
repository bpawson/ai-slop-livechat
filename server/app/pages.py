"""The static site's server-side bits: per-page share tags on the drop and watch shells, and the old URLs that moved.

Two sites can sit in WEB_DIR: v1 (web/, the slime site) and the new one (site/dist, Astro). Both are served by
the same rules, so neither needs to know which server it's on.

Share tags: link previews don't run JavaScript, so /c/{handle} and /w/{slug} get their title, description and
og:/twitter: tags written in here (share_meta), with absolute links from APP_URL. v1 marks the block to replace
with <!--C:META-->...<!--/C:META--> (or W:META); the new site's pages are plain (the build may drop comments), so
their <title>, description and any og:/twitter: tags are swapped for ours, in the same place. Every other page of
the new site carries its own (site/src/layouts/Share.astro).

Moved pages: v1's own merges (/docs -> /help/technical/, ...) and v1's paths that the new site renamed
(/login.html -> /signin/, ...). A redirect is only added when its target is really in WEB_DIR, and a v1 path that
still exists there is never redirected away, so whichever site is served keeps every old link working.
"""
from __future__ import annotations

import html
import re
from pathlib import Path

_TITLE = re.compile(r"<title>.*?</title>", re.S | re.I)
_TAG = re.compile(r"""<meta\s+(?:name\s*=\s*["'](?:description|twitter:[\w:]+)["']|property\s*=\s*["']og:[\w:]+["'])[^>]*>\s*""",
                  re.I)
_HEAD_END = re.compile(r"</head\s*>", re.I)


def fill_meta(tpl: str, marker: str, meta: str) -> str:
    """The template with its share tags replaced by `meta` (title + meta tags, no markers)."""
    block = re.compile(rf"<!--{marker}-->.*?<!--/{marker}-->", re.S)
    if block.search(tpl):
        return block.sub(lambda _: f"<!--{marker}-->{meta}<!--/{marker}-->", tpl, count=1)
    m = _TITLE.search(tpl)
    if not m:
        h = _HEAD_END.search(tpl)
        return tpl[:h.start()] + meta + tpl[h.start():] if h else tpl
    head = _HEAD_END.search(tpl, m.end())
    stop = head.start() if head else len(tpl)
    rest = _TAG.sub("", tpl[m.end():stop])
    before = _TAG.sub("", tpl[:m.start()])
    return before + meta + rest + tpl[stop:]


def share_meta(*, title: str, page_title: str, description: str, url: str, kind: str = "website",
               image: str | None = None, image_alt: str | None = None, image_size: tuple[int, int] | None = None) -> str:
    """A page's <title>, description and every og: / twitter: tag a link preview reads, attribute-escaped. `image` is
    an absolute URL (link previews need one); without it the card is the small one, never a broken picture."""
    e = lambda v: html.escape(v, quote=True)  # noqa: E731
    tags = [f"<title>{e(page_title)}</title>",
            f'<meta name="description" content="{e(description)}">',
            f'<meta property="og:type" content="{e(kind)}">',
            '<meta property="og:site_name" content="AI Slop Livechat">',
            f'<meta property="og:title" content="{e(title)}">',
            f'<meta property="og:description" content="{e(description)}">',
            f'<meta property="og:url" content="{e(url)}">']
    if image:
        tags.append(f'<meta property="og:image" content="{e(image)}">')
        if image_size:
            tags += [f'<meta property="og:image:width" content="{image_size[0]}">',
                     f'<meta property="og:image:height" content="{image_size[1]}">']
        if image_alt:
            tags.append(f'<meta property="og:image:alt" content="{e(image_alt)}">')
    tags += [f'<meta name="twitter:card" content="{"summary_large_image" if image else "summary"}">',
             f'<meta name="twitter:title" content="{e(title)}">',
             f'<meta name="twitter:description" content="{e(description)}">']
    if image:
        tags.append(f'<meta name="twitter:image" content="{e(image)}">')
        if image_alt:
            tags.append(f'<meta name="twitter:image:alt" content="{e(image_alt)}">')
    return "\n".join(tags)


# The viewers' share picture (site/public/og/drop.jpg, painted by tools/og/render.mjs), then v1's
DROP_IMAGES = (("/og/drop.jpg", (1200, 630), '"Leave a comment" on a concrete cinder block, with the yellow AI SLOP '
                                             'LIVECHAT label.'),
               ("/assets/og/og-drop.png", None, None))


def drop_image(web_dir: Path, origin: str) -> tuple[str, tuple[int, int] | None, str | None] | None:
    """(absolute URL, size, alt) of the first drop-page share picture the served site has, else None (a link preview
    with a broken picture looks worse than one without)."""
    for path, size, alt in DROP_IMAGES:
        if (web_dir / path.lstrip("/")).is_file():
            return f"{origin}{path}", size, alt
    return None


# v1's merges: old v1 path -> where v1 keeps it now
V1_MOVED = {
    "/how-it-works.html": "/",
    "/docs": "/help/technical/", "/docs/": "/help/technical/", "/docs/index.html": "/help/technical/",
    "/pricing": "/pricing.html", "/pricing/": "/pricing.html", "/pricing/index.html": "/pricing.html",
}
# v1 paths the new site renamed: still in old emails, bookmarks, Stripe settings and the server's own links
# (auth.LOGIN_PAGE, billing's cancel URL, alerts' owner-panel link, auth.SETUP_URL)
RENAMED = {
    "/login.html": "/signin/",
    "/dashboard.html": "/community/",
    "/admin.html": "/admin/",
    "/app.html": "/make/",
    "/pricing.html": "/pricing/",
    "/start": "/make/", "/start/": "/make/", "/start/index.html": "/make/",
    "/legal/terms.html": "/legal/terms/", "/legal/privacy.html": "/legal/privacy/", "/legal/refunds.html": "/legal/refunds/",
}


def _file(web_dir: Path, path: str) -> Path | None:
    """The file a URL path is served from, if it's there (/x/ and /x -> x/index.html; /x.html -> x.html)."""
    rel = path.lstrip("/")
    for cand in ((rel + "index.html") if (not rel or rel.endswith("/")) else rel, rel.rstrip("/") + "/index.html"):
        p = web_dir / cand
        if cand and p.is_file():
            return p
    return None


def moved_pages(web_dir: Path) -> dict[str, str]:
    """old path -> new path for this WEB_DIR."""
    out = {old: new for old, new in V1_MOVED.items() if _file(web_dir, new)}
    out.update({old: new for old, new in RENAMED.items() if old not in out and _file(web_dir, new) and not _file(web_dir, old)})
    return out
