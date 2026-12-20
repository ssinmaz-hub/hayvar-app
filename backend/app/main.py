"""HTTP API.  Çalıştırma:  uvicorn app.main:app --reload

Test ortamında kullanıcı, `X-User-Id` başlığıyla seçilir (giriş sistemi Adım 5'te gelecek).
Başlık yoksa varsayılan plan (Ücretsiz) uygulanır. Yönetici uçları `X-Admin-Token` ister.
"""
from contextlib import asynccontextmanager
from datetime import date

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import plans as P
from . import valuation as V
from . import analysis as A
from . import analysts as AN
from .config import ADMIN_TOKEN, CORS_ORIGINS
from .db import SessionLocal, get_session, init_db
from .data.kap import load_cache
from .dividends import dividend_list
from .ingest import ensure_prices, fx_table
from .models import AnalystConsensus, FinancialFact, FxRate, Plan, PriceBar, Security, User


@asynccontextmanager
async def lifespan(_app):
    init_db()
    with SessionLocal() as s:
        P.seed_plans(s)
    yield


app = FastAPI(title="Hayvar API", version="0.1.0", lifespan=lifespan)
# Yalnızca okuma uçları tarayıcıdan çağrılır; kimlik bilgisi (çerez) taşınmaz.
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["GET"],
                   allow_headers=["Accept", "X-User-Id"])


# ---------------------------------------------------------------- kullanıcı / yetki
class _Anon:
    """Giriş yapmamış ziyaretçi: varsayılan planın yetkileri."""
    def __init__(self, plan_id: int):
        self.id, self.plan_id, self.is_admin = None, plan_id, False


def current_user(s: Session = Depends(get_session), x_user_id: int | None = Header(None)):
    if x_user_id is not None:
        u = s.get(User, x_user_id)
        if not u:
            raise HTTPException(401, "Kullanıcı bulunamadı")
        return u
    plan = s.scalars(select(Plan).where(Plan.is_default)).first()
    return _Anon(plan.id)


def require_feature(key: str):
    def dep(s: Session = Depends(get_session), user=Depends(current_user)):
        if not P.has_feature(s, user, key):
            raise HTTPException(403, {"error": "plan_required", "feature": key,
                                      "message": "Bu özellik planınızda yok"})
        return user
    return dep


def require_admin(x_admin_token: str | None = Header(None)):
    if x_admin_token != ADMIN_TOKEN:
        raise HTTPException(401, "Yönetici anahtarı gerekli")


# ---------------------------------------------------------------- piyasa verisi
@app.get("/api/health")
def health(s: Session = Depends(get_session)):
    return {"ok": True, "securities": s.scalar(select(func.count(Security.id))),
            "with_prices": s.scalar(select(func.count(Security.id)).where(Security.last_price.is_not(None)))}


def _security_out(x: Security) -> dict:
    mcap = x.last_price * x.shares_outstanding if x.last_price and x.shares_outstanding else None
    return {"symbol": x.symbol, "name": x.name, "market": x.market, "exchange": x.exchange,
            "price": x.last_price, "price_date": x.last_price_date, "price_currency": x.price_currency,
            "reporting_currency": x.reporting_currency, "shares_outstanding": x.shares_outstanding,
            "market_cap": mcap, "notes": [n for n in (x.data_notes or "").split("\n") if n]}


@app.get("/api/securities")
def list_securities(market: str | None = None, q: str | None = None, with_data: bool = True,
                    limit: int = Query(50, le=500), s: Session = Depends(get_session)):
    stmt = select(Security).where(Security.is_active)
    if market:
        stmt = stmt.where(Security.market == market.upper())
    if q:
        stmt = stmt.where(or_(Security.symbol.ilike(f"{q}%"), Security.name.ilike(f"%{q}%")))
    if with_data:
        stmt = stmt.where(Security.last_price.is_not(None))
    return [_security_out(x) for x in s.scalars(stmt.order_by(Security.symbol).limit(limit))]


def _get_security(s: Session, symbol: str) -> Security:
    x = s.scalars(select(Security).where(Security.symbol == symbol.upper())).one_or_none()
    if not x:
        raise HTTPException(404, "Hisse bulunamadı")
    return x


def _get_priced(s: Session, symbol: str) -> Security:
    """Fiyatı istek üzerine yükleyerek (sembol dizinindeki her ABD hisse/ETF ve BIST kodu)."""
    x = ensure_prices(s, symbol)
    if x is None:
        raise HTTPException(404, "Hisse bulunamadı")
    return x


@app.get("/api/securities/{symbol}")
def get_security(symbol: str, s: Session = Depends(get_session)):
    return _security_out(_get_priced(s, symbol))


@app.get("/api/securities/{symbol}/prices")
def get_prices(symbol: str, start: date | None = None, s: Session = Depends(get_session),
               _user=Depends(require_feature("prices"))):
    x = _get_priced(s, symbol)
    stmt = select(PriceBar).where(PriceBar.security_id == x.id)
    if start:
        stmt = stmt.where(PriceBar.day >= start)
    return [{"day": b.day, "open": b.open, "high": b.high, "low": b.low, "close": b.close,
             "adj_close": b.adj_close, "volume": b.volume}
            for b in s.scalars(stmt.order_by(PriceBar.day))]


@app.get("/api/securities/{symbol}/financials")
def get_financials(symbol: str, currency: str = Query("original", pattern="^(original|USD|TRY)$"),
                   s: Session = Depends(get_session), user=Depends(current_user)):
    """Yıllara göre tablo. Kaç yıl görüleceği planın `history_years` limitine bağlıdır."""
    x = _get_security(s, symbol)
    facts = list(s.scalars(select(FinancialFact).where(FinancialFact.security_id == x.id,
                                                      ~FinancialFact.metric.startswith("q_"))))
    years = sorted({f.fiscal_year for f in facts}, reverse=True)
    limit = P.feature_limit(s, user, "history_years")
    visible = years if limit is None else years[:limit]
    table: dict[int, dict] = {y: {} for y in visible}
    flags = []
    for f in facts:
        if f.fiscal_year not in table:
            continue
        v = {"original": f.value, "USD": f.value_usd, "TRY": f.value_try}[currency]
        if f.currency is None:  # adet kalemleri çevrilmez
            v = f.value
        table[f.fiscal_year][f.metric] = v
        if f.quality_flag:
            flags.append({"year": f.fiscal_year, "metric": f.metric, "flag": f.quality_flag})
    return {"symbol": x.symbol,
            "currency": x.reporting_currency if currency == "original" else currency,
            "years": visible, "hidden_years": len(years) - len(visible),
            "rows": table, "quality_flags": flags}


@app.get("/api/securities/{symbol}/valuation")
def get_valuation(symbol: str, s: Session = Depends(get_session), user=Depends(require_feature("multiples"))):
    """Çarpanlar: her biri formül, girdi, kaynak ve durumla. Geçmiş çarpanlar plana bağlıdır."""
    x = _get_security(s, symbol)
    inp = V.load_inputs(s, x, fx_table(s))
    if inp is None:
        raise HTTPException(404, "Fiyat verisi yok")
    show_history = P.has_feature(s, user, "multiples_history")
    out = V.compute(inp, history_years=P.feature_limit(s, user, "history_years") if show_history else 0)
    if not show_history:
        out["history"], out["medians"] = [], {}
        out["locked"] = ["multiples_history"]
    out["name"], out["market"] = x.name, x.market
    out["data_notes"] = [n for n in (x.data_notes or "").split("\n") if n]
    return out


def _inputs(s: Session, symbol: str):
    x = _get_security(s, symbol)
    inp = V.load_inputs(s, x, fx_table(s))
    if inp is None:
        raise HTTPException(404, "Fiyat verisi yok")
    return x, inp


@app.get("/api/securities/{symbol}/fair-value")
def get_fair_value(symbol: str, s: Session = Depends(get_session), user=Depends(require_feature("fair_value"))):
    """Adil değer: modeller (DCF, geçmiş F/K, geçmiş PD/DD, temettü), varsayımlar ve duyarlılık."""
    x, inp = _inputs(s, symbol)
    rf, src = A.risk_free(s, inp.price_day)
    out = A.fair_value(inp, rf, src)
    out["name"], out["market"] = x.name, x.market
    return out


@app.get("/api/securities/{symbol}/health")
def get_health(symbol: str, s: Session = Depends(get_session), user=Depends(require_feature("health_score"))):
    """Finansal sağlık skoru: 4 kategori, her kontrol eşik ve değeriyle. Öne çıkanlar plana bağlıdır."""
    x, inp = _inputs(s, symbol)
    tips = P.has_feature(s, user, "pro_tips")
    out = A.health(inp, with_highlights=tips)
    if not tips:
        out["highlights"] = []
        out["locked"] = ["pro_tips"]
    out["name"], out["market"] = x.name, x.market
    return out


@app.get("/api/securities/{symbol}/analysts")
def get_analysts(symbol: str, s: Session = Depends(get_session), user=Depends(require_feature("analyst_consensus"))):
    """Analist görüşleri: Al/Tut/Sat dağılımı ve 12 aylık fiyat beklentisi aralığı; kaynak ve tarihle."""
    x = _get_security(s, symbol)
    row = s.scalars(select(AnalystConsensus).where(AnalystConsensus.security_id == x.id)
                    .order_by(AnalystConsensus.as_of.desc()).limit(1)).first()
    if row is None:
        raise HTTPException(404, "Bu hisse için analist verisi yok")
    return AN.present(x, row)


@app.get("/api/dividends/bist")
def get_dividend_list(s: Session = Depends(get_session), user=Depends(require_feature("dividend_list"))):
    """BIST temettü listesi: son 5 yıl temettü + verim, son 3 yıl FAVÖK / net dönem kârı ve trend tonu."""
    return jsonable_encoder(dividend_list(s, kap_cache=load_cache()))


# ---------------------------------------------------------------- kurlar
@app.get("/api/fx/latest")
def fx_latest(s: Session = Depends(get_session)):
    """Her para biriminin en son günlük kuru: 1 birim kaç TL."""
    out, day = {}, None
    for base in ("USD", "EUR"):
        r = s.scalars(select(FxRate).where(FxRate.base == base, FxRate.quote == "TRY")
                      .order_by(FxRate.day.desc()).limit(1)).first()
        if r:
            out[base] = r.rate
            day = min(day, r.day) if day else r.day
    if not out:
        raise HTTPException(404, "Kur verisi yok")
    return {"day": day, "rates": out}


@app.get("/api/fx/{base}/{day}")
def fx_on(base: str, day: date, s: Session = Depends(get_session)):
    """Verilen gün veya öncesindeki son kur (hafta sonu/tatil için)."""
    r = s.scalars(select(FxRate).where(FxRate.base == base.upper(), FxRate.quote == "TRY", FxRate.day <= day)
                  .order_by(FxRate.day.desc()).limit(1)).first()
    if not r:
        raise HTTPException(404, "Kur bulunamadı")
    return {"base": r.base, "day": r.day, "rate": r.rate}


# ---------------------------------------------------------------- planlar (herkese açık)
@app.get("/api/plans")
def public_plans(s: Session = Depends(get_session)):
    m = P.matrix(s)
    m["plans"] = [p for p in m["plans"] if p["is_active"]]
    return m


@app.get("/api/me/entitlements")
def my_entitlements(s: Session = Depends(get_session), user=Depends(current_user)):
    m = P.matrix(s)
    plan = s.get(Plan, user.plan_id)
    return {"plan": plan.key, "features": {f["key"]: f["plans"][plan.key] for f in m["features"]}}


# ---------------------------------------------------------------- yönetici
admin = Depends(require_admin)


class CellIn(BaseModel):
    enabled: bool | None = None
    limit: int | None = None
    unlimited: bool = False  # True: limit kaldırılır


class MoveIn(BaseModel):
    from_plan: str


class UserPlanIn(BaseModel):
    plan: str


class PlanIn(BaseModel):
    name: str | None = None
    description: str | None = None
    price_monthly: float | None = None
    price_yearly: float | None = None
    currency: str | None = None
    is_active: bool | None = None


class AnalystIn(BaseModel):
    symbol: str
    as_of: date
    source: str
    buy: int = 0
    hold: int = 0
    sell: int = 0
    target_low: float | None = None
    target_median: float | None = None
    target_high: float | None = None
    target_count: int | None = None
    target_currency: str | None = None


class UserIn(BaseModel):
    email: str
    name: str | None = None
    plan: str = "free"
    is_admin: bool = False


@app.get("/api/admin/matrix", dependencies=[admin])
def admin_matrix(s: Session = Depends(get_session)):
    return P.matrix(s)


@app.put("/api/admin/plans/{plan_key}/features/{feature_key}", dependencies=[admin])
def admin_set_cell(plan_key: str, feature_key: str, body: CellIn, s: Session = Depends(get_session)):
    kwargs = {"enabled": body.enabled}
    if body.unlimited:
        kwargs["limit_value"] = None
    elif body.limit is not None:
        kwargs["limit_value"] = body.limit
    try:
        P.set_plan_feature(s, plan_key, feature_key, **kwargs)
    except Exception:
        raise HTTPException(404, "Plan veya özellik bulunamadı")
    return P.matrix(s)


@app.post("/api/admin/analysts", dependencies=[admin])
def admin_import_analysts(rows: list[AnalystIn], s: Session = Depends(get_session)):
    """Lisanslı kaynaktan gelen analist özetlerini içe aktarır (aynı hisse+tarih+kaynak güncellenir)."""
    done, missing = 0, []
    for r in rows:
        if r.buy < 0 or r.hold < 0 or r.sell < 0 or not r.source.strip():
            raise HTTPException(422, f"{r.symbol}: geçersiz satır")
        lo, md, hi = r.target_low, r.target_median, r.target_high
        if lo is not None and hi is not None and (lo > hi or (md is not None and not lo <= md <= hi)):
            raise HTTPException(422, f"{r.symbol}: fiyat beklentisi aralığı tutarsız (en düşük ≤ medyan ≤ en yüksek)")
        x = s.scalars(select(Security).where(Security.symbol == r.symbol.upper())).one_or_none()
        if x is None:
            missing.append(r.symbol)
            continue
        row = s.scalars(select(AnalystConsensus).where(AnalystConsensus.security_id == x.id,
                        AnalystConsensus.as_of == r.as_of, AnalystConsensus.source == r.source)).one_or_none()
        if row is None:
            row = AnalystConsensus(security_id=x.id, as_of=r.as_of, source=r.source)
            s.add(row)
        for k in ("buy", "hold", "sell", "target_low", "target_median", "target_high", "target_count"):
            setattr(row, k, getattr(r, k))
        row.target_currency = r.target_currency.upper() if r.target_currency else None
        done += 1
    s.commit()
    return {"imported": done, "unknown_symbols": missing}


@app.post("/api/admin/features/{feature_key}/move", dependencies=[admin])
def admin_move(feature_key: str, body: MoveIn, s: Session = Depends(get_session)):
    """Tek tık: özelliği seçilen plandan itibaren aç, alt planlardan kaldır."""
    try:
        P.move_feature(s, feature_key, body.from_plan)
    except Exception:
        raise HTTPException(404, "Plan veya özellik bulunamadı")
    return P.matrix(s)


@app.put("/api/admin/plans/{plan_key}", dependencies=[admin])
def admin_update_plan(plan_key: str, body: PlanIn, s: Session = Depends(get_session)):
    plan = s.scalars(select(Plan).where(Plan.key == plan_key)).one_or_none()
    if not plan:
        raise HTTPException(404, "Plan bulunamadı")
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(plan, k, v)
    s.commit()
    return P.matrix(s)


@app.post("/api/admin/users", dependencies=[admin])
def admin_create_user(body: UserIn, s: Session = Depends(get_session)):
    plan = s.scalars(select(Plan).where(Plan.key == body.plan)).one_or_none()
    if not plan:
        raise HTTPException(404, "Plan bulunamadı")
    u = User(email=body.email, name=body.name, plan_id=plan.id, is_admin=body.is_admin)
    s.add(u)
    s.commit()
    return {"id": u.id, "email": u.email, "plan": plan.key}


@app.put("/api/admin/users/{user_id}/plan", dependencies=[admin])
def admin_set_user_plan(user_id: int, body: UserPlanIn, s: Session = Depends(get_session)):
    """Test ortamında ödeme olmadan kullanıcının planını değiştirir."""
    u = s.get(User, user_id)
    plan = s.scalars(select(Plan).where(Plan.key == body.plan)).one_or_none()
    if not u or not plan:
        raise HTTPException(404, "Kullanıcı veya plan bulunamadı")
    u.plan_id = plan.id
    s.commit()
    return {"id": u.id, "plan": plan.key}
