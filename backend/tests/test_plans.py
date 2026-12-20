from app import plans as P
from app.models import Plan, User
from sqlalchemy import select


def _user(s, plan_key):
    plan = s.scalars(select(Plan).where(Plan.key == plan_key)).one()
    u = User(email=f"{plan_key}@test", plan_id=plan.id)
    s.add(u)
    s.commit()
    return u


def test_default_matrix(s):
    free, pro = _user(s, "free"), _user(s, "pro")
    assert not P.has_feature(s, free, "fair_value")
    assert P.has_feature(s, pro, "fair_value")
    assert P.feature_limit(s, free, "alert_price") == 3
    assert P.feature_limit(s, free, "alert_percent") == 0      # kapalı
    assert P.feature_limit(s, _user(s, "pro_plus"), "alert_price") is None  # sınırsız


def test_within_limit(s):
    free = _user(s, "free")
    assert P.within_limit(s, free, "alert_price", 2)
    assert not P.within_limit(s, free, "alert_price", 3)


def test_move_feature_up_and_down(s):
    free, pro, plus = _user(s, "free"), _user(s, "pro"), _user(s, "pro_plus")
    P.move_feature(s, "fair_value", "pro_plus")              # yukarı taşı
    assert not P.has_feature(s, pro, "fair_value") and P.has_feature(s, plus, "fair_value")
    P.move_feature(s, "alert_health", "free")                 # aşağı taşı: limit üst plandan gelir
    assert P.has_feature(s, free, "alert_health")
    assert P.feature_limit(s, free, "alert_health") is None


def test_set_cell_and_seed_keeps_admin_changes(s):
    free = _user(s, "free")
    P.set_plan_feature(s, "free", "alert_price", limit_value=7)
    P.seed_plans(s)                                           # yeniden tohumlama ezmez
    assert P.feature_limit(s, free, "alert_price") == 7
    P.set_plan_feature(s, "free", "alert_price", enabled=False)
    assert P.feature_limit(s, free, "alert_price") == 0


def test_matrix_shape(s):
    m = P.matrix(s)
    assert [p["key"] for p in m["plans"]] == ["free", "pro", "pro_plus"]
    alerts = [f for f in m["features"] if f["category"] == "alarm"]
    assert len(alerts) == 6 and all(set(f["plans"]) == {"free", "pro", "pro_plus"} for f in alerts)
