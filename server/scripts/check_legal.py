#!/usr/bin/env python3
"""Is the text of the legal pages clean? Lists anything in server/legal/*.md that nobody would fill in (a [BLANK]
to type over, a [LAWYER REVIEW] note, a {{token}} the server doesn't know) and exits 1 while there is one, so the
image build stops before such a page can go live (the Dockerfile runs it). The owner's details themselves are
settings, not text: the server writes them in (app/legal.py) and won't start in production without them.

    python server/scripts/check_legal.py
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import legal  # noqa: E402


def main() -> int:
    found = legal.blanks()
    if not found:
        print("Legal pages: the text is clean (the owner's details are filled in from the settings).")
        return 0
    print("The legal pages have text nobody fills in: fix it in server/legal/*.md.", file=sys.stderr)
    for f in found:
        print(f"  {f}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
