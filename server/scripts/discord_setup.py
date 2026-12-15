#!/usr/bin/env python3
"""Register AI Slop Livechat's Discord slash commands and print the "add to server" link.

The app runs on HTTP interactions only (no gateway, no bot process): Discord POSTs each command to
https://<your domain>/api/integrations/discord/interactions. This script only talks to Discord's REST API:

    DISCORD_APP_ID=... DISCORD_BOT_TOKEN=... python scripts/discord_setup.py
    python scripts/discord_setup.py --dry-run                       # print the command JSON, call nothing
    python scripts/discord_setup.py --guild 123...                  # also register instantly in one test server
    python scripts/discord_setup.py --endpoint-url https://aisloplivechat.com/api/integrations/discord/interactions
    python scripts/discord_setup.py --dry-run --app-url https://aisloplivechat.com   # print the OAuth2 redirect URL

The bot token is only needed here (bulk-overwrite commands, optionally set the Interactions Endpoint URL); the
server itself needs DISCORD_APP_ID and DISCORD_PUBLIC_KEY. The token is read from the environment and never
printed. Re-running is safe: global commands are replaced as a set.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import httpx  # noqa: E402

from app.discord import API_BASE, COMMANDS, invite_url  # noqa: E402

CALLBACK_PATH = "/api/integrations/discord/oauth/callback"  # app/discord_oauth.py


def redirect_help(app_url: str) -> None:
    """The one-click "Add to Discord" (easy setup) needs this exact redirect registered in the portal."""
    print("\nOne-click install (easy setup): in the Developer Portal -> OAuth2:")
    print("  1. Redirects -> Add Redirect ->  " + app_url.rstrip("/") + CALLBACK_PATH)
    print("  2. Client Secret -> Reset Secret -> put it in DISCORD_CLIENT_SECRET on the server (never in git),")
    print("     then restart. Without it, creators use the link-code flow instead.")


def call(method: str, path: str, token: str, body) -> httpx.Response:
    r = httpx.request(method, f"{API_BASE}{path}", json=body, timeout=20,
                      headers={"Authorization": f"Bot {token}", "User-Agent": "DiscordBot (https://aisloplivechat.com, 1.0)"})
    if r.status_code >= 400:
        # Discord's error body names the bad field; it never contains the token
        sys.exit(f"Discord API {method} failed: HTTP {r.status_code} {r.text[:500]}")
    return r


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="print the commands and invite link, call nothing")
    ap.add_argument("--guild", help="also register the commands in this server id (instant, for testing)")
    ap.add_argument("--endpoint-url", help="set the app's Interactions Endpoint URL (Discord PINGs it at once, "
                                           "so the server must already be deployed with DISCORD_PUBLIC_KEY)")
    ap.add_argument("--app-url", help="your site's public origin (default: APP_URL, or derived from --endpoint-url), "
                                      "used to print the OAuth2 redirect URL for the one-click install")
    args = ap.parse_args()

    app_id = os.environ.get("DISCORD_APP_ID", "").strip()
    token = os.environ.get("DISCORD_BOT_TOKEN", "").strip()
    app_url = (args.app_url or os.environ.get("APP_URL", "").strip()
               or (args.endpoint_url or "").split("/api/integrations/discord/interactions")[0]
               or "https://aisloplivechat.com")
    if args.dry_run:
        print(json.dumps(COMMANDS, indent=2, ensure_ascii=False))
        if app_id:
            print("\nInvite link:", invite_url(app_id))
        redirect_help(app_url)
        return
    if not app_id.isdigit() or not token:
        sys.exit("Set DISCORD_APP_ID (Application ID) and DISCORD_BOT_TOKEN (Bot -> Reset Token) first.")

    r = call("PUT", f"/applications/{app_id}/commands", token, COMMANDS)
    print(f"Registered {len(r.json())} global commands: " + ", ".join("/" + c["name"] for c in r.json()))
    if args.guild:
        if not args.guild.isdigit():
            sys.exit("--guild must be a numeric server id")
        r = call("PUT", f"/applications/{app_id}/guilds/{args.guild}/commands", token, COMMANDS)
        print(f"Registered {len(r.json())} commands in server {args.guild} (remove them later with an empty list).")
    if args.endpoint_url:
        if not args.endpoint_url.startswith("https://") or not args.endpoint_url.endswith(
                "/api/integrations/discord/interactions"):
            sys.exit("--endpoint-url must be https://<domain>/api/integrations/discord/interactions")
        call("PATCH", "/applications/@me", token, {"interactions_endpoint_url": args.endpoint_url})
        print("Interactions Endpoint URL set (Discord verified it with a signed PING).")

    print("\nAdd the app to a server (scope applications.commands only: no bot user, no permissions):")
    print("  " + invite_url(app_id))
    print("\nThen, in the creator's dashboard -> Integrations -> Discord: generate a link code and run")
    print("  /slop-link code:XXXX-XXXX   in that server (needs Manage Server).")
    redirect_help(app_url)


if __name__ == "__main__":
    main()
