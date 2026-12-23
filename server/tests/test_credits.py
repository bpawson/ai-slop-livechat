import pytest

from app import credits, db
from app.db import now


@pytest.fixture
def uid(env):
    db.init()
    with db.tx() as c:
        return c.execute("INSERT INTO users(email, created_at) VALUES('c@example.com', ?)", (now(),)).lastrowid


def remaining(gid):
    return db.one("SELECT remaining_s FROM grants WHERE id=?", (gid,))["remaining_s"]


def test_spend_order_plan_then_topup_then_free(uid):
    with db.tx() as c:
        free = credits.grant(c, uid, "free", 600, None, "f")
        topup = credits.grant(c, uid, "topup", 600, now() + 86400 * 365, "t")
        plan = credits.grant(c, uid, "plan", 300, now() + 86400 * 30, "p")
        credits.reserve(c, uid, 1000, "job1")
    assert remaining(plan) == 0
    assert remaining(topup) == 0  # 300 from plan, 600 from topup, 100 from free
    assert remaining(free) == 500


def test_soonest_expiring_first_within_kind(uid):
    with db.tx() as c:
        late = credits.grant(c, uid, "topup", 600, now() + 1000, "late")
        soon = credits.grant(c, uid, "topup", 600, now() + 100, "soon")
        credits.reserve(c, uid, 100, "j")
    assert remaining(soon) == 500 and remaining(late) == 600


def test_insufficient_is_atomic(uid):
    with db.tx() as c:
        g = credits.grant(c, uid, "free", 100, None, "f")
    with pytest.raises(credits.InsufficientCredits):
        with db.tx() as c:
            credits.reserve(c, uid, 101, "j")
    assert remaining(g) == 100
    assert db.one("SELECT COUNT(*) n FROM holds")["n"] == 0


def test_expired_and_revoked_grants_ignored(uid):
    with db.tx() as c:
        credits.grant(c, uid, "plan", 500, now() - 1, "old")
        g = credits.grant(c, uid, "topup", 500, None, "rev")
        c.execute("UPDATE grants SET revoked_at=? WHERE id=?", (now(), g))
        bal = credits.balance(c, uid)
    assert bal["total_s"] == 0


def test_settle_down_refunds_surplus(uid):
    with db.tx() as c:
        g = credits.grant(c, uid, "free", 600, None, "f")
        credits.reserve(c, uid, 300, "j")
        credits.settle(c, uid, "j", 200)
        assert credits.held(c, "j") == 200
    assert remaining(g) == 400


def test_settle_up_takes_more_or_raises(uid):
    with db.tx() as c:
        g = credits.grant(c, uid, "free", 600, None, "f")
        credits.reserve(c, uid, 300, "j")
        credits.settle(c, uid, "j", 500)
    assert remaining(g) == 100
    with pytest.raises(credits.InsufficientCredits):
        with db.tx() as c:
            credits.settle(c, uid, "j", 700)
    assert remaining(g) == 100


def test_release_returns_to_original_grants(uid):
    with db.tx() as c:
        plan = credits.grant(c, uid, "plan", 100, now() + 1000, "p")
        free = credits.grant(c, uid, "free", 600, None, "f")
        credits.reserve(c, uid, 300, "j")
    assert remaining(plan) == 0 and remaining(free) == 400
    with db.tx() as c:
        assert credits.release(c, "j") == 300
    assert remaining(plan) == 100 and remaining(free) == 600
    assert db.one("SELECT COUNT(*) n FROM holds")["n"] == 0
    # ledger nets to zero for the job
    assert db.one("SELECT SUM(delta_s) s FROM ledger WHERE job_id='j'")["s"] == 0


def test_generation_holds_are_separate(uid):
    with db.tx() as c:
        credits.grant(c, uid, "free", 600, None, "f")
        credits.reserve(c, uid, 300, "j")
        credits.reserve(c, uid, 60, "j", generation_id=7)
        credits.release(c, "j", 7)
        assert credits.held(c, "j") == 300 and credits.held(c, "j", 7) == 0


def test_grant_idempotent_on_source_ref(uid):
    with db.tx() as c:
        assert credits.grant(c, uid, "topup", 10, None, "same") is not None
        assert credits.grant(c, uid, "topup", 10, None, "same") is None


def test_costs():
    assert credits.cost_s(59.2) == 60
    from app import plans
    assert credits.extra_generation_cost_s(600) == round(600 * plans.EXTRA_GENERATION_FACTOR)
