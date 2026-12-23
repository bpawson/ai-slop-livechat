"""The legal pages, filled in with the owner's details.

server/legal/*.md is the only copy of the Terms, Privacy and Refunds words; the site build renders them into
/legal/<doc>/. Everything that depends on who runs the site is a {{token}} in that text, and the server fills the
tokens in when it serves the page, from the owner's settings (config.py: LEGAL_NAME, LEGAL_COUNTRY, LEGAL_STATE,
LEGAL_BUSINESS_NUMBER, LEGAL_ADDRESS, APP_URL for the support address, STRIPE_MANAGED_PAYMENTS for who sells the
packs, BACKUP_S3_* for where the backups go). So the owner edits no file: a production server refuses to start
while a required setting is missing (config.Settings.missing_for_launch, checked in main.lifespan), and the image
build stops if the text itself has a blank or a token nobody fills (scripts/check_legal.py, blanks() below).

Australia and New Zealand are both supported: each has its own consumer law, privacy law and regulator below.
"""
from __future__ import annotations

import html
import re
from pathlib import Path
from urllib.parse import urlsplit

from . import config

LEGAL_DIR = config.SERVER_DIR / "legal"
DOCS = ("terms", "privacy", "refunds")

# The markdown renderer percent-encodes braces inside a link's address, so a token can arrive either way.
_TOKEN = re.compile(r"(?:\{\{|%7B%7B)(\w+)(?:\}\}|%7D%7D)", re.I)
_CODE = re.compile(r"`[^`\n]*`")
# a [bracketed] run on one line that isn't markdown link syntax: [text](url), [text][ref] or a [ref]: url line
_BLANK = re.compile(r"(?<!\])\[([^\[\]\n]{1,80})\](?![(\[:])")
_REVIEW = re.compile(r"\[\s*LAWYER REVIEW\b", re.I)

LAWS = {
    "AU": {
        "country": "Australia",
        "consumer_law": "the Australian Consumer Law",
        "serious_failure": "a major failure",
        "regulator": "the Office of the Australian Information Commissioner (oaic.gov.au)",
        "overseas_safeguard": "consistently with the Australian Privacy Principles",
        "business_use": "",
        "number": "ABN",
    },
    "NZ": {
        "country": "New Zealand",
        "consumer_law": "the Consumer Guarantees Act 1993 and the Fair Trading Act 1986",
        "serious_failure": "a failure of a substantial character",
        "regulator": "the Office of the Privacy Commissioner (privacy.org.nz)",
        "overseas_safeguard": "with safeguards comparable to those in New Zealand's Privacy Act 2020",
        # CGA s 43: a business buyer can agree it doesn't apply, in writing (these Terms)
        "business_use": "If you use the Service for the purposes of a business, the Consumer Guarantees Act 1993 "
                        "does not apply, to the extent the law allows.",
        "number": "NZBN",
    },
}
# Who sells the packs: Stripe's merchant of record service (Link) with Managed Payments, else the owner.
SELLER = {
    True: {
        "sold_by": "Payments are processed by Stripe, and purchases are sold through Link, Stripe's merchant of "
                   "record service, which also handles tax, receipts and payment support.",
        "refund_route": "Payments are processed by Stripe, and purchases are sold through Link, Stripe's merchant "
                        "of record service; refunds go back to the original payment method and usually arrive in 5 "
                        "to 10 business days. You can also ask Link support for help with a payment.",
        "payment_handlers": "Stripe and Link handle",
        "payment_processors": "<strong>Stripe</strong> (processes payments) and <strong>Link</strong> (Stripe's "
                              "merchant of record service, which sells the packs): payment processing, tax, receipts, "
                              "payment support.",
    },
    False: {
        "sold_by": "We sell the packs ourselves. Payments are processed by Stripe, and we never see your card "
                   "number.",
        "refund_route": "Payments are processed by Stripe; refunds go back to the original payment method and "
                        "usually arrive in 5 to 10 business days.",
        "payment_handlers": "Stripe handles",
        "payment_processors": "<strong>Stripe</strong>: payment processing and receipts.",
    },
}
KNOWN = frozenset({"owner", "based", "support_email", "governing_law", "offsite_backups", "backup_security",
                   *LAWS["AU"], *SELLER[True]}) - {"number"}


def _backup_host(endpoint: str) -> str:
    host = (urlsplit(endpoint).hostname or "").lower()
    for part, name in ((".r2.cloudflarestorage.com", "Cloudflare R2 (USA)"), ("backblazeb2.com", "Backblaze B2"),
                       ("amazonaws.com", "Amazon S3 (AWS)")):
        if host.endswith(part):
            return name
    return host or "an S3-compatible storage service"


def _number(country: str, digits: str) -> str:
    if country == "AU" and len(digits) == 11:
        return f"ABN {digits[:2]} {digits[2:5]} {digits[5:8]} {digits[8:]}"
    return f"{LAWS.get(country, LAWS['AU'])['number']} {digits}"


def values(s: config.Settings | None = None) -> dict[str, str]:
    """Every token's text, as HTML (anything the owner typed is escaped). A setting still missing (only possible
    on a dev server: production refuses to start) shows as its variable's name, so it is plain what's left."""
    s = s or config.get()
    e = lambda v: html.escape(v, quote=True)  # noqa: E731
    unset = lambda var: f"[{var} not set]"  # noqa: E731
    country = s.legal_country
    law = LAWS.get(country, LAWS["AU"])
    if country == "NZ":
        where, governing = "New Zealand", "the laws of New Zealand, and the courts of New Zealand can hear any " \
                                          "dispute about them"
    else:
        state = e(s.legal_state) if s.legal_state else unset("LEGAL_STATE")
        where = f"{state}, Australia"
        governing = (f"the laws of {state}, Australia, and the courts of {state} (and the federal courts of "
                     "Australia) can hear any dispute about them")
    name = e(s.legal_name) if s.legal_name else unset("LEGAL_NAME")
    number = f" ({_number(country, s.legal_business_number)})" if s.legal_business_number else ""
    offsite = _backup_host(s.backup_s3_endpoint) if s.backup_s3_enabled else ""
    out = {
        **{k: v for k, v in law.items() if k != "number"},
        **SELLER[bool(s.stripe_managed_payments)],
        "owner": name + number,
        "based": e(s.legal_address) if s.legal_address else f"based in {where}",
        "support_email": e(s.support_email),
        "governing_law": governing,
        "offsite_backups": (f" <strong>{e(offsite)}</strong>: an off-site copy of the nightly database backups, "
                            "encrypted at rest." if offsite else ""),
        "backup_security": ", with an off-site copy encrypted at rest" if offsite else "",
    }
    if not country:
        out["country"] = unset("LEGAL_COUNTRY")
    return out


def fill(text: str, s: config.Settings | None = None) -> str:
    """The page with every {{token}} written out (an unknown one is left as it is: blanks() keeps the text clean)."""
    v = values(s)
    return _TOKEN.sub(lambda m: v.get(m.group(1).lower(), m.group(0)), text)


def page(web_dir: Path, doc: str) -> str | None:
    """The built /legal/<doc>/ page, filled in (None when the site has no such page)."""
    p = web_dir / "legal" / doc / "index.html"
    try:
        return fill(p.read_text(encoding="utf-8"))
    except OSError:
        return None


def blanks(legal_dir: Path | None = None) -> list[str]:
    """Anything in the text that nobody would fill: a [BLANK] to type over, a note for a lawyer, or a {{token}}
    values() doesn't know, as "terms.md:5 [DATE]". Empty = the text is ready (tests and the image build check it)."""
    out: list[str] = []
    for p in sorted((legal_dir or LEGAL_DIR).glob("*.md")):
        for n, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
            text = _CODE.sub("", line)
            if _REVIEW.search(text):
                out.append(f"{p.name}:{n} [LAWYER REVIEW ...]")
                continue
            out += [f"{p.name}:{n} [{m.group(1)}]" for m in _BLANK.finditer(text)]
            out += [f"{p.name}:{n} {{{{{m.group(1)}}}}}" for m in _TOKEN.finditer(text) if m.group(1).lower() not in KNOWN]
    return out
