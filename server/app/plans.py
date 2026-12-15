"""Every plan, pack, price and limit in one place. Minutes are video-minutes, metered on measured audio duration.

What is sold: Free (10 minutes once, no card) and three minute packs (PACKS), each paid once through Stripe
Checkout, never expiring. No subscription. Creator and Pro are legacy: nothing sells them, they stay only so a
database row from before packs (plan='creator'/'pro' with a live subscription) keeps its limits and its renewals
(billing.py)."""
from __future__ import annotations

from dataclasses import asdict, dataclass

ALL_PRESETS = None  # sentinel: every preset style the engine ships

FREE_PRESETS = ("brainrot", "dynamic", "wholesome")

# Every way a viewer comment can reach a creator's queue (comments.source).
INTEGRATIONS = ("dropbox", "discord", "youtube", "paste", "webhook")
# Free keeps the drop box and paste/CSV (both creator-driven, no third-party quota). Discord, YouTube import and
# the webhook bring comments in automatically / in bulk and spend shared resources (one YouTube API key's daily
# quota, moderation throughput), so they come with bought minutes. Per-generation real-comment caps are unchanged.
FREE_INTEGRATIONS = ("dropbox", "paste")


@dataclass(frozen=True)
class Plan:
    id: str
    name: str
    price_usd: float
    monthly_minutes: int            # legacy subscriptions: granted each paid invoice, no rollover
    one_time_minutes: int           # granted once at signup
    max_video_minutes: int          # per job
    presets: tuple[str, ...] | None  # None = all presets
    custom_styles: int | None       # None = unlimited
    export: str                     # max export quality the frontend may offer
    green_screen: bool
    label_restyle: bool
    label_large: bool               # free tier shows a large "AI SLOP LIVECHAT" label
    priority: bool                  # jumps the job queue
    cli: bool                       # future CLI access
    concurrent_jobs: int
    real_comments: int | None       # real viewer messages woven into one generation (None = unlimited)
    integrations: tuple[str, ...] = ("dropbox", "paste")  # ways comments can reach the queue (see INTEGRATIONS)

    def public(self) -> dict:
        d = asdict(self)
        d["presets"] = list(self.presets) if self.presets is not None else "all"
        d["custom_styles"] = self.custom_styles if self.custom_styles is not None else "unlimited"
        d["real_comments"] = self.real_comments if self.real_comments is not None else "unlimited"
        d["integrations"] = list(self.integrations)
        pages = PUBLISHED_PAGES.get(self.id, 1)
        d["published_pages"] = pages if pages is not None else "unlimited"
        return d

    def allows_integration(self, name: str) -> bool:
        return name in self.integrations

    def allows_preset(self, name: str) -> bool:
        return self.presets is None or name in self.presets


# "creator" and "pro" are legacy (see the module docstring): for_user still honours them, nothing sells them.
PLANS: dict[str, Plan] = {
    "free": Plan("free", "Free", 0, 0, 10, 10, FREE_PRESETS, 0, "720p30",
                 green_screen=False, label_restyle=False, label_large=True, priority=False, cli=False,
                 concurrent_jobs=1, real_comments=10, integrations=FREE_INTEGRATIONS),
    "creator": Plan("creator", "Creator", 9, 120, 0, 45, ALL_PRESETS, 3, "1080p60",
                    green_screen=True, label_restyle=True, label_large=False, priority=False, cli=False,
                    concurrent_jobs=2, real_comments=200, integrations=INTEGRATIONS),
    "pro": Plan("pro", "Pro", 24, 500, 0, 180, ALL_PRESETS, None, "2160p60",
                green_screen=True, label_restyle=True, label_large=False, priority=True, cli=True,
                concurrent_jobs=2, real_comments=None, integrations=INTEGRATIONS),
}

# What a pack unlocks: while someone has bought minutes left (or held by a running job) they get these limits
# instead of Free's. site/src/content/offer.json says the same (site/tests/unit/offer.test.js holds it to this).
PAYG_PLAN = Plan("payg", "Pay as you go", 0, 0, 0, 45, ALL_PRESETS, 3, "1080p60",
                 green_screen=True, label_restyle=True, label_large=False, priority=False, cli=False,
                 concurrent_jobs=2, real_comments=200, integrations=INTEGRATIONS)


@dataclass(frozen=True)
class Pack:
    """A minute pack: paid once, never expires. Its Stripe Price is found by lookup_key (scripts/stripe_setup.py
    makes it) and checkout refuses a Price whose amount isn't price_usd, so Stripe and this file can't drift."""
    id: str
    name: str
    minutes: int
    price_usd: int

    @property
    def lookup_key(self) -> str:
        return f"slopchat_pack_{self.minutes}"

    def public(self) -> dict:
        return {"id": self.id, "name": self.name, "minutes": self.minutes, "price_usd": self.price_usd,
                "expires": None}


# site/src/content/offer.json lists the same three (offer.test.js). docs/money/COST.md
# has each one's margin at normal and worst-case use.
PACKS: tuple[Pack, ...] = (
    Pack("pack60", "Small pack", 60, 5),
    Pack("pack150", "Pack", 150, 10),
    Pack("pack450", "Big pack", 450, 25),
)
PACKS_BY_ID = {p.id: p for p in PACKS}

# Stripe's fee on one sale, for the owner's estimates (admin_stats, ops margins): the US standard card rate
# (2.9% + 30c, domestic card) plus Managed Payments (3.5% of the whole sale, when STRIPE_MANAGED_PAYMENTS is on).
# Australia, international cards and currency conversion differ: COST.md has every case. Stripe is the truth.
CARD_FEE = (0.029, 0.30)
MANAGED_PAYMENTS_FEE = 0.035


def fee_usd(price_usd: float, managed: bool = True) -> float:
    pct, fixed = CARD_FEE
    return price_usd * (pct + (MANAGED_PAYMENTS_FEE if managed else 0)) + fixed

# One job's minutes cover the analysis plus this many style generations ...
INCLUDED_GENERATIONS = 2  # analysis (~$0.010/min incl. transcription) + 2 crowds (~$0.005/min each, gpt-5.4-nano)
# ... after that each generation costs this fraction of the video's minutes.
EXTRA_GENERATION_FACTOR = 0.25  # an extra crowd costs a quarter of the video's minutes (~2-3.5x its API cost)

# Spend order: the bucket that expires soonest first, so the free 10 go before anything bought. "plan" and
# "topup" are legacy buckets (subscriptions sold before packs).
SPEND_ORDER = {"plan": 0, "topup": 1, "admin": 1, "bonus": 1, "free": 2,  # bonus = referral rewards (12 months)
               "pack": 3}  # bought packs never expire: spent after everything else

# Watch-with-chat pages (/w/{slug}) live at once; None = unlimited. Free gets one so every creator can try (and
# share) it - each page carries a "Made with AI Slop Livechat" link; 25 covers a pack holder's videos for months; a
# page costs only its stored chat (~0.1-1 MB) and no API spend, so (legacy) Pro is unlimited.
PUBLISHED_PAGES: dict[str, int | None] = {"free": 1, "creator": 25, "pro": None, "payg": 25}

# Legacy subscription statuses that keep paid features on (past_due = grace while Stripe retries).
ACTIVE_SUB_STATUSES = ("active", "trialing", "past_due")


def get(plan_id: str | None) -> Plan:
    return PLANS.get(plan_id or "free", PLANS["free"])


def public_catalog() -> dict:
    """GET /api/plans: what is for sale. Free is the only plan; everything paid is a pack."""
    return {"plans": [PLANS["free"].public()],
            "packs": [p.public() for p in PACKS],
            "pack_limits": PAYG_PLAN.public(),
            "included_generations": INCLUDED_GENERATIONS,
            "extra_generation_factor": EXTRA_GENERATION_FACTOR}


def has_pack_minutes(user_id: int) -> bool:
    """Bought minutes left, or bought minutes spent on a video (a job keeps its holds): someone who paid keeps the
    pack limits for what they made with them (its exports, its watch page), until a refund or dispute revokes it."""
    from . import db  # late: db -> config; plans stays importable on its own
    return db.one("SELECT 1 FROM grants g WHERE g.user_id=? AND g.kind='pack' AND g.revoked_at IS NULL AND "
                  "(g.remaining_s>0 OR EXISTS(SELECT 1 FROM holds h WHERE h.grant_id=g.id)) LIMIT 1",
                  (user_id,)) is not None


def for_user(user) -> Plan:
    """The limits that apply right now: Free, a pack holder's PAYG_PLAN, or a legacy subscriber's own plan (a lapsed
    subscription falls back to Free, or to PAYG_PLAN while bought minutes are left)."""
    if user is None:
        return PLANS["free"]
    plan_id = user["plan"] or "free"
    if plan_id != "free" and (user["subscription_status"] or "") not in ACTIVE_SUB_STATUSES:
        plan_id = "free"
    if plan_id == "free":
        keys = user.keys() if hasattr(user, "keys") else ()
        uid = user["user_id"] if "user_id" in keys else user["id"] if "id" in keys else None  # a link row: its owner
        if uid is not None and has_pack_minutes(uid):
            return PAYG_PLAN
    return get(plan_id)
