"""Render server/legal/*.md into web/legal/*.html (the markdown is the source of truth; never hand-edit the HTML).
The page shell (header, footer) comes from /js/page.js like the other content pages.

usage: .venv/bin/python tools/build_legal.py      (needs `pip install markdown`)
"""
import html
import re
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parent.parent
ICONS = {"terms": "shield", "privacy": "lock", "refunds": "coins"}  # icon per page (web/assets/icons.svg)
BLURB = {"terms": "The rules for using the service, in plain words where we can.",
         "privacy": "What your browser sends, what we keep, and how to delete it.",
         "refunds": "Failed jobs refund automatically. Here's how money refunds work."}
PAGES = [("terms", "Terms of Service", "The terms for using AI Slop Livechat: what the service does, the AI label, your content, viewer comments, plans and minutes."),
         ("privacy", "Privacy Policy", "How AI Slop Livechat handles your data: what your browser sends, what we keep and for how long, and how to export or delete it."),
         ("refunds", "Refund Policy", "AI Slop Livechat refunds: automatic minute refunds for failed jobs, and how refunds for payments work.")]

HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · AI Slop Livechat</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="/legal/{slug}.html">
<meta name="theme-color" content="#0f1115">
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Dela+Gothic+One&family=Onest:wght@400;500;700&family=JetBrains+Mono:wght@400;600&display=swap">
<link rel="stylesheet" href="/css/app.css">
<link rel="stylesheet" href="/css/pages.css">
<link rel="stylesheet" href="/css/public.css">
</head>
<body class="grain">
<!-- Generated from server/legal/{slug}.md by tools/build_legal.py. Edit the markdown, then regenerate; don't hand-edit this file. -->
<main id="main" class="legal area-look" tabindex="-1">
  <div class="legal-top" data-edge="bubbles" data-edge-at="foot">
    <div class="band-inner narrow">
      <nav class="legal-nav" aria-label="Legal pages">{nav}</nav>
      <p class="legal-blurb"><span class="icon-tile"><svg class="ico" aria-hidden="true"><use href="/assets/icons.svg#i-{icon}"/></svg></span><span>{blurb}</span></p>
    </div>
  </div>
  <div class="band-inner narrow legal-body">
  <article class="prose">
"""

# Same shell as the other content pages (header, footer: /js/page.js), and one way to reach a human.
TAIL = """  </article>
  <aside class="legal-contact" aria-label="Questions about this page"><svg class="ico" aria-hidden="true"><use href="/assets/icons.svg#i-mail"/></svg><p>Questions about this page? Email <a href="mailto:support@aisloplivechat.com">support@aisloplivechat.com</a>, or see <a href="/help/#privacy">Help › Privacy &amp; data</a>.</p></aside>
  </div>
</main>
<script type="module" src="/js/page.js"></script>
</body>
</html>
"""


def build():
    for slug, title, desc in PAGES:
        out = ROOT / f"web/legal/{slug}.html"
        nav = "".join(f'<a href="{s}.html"{" aria-current=\"page\"" if s == slug else ""}>'
                      f'<svg class="ico" aria-hidden="true"><use href="/assets/icons.svg#i-{ICONS[s]}"/></svg>{html.escape(t)}</a>'
                      for s, t, _ in PAGES)
        body = markdown.markdown((ROOT / f"server/legal/{slug}.md").read_text(), extensions=["tables"])
        body = re.sub(r"<script.*?</script>", "", body, flags=re.S | re.I)  # markdown is ours, but never ship script
        out.write_text(HEAD.format(title=html.escape(title), desc=html.escape(desc), slug=slug, nav=nav, icon=ICONS[slug],
                                    blurb=html.escape(BLURB[slug])) + body + "\n" + TAIL)
        print(out)


if __name__ == "__main__":
    build()
