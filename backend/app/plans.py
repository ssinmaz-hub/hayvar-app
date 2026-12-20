"""Planlar, özellikler ve yetki kontrolü.

Uygulamadaki her ücretli yetenek (ekranlar ve alarm türleri dahil) bir `Feature` satırıdır.
Hangi planda açık olduğu ve limiti `PlanFeature` tablosunda tutulur; yönetici panelinden
tek tıkla değiştirilir. Kod içinde bir özelliğe ihtiyaç duyan her yer `has_feature` /
`feature_limit` ile sorar; plan adı hiçbir yerde koda gömülmez.
"""
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Feature, Plan, PlanFeature, User

DEFAULT_PLANS = [
    # key, ad, açıklama, aylık, yıllık, sıra, varsayılan
    ("free", "Ücretsiz", "Temel fiyat ve finansal veriler", 0, 0, 0, True),
    ("pro", "Pro", "Değerleme, sağlık skoru ve gelişmiş alarmlar", 199, 1990, 1, False),
    ("pro_plus", "Pro+", "Tüm özellikler ve sınırsız asistan", 399, 3990, 2, False),
]

# key, ad, kategori, tür, birim, açıklama, {plan: (açık, limit)}
# limit None = sınırsız. Fiyatlar ve dağılım yalnızca başlangıç önerisidir.
DEFAULT_FEATURES = [
    ("prices", "Fiyat ve grafik", "veri", "bool", None, "Gecikmeli fiyatlar ve fiyat grafiği",
     {"free": (True, None), "pro": (True, None), "pro_plus": (True, None)}),
    ("history_years", "Finansal geçmiş", "veri", "limit", "yıl", "Kaç yıllık finansal tablo görülebilir",
     {"free": (True, 3), "pro": (True, 10), "pro_plus": (True, None)}),
    ("watchlists", "İzleme listesi", "veri", "limit", "adet", "Oluşturulabilecek izleme listesi sayısı",
     {"free": (True, 1), "pro": (True, 10), "pro_plus": (True, None)}),
    ("export", "Excel'e aktarma", "veri", "bool", None, "Tabloları dışa aktarma",
     {"free": (False, None), "pro": (False, None), "pro_plus": (True, None)}),
    ("multiples", "Çarpanlar", "analiz", "bool", None,
     "F/K, PD/DD, FD/FAVÖK, temettü verimi, dağıtım oranı; formül ve kaynaklarıyla",
     {"free": (True, None), "pro": (True, None), "pro_plus": (True, None)}),
    ("multiples_history", "Geçmiş çarpanlar", "analiz", "bool", None,
     "Yıl sonu çarpanları ve geçmiş medyanı (kaç yıl: Finansal geçmiş limiti)",
     {"free": (False, None), "pro": (True, None), "pro_plus": (True, None)}),
    ("fair_value", "Adil değer", "analiz", "bool", None, "Birden çok değerleme modelinin medyanı",
     {"free": (False, None), "pro": (True, None), "pro_plus": (True, None)}),
    ("health_score", "Finansal sağlık skoru", "analiz", "bool", None, "Kârlılık, büyüme, borç ve nakit akışı puanı",
     {"free": (False, None), "pro": (True, None), "pro_plus": (True, None)}),
    ("analyst_consensus", "Analist görüşleri", "analiz", "bool", None,
     "Üçüncü taraf analistlerin Al/Tut/Sat dağılımı ve 12 aylık fiyat beklentisi aralığı (kaynak ve tarihle)",
     {"free": (False, None), "pro": (True, None), "pro_plus": (True, None)}),
    ("dividend_list", "Temettü listesi", "analiz", "bool", None,
     "BIST temettü geçmişi (5 yıl), yıllık verim ve son 3 yılın FAVÖK / net kâr trendi",
     {"free": (False, None), "pro": (True, None), "pro_plus": (True, None)}),
    ("pro_tips", "Otomatik ipuçları", "analiz", "bool", None, "Kurala dayalı güçlü/zayıf yön tespitleri",
     {"free": (False, None), "pro": (True, None), "pro_plus": (True, None)}),
    ("screener", "Hisse tarayıcı", "analiz", "bool", None, "Metriklere göre hisse filtreleme",
     {"free": (True, None), "pro": (True, None), "pro_plus": (True, None)}),
    ("screener_saved", "Kayıtlı tarama", "analiz", "limit", "adet", "Kaydedilebilecek tarama sayısı",
     {"free": (False, None), "pro": (True, 5), "pro_plus": (True, None)}),
    ("model_portfolios", "Model portföyler", "analiz", "bool", None, "Kurala göre seçilmiş hisse sepetleri",
     {"free": (False, None), "pro": (False, None), "pro_plus": (True, None)}),
    ("ai_assistant", "Yapay zekâ asistanı", "asistan", "limit", "mesaj/gün", "Hisse verisiyle soru-cevap",
     {"free": (True, 3), "pro": (True, 50), "pro_plus": (True, None)}),
    ("alert_price", "Fiyat alarmı", "alarm", "limit", "adet", "Fiyat bir seviyenin üstüne/altına geçince",
     {"free": (True, 3), "pro": (True, 50), "pro_plus": (True, None)}),
    ("alert_percent", "Yüzde hareket alarmı", "alarm", "limit", "adet", "Günlük % değişim eşiği aşılınca",
     {"free": (False, None), "pro": (True, 20), "pro_plus": (True, None)}),
    ("alert_fair_value", "Adil değer alarmı", "alarm", "limit", "adet", "Fiyat adil değere yaklaşınca",
     {"free": (False, None), "pro": (True, 20), "pro_plus": (True, None)}),
    ("alert_health", "Sağlık skoru alarmı", "alarm", "limit", "adet", "Skor değişince",
     {"free": (False, None), "pro": (False, None), "pro_plus": (True, None)}),
    ("alert_news", "Haber / KAP alarmı", "alarm", "limit", "adet", "Yeni haber veya bildirim gelince",
     {"free": (False, None), "pro": (True, 10), "pro_plus": (True, None)}),
    ("alert_earnings", "Bilanço hatırlatma", "alarm", "limit", "adet", "Bilanço açıklanmadan önce",
     {"free": (True, 1), "pro": (True, 20), "pro_plus": (True, None)}),
    ("alert_drift", "Ağırlık sapması alarmı", "alarm", "limit", "adet", "Varlık dağılımı hedeften sapınca",
     {"free": (False, None), "pro": (True, 5), "pro_plus": (True, None)}),
    ("alert_macro", "Kur / faiz eşiği alarmı", "alarm", "limit", "adet", "USD/TRY veya faiz eşiği aşılınca",
     {"free": (True, 1), "pro": (True, 10), "pro_plus": (True, None)}),
    ("alert_drawdown", "Maksimum düşüş alarmı", "alarm", "limit", "adet", "Zirveden düşüş eşiği aşılınca",
     {"free": (False, None), "pro": (True, 10), "pro_plus": (True, None)}),
    ("ads_free", "Reklamsız", "genel", "bool", None, "Reklam gösterilmez",
     {"free": (False, None), "pro": (True, None), "pro_plus": (True, None)}),
]


def seed_plans(s: Session) -> None:
    """Eksik plan/özellikleri ekler; var olanlara ve yönetici değişikliklerine dokunmaz."""
    plans = {p.key: p for p in s.scalars(select(Plan))}
    for key, name, desc, pm, py, order, default in DEFAULT_PLANS:
        if key not in plans:
            plans[key] = Plan(key=key, name=name, description=desc, price_monthly=pm,
                              price_yearly=py, sort_order=order, is_default=default)
            s.add(plans[key])
    s.flush()
    features = {f.key: f for f in s.scalars(select(Feature))}
    for i, (key, name, cat, kind, unit, desc, matrix) in enumerate(DEFAULT_FEATURES):
        if key in features:
            continue
        f = Feature(key=key, name=name, category=cat, kind=kind, unit=unit, description=desc, sort_order=i)
        s.add(f)
        s.flush()
        for plan in plans.values():
            enabled, limit = matrix.get(plan.key, (False, None))
            s.add(PlanFeature(plan_id=plan.id, feature_id=f.id, enabled=enabled, limit_value=limit))
    s.commit()


# ---------------------------------------------------------------- sorgu
@dataclass
class Entitlement:
    enabled: bool
    limit: int | None  # None = sınırsız (yalnızca enabled ise anlamlı)


def entitlement(s: Session, plan_id: int, feature_key: str) -> Entitlement:
    row = s.execute(
        select(PlanFeature).join(Feature).where(PlanFeature.plan_id == plan_id, Feature.key == feature_key)
    ).scalar_one_or_none()
    if row is None:
        return Entitlement(False, 0)
    return Entitlement(row.enabled, row.limit_value if row.feature.kind == "limit" else None)


def has_feature(s: Session, user: User, feature_key: str) -> bool:
    return entitlement(s, user.plan_id, feature_key).enabled


def feature_limit(s: Session, user: User, feature_key: str) -> int | None:
    """Kapalıysa 0, sınırsızsa None, değilse limit."""
    e = entitlement(s, user.plan_id, feature_key)
    return e.limit if e.enabled else 0


def within_limit(s: Session, user: User, feature_key: str, current_count: int) -> bool:
    """Kullanıcı bir tane daha ekleyebilir mi? (ör. 4. fiyat alarmı)"""
    lim = feature_limit(s, user, feature_key)
    return lim is None or current_count < lim


# ---------------------------------------------------------------- yönetici işlemleri
_UNSET = object()


def set_plan_feature(s: Session, plan_key: str, feature_key: str, enabled: bool | None = None,
                     limit_value=_UNSET) -> PlanFeature:
    """Tek hücreyi değiştirir. limit_value=None sınırsız demektir; verilmezse dokunulmaz."""
    plan = s.scalars(select(Plan).where(Plan.key == plan_key)).one()
    feat = s.scalars(select(Feature).where(Feature.key == feature_key)).one()
    row = s.scalars(select(PlanFeature).where(PlanFeature.plan_id == plan.id,
                                              PlanFeature.feature_id == feat.id)).one_or_none()
    if row is None:
        row = PlanFeature(plan_id=plan.id, feature_id=feat.id, enabled=False)
        s.add(row)
    if enabled is not None:
        row.enabled = enabled
    if limit_value is not _UNSET:
        row.limit_value = limit_value
    s.commit()
    return row


def move_feature(s: Session, feature_key: str, from_plan_key: str) -> None:
    """Tek tık: özelliği `from_plan_key` planından itibaren aç, alt planlarda kapat.

    Örn. "Adil değer alarmı"nı Pro+'a taşı -> Ücretsiz ve Pro'da kapanır, Pro+ ve üstünde açılır.
    Açılan planlarda mevcut limit korunur; daha önce kapalıysa en yakın üst planın limiti kopyalanır.
    """
    feat = s.scalars(select(Feature).where(Feature.key == feature_key)).one()
    plans = list(s.scalars(select(Plan).order_by(Plan.sort_order)))
    target = next(p for p in plans if p.key == from_plan_key)
    rows = {r.plan_id: r for r in s.scalars(select(PlanFeature).where(PlanFeature.feature_id == feat.id))}
    for p in plans:
        if p.id not in rows:
            rows[p.id] = PlanFeature(plan_id=p.id, feature_id=feat.id, enabled=False)
            s.add(rows[p.id])
    for i, p in enumerate(plans):
        row = rows[p.id]
        if p.sort_order < target.sort_order:
            row.enabled = False
        else:
            if not row.enabled and feat.kind == "limit":
                higher = [rows[q.id] for q in plans[i + 1:] if rows[q.id].enabled]
                row.limit_value = higher[0].limit_value if higher else None
            row.enabled = True
    s.commit()


def matrix(s: Session) -> dict:
    """Yönetici paneli için tablo: satırlar özellik, sütunlar plan."""
    plans = list(s.scalars(select(Plan).order_by(Plan.sort_order)))
    feats = list(s.scalars(select(Feature).order_by(Feature.sort_order)))
    cells = {(r.plan_id, r.feature_id): r for r in s.scalars(select(PlanFeature))}
    return {
        "plans": [{"key": p.key, "name": p.name, "price_monthly": p.price_monthly,
                   "price_yearly": p.price_yearly, "currency": p.currency, "is_active": p.is_active}
                  for p in plans],
        "features": [
            {"key": f.key, "name": f.name, "category": f.category, "kind": f.kind, "unit": f.unit,
             "description": f.description,
             "plans": {p.key: {"enabled": bool(c and c.enabled),
                               "limit": c.limit_value if c else None}
                       for p in plans for c in [cells.get((p.id, f.id))]}}
            for f in feats
        ],
    }
