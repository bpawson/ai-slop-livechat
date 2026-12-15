# What a pack costs to serve, and what's left

The short answer: **every pack makes money in every case below, the worst included.** The one losing case there
was (a Small pack or a Pack bought through an invite link, at the worst AI price, every bonus minute used) is
gone: the invite bonus is now 30 minutes for the inviter and 15 for the new buyer (it was 60 and 30).

![What's left of each pack](margins.png)

`cost.py` makes every number here from `server/app/plans.py` (the packs as sold) and `server/app/referrals.py`
(the invite bonus); `cost.py --png` redraws the picture. Re-run both after any price, pack or fee change.

## Per pack, every minute used

| Pack | Buyer pays | Normal: Stripe | Normal: AI | **Normal: left** | Worst: Stripe | Worst: AI | **Worst: left** |
|---|---|---|---|---|---|---|---|
| Small pack, 60 min | $5 | $0.62 | $1.08 | **$3.30 (66%)** | $0.69 | $2.40 | **$1.91 (38%)** |
| Pack, 150 min | $10 | $0.94 | $2.70 | **$6.36 (64%)** | $1.19 | $6.00 | **$2.81 (28%)** |
| Big pack, 450 min | $25 | $1.90 | $8.10 | **$15.00 (60%)** | $2.67 | $18.00 | **$4.33 (17%)** |

- **Normal:** a US Stripe account, a US card, the AI at $0.018 a video-minute.
- **Worst:** an Australian Stripe account, an overseas card, paid out in A$, 10% tax on top (fees are charged
  on the tax too), and the AI at $0.040 a minute: the cost alarm's level, about twice what it measures today.
- "Every minute used" is the worst case for the AI: minutes nobody uses cost nothing, and packs never expire,
  so some never get used.

Through an invite link (the 30 + 15 bonus minutes, all used, on top):

| Pack | Worst: left | Was, with 60 + 30 |
|---|---|---|
| Small pack | **$0.11** | -$1.69 |
| Pack | **$1.01** | -$0.79 |
| Big pack | **$2.53** | $0.73 |

## The inputs

**The AI, per charged video-minute** (`server/app/ops.py`, measured 2026-11-03 on the 5-minute fixture):
analysis $0.010 (transcription $0.006, frames $0.0037, story $0.0005) plus each crowd $0.0043 to $0.0054. One
crowd $0.0155, both included crowds $0.020 to $0.021. Normal here is $0.018, the middle. Economy mode (the owner
panel's switch, or `ECONOMY=auto`) brings it to about $0.013.

**Extra crowds** (`EXTRA_GENERATION_FACTOR` 0.25): a third or fourth crowd charges a quarter of the video's
minutes and costs about $0.0054 per video-minute, which is $0.0216 per minute charged. So a heavy restyler costs
the same per minute as anyone else: extra crowds can't make a pack lose money. Fixes and edits that call the AI
cost no minutes, but they're inside the measured rate: the cost alarm divides all AI spend by the minutes used.

**Stripe's fee** (read 2026-11-12 on stripe.com/us/pricing and stripe.com/au/pricing; Managed Payments on
support.stripe.com/questions/managed-payments-pricing). Managed Payments adds 3.5% of the whole sale, tax
included, on top of the card fee. On the $10 Pack:

| Where the Stripe account is | Card | Card fee | + Managed Payments 3.5% | Total on $10 |
|---|---|---|---|---|
| US | US card | 2.9% + 30c | 35c | **$0.94** |
| US | overseas card | 4.4% + 30c | 35c | **$1.09** |
| Australia | Australian card | 1.65% + A$0.30 (GST included) | 35c | **$0.71** |
| Australia | overseas card, paid out in A$ | 3.5% + A$0.30, + 2% conversion | 35c | **$1.09** |
| New Zealand | NZ card | 2.65% + NZ$0.30 | none (not offered in NZ) | **$0.44** |
| New Zealand | overseas card, paid out in NZ$ | 3.5% + NZ$0.30, + 2% conversion | none (not offered in NZ) | **$0.72** |

The account's country isn't decided yet, so the table has all three. A$0.30 is taken as US$0.20 and
NZ$0.30 as US$0.17 (check the day's rate; stripe.com/nz/pricing read 2026-11-12). Most buyers of an Australian seller pricing in US dollars will be overseas, so for Australia the last
row is the one to expect. With Adaptive Pricing (on by default with Managed Payments) a buyer can pay in their own
currency, and Stripe charges the conversion to the buyer, not to the seller. A dispute costs $15 (US) or A$25 (Australia)
whatever the outcome; Managed Payments answers disputes for the seller.

**Who sells it:** with Managed Payments on (`STRIPE_MANAGED_PAYMENTS=1`, the default for an Australian or US
owner), packs are sold through Link, Stripe's merchant of record service: Stripe works out, collects and pays the
sales tax, VAT and GST in 80+ countries, sends the receipts and handles payment support. That's what the 3.5%
buys, and it's why Paddle or Lemon Squeezy aren't needed.

**New Zealand is not a Managed Payments country.** Stripe's list of business locations (docs.stripe.com/payments/
managed-payments/eligibility, read 2026-11-12) has Australia, Hong Kong, Japan and Singapore in Asia Pacific, the
US, Canada and most of Europe, and not New Zealand. So with `LEGAL_COUNTRY=NZ` the server defaults to
`STRIPE_MANAGED_PAYMENTS=0`, and exactly this changes:
- **He is the seller.** Plain Stripe Checkout; the legal pages say "We sell the packs ourselves" instead of "sold
  through Link" (the server writes the right words from the setting: nothing to edit). Disputes and payment
  support are the owner's, and Stripe can't refund on the owner's behalf.
- **The fee is lower:** no 3.5%, so $0.44 to $0.72 on the $10 Pack (table above). Every pack keeps more.
- **Tax is the owner's job.** NZ GST: the owner must register with Inland Revenue once sales pass NZ$60,000 in any 12 months
  (or are expected to); exports to buyers overseas are zero-rated but still count toward the NZ$60,000. Registered,
  the owner adds 15% GST for buyers in New Zealand. Selling to buyers overseas can also bring their taxes: the EU and UK
  charge VAT on digital services sold to their consumers from the first sale (no threshold for a seller outside
  them), Australia from A$75,000 a year. Stripe Tax (0.5% a sale where the owner is registered) can work out and add the
  tax; registering and filing stay the owner's. This is the part worth an accountant's hour before the first sale.
- Or the owner uses a merchant of record that takes New Zealand sellers (Paddle, for example) later; nothing here is
  built for one.

**Hosting** (railway.com/pricing): Hobby $5 a month or Pro $20, each including that much usage; then RAM $10 per
GB a month, CPU $20 per vCPU a month, disk $0.15 per GB, traffic out $0.05 per GB. Billed for what runs, so a
quiet server is about $5 to $15 a month and a busy one about $30. It's a fixed cost, not per pack: **5 Packs a
month cover a $30 server** at the normal margin, 11 at the worst.

**The free 10 minutes** every new account gets once: $0.18 if all used ($0.40 at the worst AI price). One Pack's
normal margin pays for 35 free accounts that use everything; at the worst, 7. They come once per real inbox
(Gmail dots and +tags count as one), throwaway email addresses can't sign up at all, and at most 5 new accounts per network
a week (`FREE_GRANTS_PER_IP_WEEK`). They're spent before a pack's minutes, so a buyer never pays for them.

## Refunds and abuse

- **A refund only gives back the unused part.** The Refund Policy: unused minutes within 30 days, used ones
  not. Stripe keeps its fee on a refund, so refunding a pack 50 minutes into its 150 leaves the seller $3.33 of the
  $10, less the $0.94 fee and $0.90 of AI: **+$1.49**. Refunding an untouched pack costs the seller the fee only.
- **Stripe can refund by itself** within 60 days if a buyer goes to Link support and the seller doesn't answer in 48
  hours. The server takes the pack's unused minutes back the moment Stripe says so, whoever pressed refund.
- **A chargeback after using everything** is the real loss: the price back, the dispute fee and the AI already
  spent. On a Big pack: the $25 goes back, and the seller is out the $15 dispute fee (US), $8.10 of AI and the $1.90
  fee: **about -$25**. The server stops the rest of that pack the moment the dispute opens; the owner bans the
  account. Stripe's fraud checks (included in Managed Payments) catch most stolen cards first.
- **Free-minute farming:** each farmed account costs $0.18 to $0.40, and only if it uses all 10. A farmer is
  limited by real inboxes and networks (above). The ceiling is the daily AI budget: free chats pause at 60% of
  `DAILY_SPEND_CAP_USD` ($15 of the $25 default) and paid ones keep going; `PAUSE_FREE` stops free by hand.
- **Minutes can't be spent twice:** the free and pack minutes come out under one database lock, so two chats
  started at once can't both use the same minute (tested with 20 at once). A webhook sent twice, or the two
  "paid" events Stripe sends for one checkout, credit a pack once. The pack credited is the one whose price was
  really paid, not just the one the checkout was labelled with.

## Can any pack lose money? Not in any case above

It could, before: a Small pack or a Pack bought through an invite link, at the worst AI price, with every bonus
minute used, lost $1.69 and $0.79, because the invite handed out 90 bonus minutes (60 to the inviter, 30 to the
new buyer), 150% of a Small pack. The bonus is now **30 for the inviter and 15 for the new buyer** (the defaults
of `REFERRAL_REFERRER_MIN` and `REFERRAL_REFEREE_MIN` in `server/app/referrals.py`, and Help and the demo say the
same through `site/src/content/offer.json`). Every pack now makes money in every case: Small pack +$0.11, Pack
+$1.01, Big pack +$2.53 at the worst.

**Raising it again** is two Railway variables, no code: `REFERRAL_REFERRER_MIN` and `REFERRAL_REFEREE_MIN`. Then
change `inviterBonus` and `inviteeBonus` in `site/src/content/offer.json` so Help says the same (the site's test
holds them to the server's defaults, so change the defaults in `referrals.py` too if the new numbers are for good).
At today's AI price ($0.018 a minute) the old 60 + 30 still left $1.68 on a Small pack; it only lost money near the
cost alarm's price.

## What the owner panel shows

The Admin face's money numbers are the packs: packs sold in 30 days by size, buyers, revenue (each pack at its
price times the part not refunded), Stripe's fee (US card + Managed Payments, an estimate), and what's left after
Stripe and the AI. The cost alarm's email and the "margin at full use" card show each pack after Stripe's fee at
the measured AI rate, so a price rise at OpenAI shows up as a smaller yellow number before it becomes a loss.
The Big pack is the first to go: it breaks even at $0.051 a minute, the Pack at $0.060, the Small pack at $0.073.
