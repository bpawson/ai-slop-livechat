"""Point every absolute public URL (canonical, Open Graph, JSON-LD, robots.txt, sitemap.xml) at the live origin.

The static pages ship with the placeholder origin https://yourdomain.example (the same placeholder as
server/deploy/Caddyfile), because link-preview crawlers need absolute og:image / og:url values and the static files
can't know the domain. Run this once when you know it, and again if it ever changes:

  python3 tools/set_site_origin.py https://slopchat.example.com

It reads the origin currently in use from web/robots.txt and replaces it everywhere below (and in the
tools/build_legal.py template so regenerated legal pages keep it). Re-running with a new origin is safe.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"


def current() -> str:
    m = re.search(r"^Sitemap:\s*(https?://[^/\s]+)/sitemap\.xml", (WEB / "robots.txt").read_text(), re.M)
    if not m:
        sys.exit("web/robots.txt has no 'Sitemap: <origin>/sitemap.xml' line to read the current origin from")
    return m.group(1)


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r"https://[a-z0-9.-]+(:\d+)?", sys.argv[1].rstrip("/")):
        sys.exit("usage: python3 tools/set_site_origin.py https://your.domain")
    new, old = sys.argv[1].rstrip("/"), current()
    if new == old:
        print("already", new)
        return
    files = [WEB / "robots.txt", WEB / "sitemap.xml", ROOT / "tools/build_legal.py", *sorted(WEB.rglob("*.html"))]
    for f in files:
        text = f.read_text(encoding="utf-8")
        if old in text:
            f.write_text(text.replace(old, new), encoding="utf-8")
            print(f.relative_to(ROOT))
    print(f"{old} -> {new}")


if __name__ == "__main__":
    main()
