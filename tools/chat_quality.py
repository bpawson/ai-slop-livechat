"""Deprecated: use `python -m slopchat eval CHAT.json` (slopchat/evaluate.py has every metric and the formulas).

usage: python3 tools/chat_quality.py workspace/<video>/chat.brainrot.json [more.json ...]
Kept as a thin wrapper so old notes and the README line still work: prints the scorecard for each chat, using the
moments.json beside it when there is one.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from slopchat import evaluate  # noqa: E402

if __name__ == "__main__":
    for p in sys.argv[1:]:
        ana = evaluate.find_analysis(p)
        s = evaluate.score(evaluate.load(p), evaluate.load(ana) if ana else None)
        print(f"\n== {p}" + (f"  (analysis: {ana})" if ana else ""))
        print(evaluate.format_scorecard(s))
