#!/usr/bin/env python3
"""Create (or find) AI Slop Livechat's Stripe products and prices (the three minute packs), the Customer Portal
config and the webhook endpoint.

Uses whatever account STRIPE_SECRET_KEY points at - run it with a TEST key (sk_test_...) first, then again
with the live key once you're ready. Safe to re-run: prices are found by lookup_key, not duplicated. A pack whose
price changed in server/app/plans.py gets a new Stripe price that takes over the lookup key (the old one is
archived), so the server always charges what plans.py says.

    STRIPE_SECRET_KEY=sk_test_... python scripts/stripe_setup.py --webhook-url https://aisloplivechat.com/api/webhooks/stripe
    python scripts/stripe_setup.py --dry-run

The server finds each pack's price by its lookup key, so there are no price ids to paste: only STRIPE_SECRET_KEY
and the STRIPE_WEBHOOK_SECRET this prints. Prerequisites for Managed Payments (Stripe as merchant of record):
activate it and accept its terms at https://dashboard.stripe.com/settings/managed-payments
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import plans  # noqa: E402

# Software as a service - personal use (eligible for Managed Payments). Alternatives that are also eligible:
#   txcd_10103001 SaaS business use, txcd_10105001 AI-as-a-service cloud personal use.
DEFAULT_TAX_CODE = "txcd_10103000"

WEBHOOK_EVENTS = [
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "charge.refunded",
    "charge.dispute.created",
    # legacy subscriptions (sold before packs) still renew and cancel through these
    "invoice.paid",
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
]


def catalog() -> list[tuple]:
    """What to create: (lookup_key, product name, description, cents) per pack, from plans.PACKS."""
    return [(p.lookup_key, f"AI Slop Livechat - {p.minutes} minutes",
             f"{p.minutes} video-minutes of AI-written live chat. Paid once, they never expire.", p.price_usd * 100)
            for p in plans.PACKS]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tax-code", default=DEFAULT_TAX_CODE)
    ap.add_argument("--webhook-url", help="https://<domain>/api/webhooks/stripe - creates the endpoint if missing")
    ap.add_argument("--return-url", help="Customer Portal default return URL, e.g. https://aisloplivechat.com/account/")
    ap.add_argument("--no-portal", action="store_true", help="don't create a Customer Portal configuration")
    ap.add_argument("--dry-run", action="store_true", help="print what would be created, call nothing")
    args = ap.parse_args()
    items = catalog()

    if args.dry_run:
        for key, name, desc, cents in items:
            print(f"would ensure {key}: {name} ${cents / 100:.2f} one time, tax_code={args.tax_code}")
        print(f"would ensure webhook for: {', '.join(WEBHOOK_EVENTS)}")
        return 0

    key = os.environ.get("STRIPE_SECRET_KEY", "").strip()
    if not key:
        print("Set STRIPE_SECRET_KEY (use a test key first).", file=sys.stderr)
        return 2
    import stripe
    client = stripe.StripeClient(key)
    mode = "LIVE" if key.startswith(("sk_live", "rk_live")) else "TEST"
    print(f"# Stripe account mode: {mode}")

    env_lines: list[str] = []
    for lookup, name, desc, cents in items:
        found = client.v1.prices.list(params={"lookup_keys": [lookup], "active": True, "limit": 1}).data
        old = found[0] if found else None
        if old is not None and old.unit_amount == cents and old.currency == "usd" and not old.recurring:
            prod_id = old.product if isinstance(old.product, str) else old.product.id
            client.v1.products.update(prod_id, params={"tax_code": args.tax_code})
            print(f"found  {lookup}: {old.id}")
            continue
        if old is not None:  # the price in plans.py changed: a new price takes the lookup key, the old is archived
            prod_id = old.product if isinstance(old.product, str) else old.product.id
        else:
            prod_id = client.v1.products.create(params={"name": name, "description": desc, "tax_code": args.tax_code,
                                                        "metadata": {"app": "slopchat", "lookup_key": lookup}}).id
        price = client.v1.prices.create(params={"product": prod_id, "unit_amount": cents, "currency": "usd",
                                                "lookup_key": lookup, "transfer_lookup_key": True,
                                                "tax_behavior": "exclusive", "metadata": {"app": "slopchat"}})
        if old is not None:
            client.v1.prices.update(old.id, params={"active": False})
            print(f"replaced {lookup}: {old.id} -> {price.id} (${cents / 100:.2f})")
        else:
            print(f"created {lookup}: {price.id} (product {prod_id})")

    if not args.no_portal:
        # Receipts for packs come from Link by email; the portal is for a legacy subscriber's invoices and cancelling.
        features = {"invoice_history": {"enabled": True}, "payment_method_update": {"enabled": True},
                    "subscription_cancel": {"enabled": True, "mode": "at_period_end"}}
        params = {"features": features, "metadata": {"app": "slopchat"}}
        if args.return_url:
            params["default_return_url"] = args.return_url
        try:
            existing = [c for c in client.v1.billing_portal.configurations.list(params={"limit": 100}).data
                        if (c.metadata or {}).get("app") == "slopchat"]
            if existing:
                client.v1.billing_portal.configurations.update(existing[0].id, params=params)
                print(f"updated customer portal configuration {existing[0].id}")
            else:
                conf = client.v1.billing_portal.configurations.create(params=params)
                print(f"created customer portal configuration {conf.id}")
        except stripe.StripeError as e:
            print(f"! portal configuration failed ({e.user_message or e}); set it up in the Dashboard instead")

    if args.webhook_url:
        hooks = [w for w in client.v1.webhook_endpoints.list(params={"limit": 100}).data if w.url == args.webhook_url]
        if hooks:
            client.v1.webhook_endpoints.update(hooks[0].id, params={"enabled_events": WEBHOOK_EVENTS})
            print(f"updated webhook {hooks[0].id} (its signing secret is in the Dashboard; it isn't re-shown)")
        else:
            hook = client.v1.webhook_endpoints.create(params={"url": args.webhook_url, "enabled_events": WEBHOOK_EVENTS,
                                                              "api_version": stripe.api_version,
                                                              "description": "AI Slop Livechat backend"})
            env_lines.append(f"STRIPE_WEBHOOK_SECRET={hook.secret}")
            print(f"created webhook {hook.id}")

    print("\n# ---- paste into .env (with STRIPE_SECRET_KEY) ----")
    print("\n".join(env_lines))
    # STRIPE_MANAGED_PAYMENTS needs no line: it follows LEGAL_COUNTRY (on in Australia, off in New Zealand)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
