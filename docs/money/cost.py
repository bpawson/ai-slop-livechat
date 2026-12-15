"""The numbers in COST.md and its picture (margins.png), from one place. Run: .venv/bin/python cost.py

Every input is named below with where it comes from. Re-run after a price, pack or fee change."""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "server"))
from app import plans, referrals  # noqa: E402  the packs and the free minutes as sold; the invite bonus

# AI cost per charged video-minute (server/app/ops.py NORMAL_USD_PER_MIN, measured 2026-11-03): $0.0155 with one
# crowd, $0.020-0.021 with both included crowds. "normal" = the middle, "high" = both crowds on every video.
AI = {"normal": 0.018, "high": 0.021, "alarm": 0.040, "economy": 0.013}
# An extra crowd: charged EXTRA_GENERATION_FACTOR (0.25) of the video's minutes, costs ~$0.0054 per video-minute
EXTRA_CROWD_COST_PER_VIDEO_MIN = 0.0054
AUD_IN_USD = 0.65  # A$1 in US$, for the A$0.30 fixed fee; check the day's rate
NZD_IN_USD = 0.58  # NZ$1 in US$, for the NZ$0.30 fixed fee; check the day's rate

# Stripe, read 2026-11-12. US: stripe.com/us/pricing; AU: stripe.com/au/pricing; NZ: stripe.com/nz/pricing;
# Managed Payments: support.stripe.com/questions/managed-payments-pricing (3.5% of the whole sale incl. tax, on top
# of card fees). New Zealand isn't a Managed Payments location (docs.stripe.com/payments/managed-payments/
# eligibility), so a New Zealand account pays no 3.5% but is the seller: the tax is the seller's to charge and pay.
FEES = {
    "US account, US card": dict(pct=0.029, fixed=0.30, extra=0.0),
    "US account, overseas card": dict(pct=0.029 + 0.015, fixed=0.30, extra=0.0),
    "AU account, AU card": dict(pct=0.0165, fixed=0.30 * AUD_IN_USD, extra=0.0),
    "AU account, overseas card, paid out in A$": dict(pct=0.035, fixed=0.30 * AUD_IN_USD, extra=0.02),
    "NZ account, NZ card (no Managed Payments)": dict(pct=0.0265, fixed=0.30 * NZD_IN_USD, extra=0.0, managed=False),
    "NZ account, overseas card, paid out in NZ$ (no Managed Payments)": dict(pct=0.035, fixed=0.30 * NZD_IN_USD,
                                                                           extra=0.02, managed=False),
}
MANAGED = 0.035
WORST_TAX = 0.10  # fees are charged on the total the buyer pays, tax included (10% = Australia's GST)


def fee(price: float, kind: str, tax: float = 0.0) -> float:
    f = FEES[kind]
    total = price * (1 + tax)
    return total * (f["pct"] + (MANAGED if f.get("managed", True) else 0)) + f["fixed"] + total * f["extra"]


INVITE = (referrals.rewards()["referrer_minutes"], referrals.rewards()["referee_minutes"])  # 30 + 15 by default
CASES = {  # name: (fee kind, tax, AI $/min, extra minutes on top of the pack)
    "normal": ("US account, US card", 0.0, AI["normal"], 0),
    "worst": ("AU account, overseas card, paid out in A$", WORST_TAX, AI["alarm"], 0),
    "worst, bought through an invite": ("AU account, overseas card, paid out in A$", WORST_TAX, AI["alarm"], sum(INVITE)),
}


def row(p: plans.Pack, case: str, referral: tuple[int, int] = INVITE) -> dict:
    kind, tax, rate, extra = CASES[case]
    if extra:
        extra = sum(referral)
    f = fee(p.price_usd, kind, tax)
    ai = (p.minutes + extra) * rate
    return {"pack": p, "fee": f, "ai": ai, "left": p.price_usd - f - ai}


def table() -> list[dict]:
    return [row(p, c) for p in plans.PACKS for c in CASES]


if __name__ == "__main__":
    for r in table():
        p = r["pack"]
        print(f"{p.name:<10} ${p.price_usd:<3} fee {r['fee']:.2f}  AI {r['ai']:.2f}  left {r['left']:+.2f} "
              f"({100 * r['left'] / p.price_usd:.0f}%)")
    print("fees on the Pack ($10):", {k: round(fee(10, k), 2) for k in FEES})
    print("an extra crowd per charged minute:", round(EXTRA_CROWD_COST_PER_VIDEO_MIN / plans.EXTRA_GENERATION_FACTOR, 4))
    free = plans.PLANS["free"].one_time_minutes
    print("a free account, all 10 used:", {k: round(free * v, 2) for k, v in AI.items()})
    for refs in ((60, 30), INVITE):
        print("invite", refs, [(p.name, round(row(p, "worst, bought through an invite", refs)["left"], 2)) for p in plans.PACKS])
    if "--png" in sys.argv:
        from picture import draw
        draw(table(), HERE / "margins.png", INVITE)
