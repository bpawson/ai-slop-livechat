-- Applied on every startup; every statement is idempotent.
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    plan TEXT NOT NULL DEFAULT 'free',
    stripe_customer_id TEXT UNIQUE,
    stripe_subscription_id TEXT,
    subscription_status TEXT,
    current_period_end INTEGER,
    banned INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS magic_tokens (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    next TEXT,
    ip TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT,
    user_agent TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- Credit buckets, in video-seconds.
CREATE TABLE IF NOT EXISTS grants (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,              -- free | plan | topup | admin
    amount_s INTEGER NOT NULL,
    remaining_s INTEGER NOT NULL,
    expires_at INTEGER,              -- NULL = never
    source_ref TEXT UNIQUE,          -- e.g. invoice id, checkout session id
    payment_ref TEXT,                -- payment intent (for refunds)
    plan TEXT,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS grants_user ON grants(user_id);

-- Credits currently held by a job (generation_id NULL) or by an extra generation.
CREATE TABLE IF NOT EXISTS holds (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    job_id TEXT NOT NULL,
    generation_id INTEGER,
    grant_id INTEGER NOT NULL REFERENCES grants(id),
    amount_s INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS holds_job ON holds(job_id);

-- Append-only audit trail of every credit movement.
CREATE TABLE IF NOT EXISTS ledger (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    grant_id INTEGER,
    job_id TEXT,
    generation_id INTEGER,
    delta_s INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, created_at);

CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL,            -- created | queued | analyzing | ready | failed | expired | purged
    stage TEXT,
    progress REAL NOT NULL DEFAULT 0,
    error TEXT,
    declared_s REAL NOT NULL,
    measured_s REAL,
    interval REAL NOT NULL,
    context TEXT NOT NULL,
    has_audio INTEGER NOT NULL DEFAULT 1,
    audio_format TEXT,
    width INTEGER,
    height INTEGER,
    title TEXT,
    settings_json TEXT NOT NULL DEFAULT '{}',
    segment_s REAL NOT NULL,
    n_segments INTEGER NOT NULL,
    expected_frames INTEGER NOT NULL,
    max_total_bytes INTEGER NOT NULL,
    uploaded_bytes INTEGER NOT NULL DEFAULT 0,
    priority INTEGER NOT NULL DEFAULT 1,
    api_usd REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    analyzed_at INTEGER,
    finished_at INTEGER,
    media_purged_at INTEGER,
    purged_at INTEGER
);
CREATE INDEX IF NOT EXISTS jobs_user ON jobs(user_id, created_at);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status);

CREATE TABLE IF NOT EXISTS audio_segments (
    job_id TEXT NOT NULL,
    seg INTEGER NOT NULL,
    filename TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    duration_s REAL NOT NULL,
    PRIMARY KEY (job_id, seg)
);

CREATE TABLE IF NOT EXISTS frames (
    job_id TEXT NOT NULL,
    t REAL NOT NULL,
    bytes INTEGER NOT NULL,
    PRIMARY KEY (job_id, t)
);

CREATE TABLE IF NOT EXISTS generations (
    id INTEGER PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    user_id INTEGER NOT NULL,
    n INTEGER NOT NULL,              -- 1-based per job
    style TEXT NOT NULL,             -- preset name or custom:<id>
    custom_style_id INTEGER,
    custom_style_json TEXT,          -- snapshot so later edits don't change a queued run
    settings_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,            -- queued | running | done | failed
    error TEXT,
    charged_s INTEGER NOT NULL DEFAULT 0,
    api_usd REAL NOT NULL DEFAULT 0,
    message_count INTEGER,
    created_at INTEGER NOT NULL,
    finished_at INTEGER,
    UNIQUE (job_id, n)
);
CREATE INDEX IF NOT EXISTS generations_job ON generations(job_id);

CREATE TABLE IF NOT EXISTS custom_styles (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    base TEXT NOT NULL,
    label TEXT NOT NULL,
    voice TEXT NOT NULL,
    rules_json TEXT NOT NULL DEFAULT '[]',
    filler_json TEXT NOT NULL DEFAULT '[]',
    accent TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS custom_styles_user ON custom_styles(user_id);

CREATE TABLE IF NOT EXISTS stripe_events (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS spend_daily (
    day TEXT PRIMARY KEY,            -- UTC YYYY-MM-DD
    usd REAL NOT NULL DEFAULT 0
);

-- Runtime switches the admin can flip without a restart (env vars still win when set).
CREATE TABLE IF NOT EXISTS flags (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- ---------- community drop box ----------
CREATE TABLE IF NOT EXISTS creator_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    avatar_url TEXT,
    avatar_color TEXT,
    dropbox_open INTEGER NOT NULL DEFAULT 0,
    show_comments INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    open INTEGER NOT NULL DEFAULT 1,     -- accepting comments
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS posts_user ON posts(user_id);

-- Viewer comments: no viewer accounts, no emails; the IP is stored only as a keyed hash.
CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),   -- the creator
    post_id INTEGER,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',          -- pending | approved | rejected
    ip_hash TEXT,
    created_at INTEGER NOT NULL,
    decided_at INTEGER,
    used_at INTEGER,
    used_in_job TEXT
);
CREATE INDEX IF NOT EXISTS comments_user_status ON comments(user_id, status);
CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id);

CREATE TABLE IF NOT EXISTS used_challenges (
    sig TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
);

-- Handles given up by a creator: nobody else may take a look-alike for a while (anti-impersonation).
CREATE TABLE IF NOT EXISTS released_handles (
    key TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    released_at INTEGER NOT NULL
);

-- One free-minutes grant per real inbox (canonical email: case, +tags, gmail dots) - see auth.free_key().
CREATE TABLE IF NOT EXISTS free_claims (
    key TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    ip_hash TEXT,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS free_claims_ip ON free_claims(ip_hash, created_at);

-- ---------- community integrations (Discord, YouTube import, paste, webhook) ----------
-- comments.source / author_hash / likes / ext_hash are added by db.COLUMNS.

-- One Discord server <-> one creator. guild_id is a server id (not personal data); the person who linked it is
-- kept only as a keyed hash.
CREATE TABLE IF NOT EXISTS discord_links (
    guild_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
    label TEXT,                          -- shown in the dashboard (creator-editable)
    channel_id TEXT,                     -- channel /slop-link (or /slop-channel) was run in
    channel_name TEXT,
    restrict_channel INTEGER NOT NULL DEFAULT 0,
    linked_by_hash TEXT,
    created_at INTEGER NOT NULL
);

-- One-time codes that link a Discord server to a creator account (hashed, 10 min, single use).
CREATE TABLE IF NOT EXISTS link_codes (
    code_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                  -- discord
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
);
CREATE INDEX IF NOT EXISTS link_codes_user ON link_codes(user_id);

-- Per-creator "connect anything" webhook secret (only its hash is stored).
CREATE TABLE IF NOT EXISTS webhook_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE,
    hint TEXT NOT NULL,                  -- last 4 characters, to tell tokens apart in the dashboard
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
);

-- Dedupe for imports: keyed hashes of external ids (YouTube comment ids, webhook item ids) per creator.
CREATE TABLE IF NOT EXISTS ext_seen (
    user_id INTEGER NOT NULL,
    h TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, h)
);

-- Authors a creator has blocked (keyed hash of a Discord user id / YouTube channel id).
CREATE TABLE IF NOT EXISTS author_bans (
    user_id INTEGER NOT NULL,
    author_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, author_hash)
);

-- YouTube Data API units spent per quota day (the quota resets at midnight Pacific time).
CREATE TABLE IF NOT EXISTS youtube_quota (
    day TEXT PRIMARY KEY,
    units INTEGER NOT NULL DEFAULT 0
);

-- ---------- watch-with-chat pages (/w/{slug}, see watch.py) ----------
-- chat_json is a trimmed copy of the generation's chat, so a page outlives the 30-day job retention.
CREATE TABLE IF NOT EXISTS published_pages (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    job_id TEXT NOT NULL,
    generation INTEGER NOT NULL,
    youtube_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    offset_s REAL NOT NULL DEFAULT 0,      -- YouTube time where chat t=0 is
    overlay_json TEXT NOT NULL DEFAULT '{}',
    layout TEXT NOT NULL DEFAULT 'side',   -- side | overlay
    chat_json TEXT NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS published_pages_user ON published_pages(user_id);

-- ---------- your saved chat looks (Make, step 3: Your looks; see looks.py) ----------
-- A look by name (case aside, one per name), at most looks.MAX_LOOKS per account. overlay_json holds only the
-- known look settings, cleaned like a watch page's (watch.clean_overlay). Deleted with the account.
CREATE TABLE IF NOT EXISTS looks (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,                -- the name in lower case: one look per name
    overlay_json TEXT NOT NULL,
    saved_at INTEGER NOT NULL,             -- newest first
    UNIQUE(user_id, name_key)
);

-- ---------- referrals (see referrals.py) ----------
CREATE TABLE IF NOT EXISTS referral_codes (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    code TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
);

-- A magic link requested by a browser carrying ?ref: the sign-up may happen on another device. Kept <= 1 day.
CREATE TABLE IF NOT EXISTS referral_pending (
    token_hash TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS referrals (
    id INTEGER PRIMARY KEY,
    referrer_id INTEGER NOT NULL,
    referee_id INTEGER NOT NULL UNIQUE,
    code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',   -- pending | rewarded | blocked | revoked
    reason TEXT,                              -- same_inbox | referrer_monthly_cap | purchase_refunded | ...
    created_at INTEGER NOT NULL,
    rewarded_at INTEGER,
    purchase_grant_id INTEGER,                -- the referee's first paid purchase
    referrer_grant_id INTEGER,
    referee_grant_id INTEGER
);
CREATE INDEX IF NOT EXISTS referrals_referrer ON referrals(referrer_id, rewarded_at);
CREATE INDEX IF NOT EXISTS referrals_purchase ON referrals(purchase_grant_id);

-- ---------- soft launch + running unattended (waitlist.py, alerts.py, backup.py) ----------
-- People who asked to hear when new accounts open (SIGNUPS=invite|closed): the normalised email and when, nothing
-- else. Removed when that person signs up, deletes their account, or after 12 months (worker.janitor_pass).
CREATE TABLE IF NOT EXISTS waitlist (
    email TEXT PRIMARY KEY COLLATE NOCASE,
    created_at INTEGER NOT NULL
);

-- Owner alerts: at most one email per kind per hour; repeats inside the hour are counted into the next one.
CREATE TABLE IF NOT EXISTS alert_state (
    kind TEXT PRIMARY KEY,
    last_sent_at INTEGER,
    suppressed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS alert_log (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    subject TEXT NOT NULL,
    delivery TEXT NOT NULL,              -- email | console | failed | no_recipients
    repeats INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS alert_log_at ON alert_log(created_at);
