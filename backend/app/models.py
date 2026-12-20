"""Veritabanı tabloları.

İki bölüm var:
  1. Piyasa verisi: hisseler, günlük fiyatlar, yıllık finansallar, döviz kurları.
  2. Üyelik: planlar, özellikler ve hangi özelliğin hangi planda olduğu (fiyatlandırma matrisi).
"""
from datetime import date, datetime

from sqlalchemy import (Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text,
                        UniqueConstraint, func)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


# ---------------------------------------------------------------- piyasa verisi
class Security(Base):
    __tablename__ = "securities"
    id: Mapped[int] = mapped_column(primary_key=True)
    symbol: Mapped[str] = mapped_column(String(20), unique=True, index=True)  # AAPL, THYAO
    yahoo_symbol: Mapped[str] = mapped_column(String(24))                       # AAPL, THYAO.IS
    market: Mapped[str] = mapped_column(String(8), index=True)                  # US | BIST
    exchange: Mapped[str | None] = mapped_column(String(32))
    name: Mapped[str | None] = mapped_column(String(200))
    cik: Mapped[str | None] = mapped_column(String(10))                         # yalnızca ABD
    price_currency: Mapped[str] = mapped_column(String(3))                      # USD | TRY
    # Şirketin finansal tablolarını hangi para biriminde raporladığı (THYAO: USD).
    reporting_currency: Mapped[str | None] = mapped_column(String(3))
    reporting_currency_source: Mapped[str | None] = mapped_column(String(16))  # label|inferred|override
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_price: Mapped[float | None] = mapped_column(Float)
    last_price_date: Mapped[date | None] = mapped_column(Date)
    shares_outstanding: Mapped[float | None] = mapped_column(Float)
    prices_updated_at: Mapped[datetime | None] = mapped_column(DateTime)
    financials_updated_at: Mapped[datetime | None] = mapped_column(DateTime)
    data_notes: Mapped[str | None] = mapped_column(Text)                        # kalite uyarıları


class PriceBar(Base):
    __tablename__ = "price_bars"
    __table_args__ = (UniqueConstraint("security_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    security_id: Mapped[int] = mapped_column(ForeignKey("securities.id", ondelete="CASCADE"), index=True)
    day: Mapped[date] = mapped_column(Date)
    open: Mapped[float | None] = mapped_column(Float)
    high: Mapped[float | None] = mapped_column(Float)
    low: Mapped[float | None] = mapped_column(Float)
    close: Mapped[float] = mapped_column(Float)
    adj_close: Mapped[float | None] = mapped_column(Float)
    volume: Mapped[float | None] = mapped_column(Float)


class CorporateAction(Base):
    """Hisse bölünmesi / bedelsiz (split) ve nakit temettü. Kaynak: Yahoo chart olayları.

    split: value = yeni adet / eski adet (10:1 bölünme -> 10). Yahoo fiyatları bunlara göre
    geriye dönük düzeltilmiştir; geçmiş hisse adetlerini bugünkü adede çevirmek için kullanılır.
    dividend: value = hisse başı brüt temettü (fiyat para biriminde, bölünmeye göre düzeltilmiş).
    """
    __tablename__ = "corporate_actions"
    __table_args__ = (UniqueConstraint("security_id", "kind", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    security_id: Mapped[int] = mapped_column(ForeignKey("securities.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10))   # split | dividend
    day: Mapped[date] = mapped_column(Date)
    value: Mapped[float] = mapped_column(Float)


class FinancialFact(Base):
    """Bir şirketin bir mali yıldaki tek bir kalemi (ör. 2024 net kâr)."""
    __tablename__ = "financial_facts"
    __table_args__ = (UniqueConstraint("security_id", "metric", "period_end"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    security_id: Mapped[int] = mapped_column(ForeignKey("securities.id", ondelete="CASCADE"), index=True)
    metric: Mapped[str] = mapped_column(String(40), index=True)
    period_end: Mapped[date] = mapped_column(Date)
    fiscal_year: Mapped[int] = mapped_column(Integer)
    value: Mapped[float] = mapped_column(Float)            # raporlama para biriminde
    currency: Mapped[str | None] = mapped_column(String(3))  # adet ve hisse başı olmayanlar için
    value_usd: Mapped[float | None] = mapped_column(Float)
    value_try: Mapped[float | None] = mapped_column(Float)
    source: Mapped[str] = mapped_column(String(16))        # sec | yahoo | derived
    source_tag: Mapped[str | None] = mapped_column(String(120))
    filed: Mapped[date | None] = mapped_column(Date)
    quality_flag: Mapped[str | None] = mapped_column(String(40))


class FxRate(Base):
    """Günlük kur: 1 birim base = rate TRY (ör. USD -> 41.2)."""
    __tablename__ = "fx_rates"
    __table_args__ = (UniqueConstraint("base", "quote", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    base: Mapped[str] = mapped_column(String(3))
    quote: Mapped[str] = mapped_column(String(3))
    day: Mapped[date] = mapped_column(Date, index=True)
    rate: Mapped[float] = mapped_column(Float)


class MacroPoint(Base):
    """Günlük makro seri değeri. US10Y: ABD 10 yıllık tahvil faizi (yüzde, ör. 4.98)."""
    __tablename__ = "macro_points"
    __table_args__ = (UniqueConstraint("key", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(16), index=True)
    day: Mapped[date] = mapped_column(Date)
    value: Mapped[float] = mapped_column(Float)


class AnalystConsensus(Base):
    """Üçüncü taraf analist görüşlerinin bir tarihteki özeti (lisanslı kaynaktan içe aktarılır).

    Hayvar'ın kendi değerlendirmesi değildir; kaynak ve tarih her zaman birlikte gösterilir.
    """
    __tablename__ = "analyst_consensus"
    __table_args__ = (UniqueConstraint("security_id", "as_of", "source"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    security_id: Mapped[int] = mapped_column(ForeignKey("securities.id", ondelete="CASCADE"), index=True)
    as_of: Mapped[date] = mapped_column(Date)
    source: Mapped[str] = mapped_column(String(80))         # ör. "Finnhub", "LSEG"; lisans sahibi kaynak
    buy: Mapped[int] = mapped_column(Integer, default=0)    # güçlü al dahil analist sayısı
    hold: Mapped[int] = mapped_column(Integer, default=0)
    sell: Mapped[int] = mapped_column(Integer, default=0)   # güçlü sat dahil
    target_low: Mapped[float | None] = mapped_column(Float)
    target_median: Mapped[float | None] = mapped_column(Float)
    target_high: Mapped[float | None] = mapped_column(Float)
    target_count: Mapped[int | None] = mapped_column(Integer)
    target_currency: Mapped[str | None] = mapped_column(String(3))
    imported_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


# ---------------------------------------------------------------- üyelik / fiyatlandırma
class Plan(Base):
    __tablename__ = "plans"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(32), unique=True)   # free | pro | pro_plus
    name: Mapped[str] = mapped_column(String(64))
    description: Mapped[str | None] = mapped_column(Text)
    price_monthly: Mapped[float] = mapped_column(Float, default=0)
    price_yearly: Mapped[float] = mapped_column(Float, default=0)
    currency: Mapped[str] = mapped_column(String(3), default="TRY")
    sort_order: Mapped[int] = mapped_column(Integer, default=0)  # düşük = alt plan
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)  # yeni kullanıcının planı
    features: Mapped[list["PlanFeature"]] = relationship(back_populates="plan", cascade="all, delete-orphan")


class Feature(Base):
    __tablename__ = "features"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(48), unique=True)
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(24))   # analiz | veri | alarm | asistan | genel
    # bool: var/yok. limit: sayı ile sınırlı (alarm adedi, geçmiş yıl sayısı...). Boş limit = sınırsız.
    kind: Mapped[str] = mapped_column(String(8), default="bool")
    unit: Mapped[str | None] = mapped_column(String(24))  # "adet", "yıl", "mesaj/gün"
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class PlanFeature(Base):
    __tablename__ = "plan_features"
    __table_args__ = (UniqueConstraint("plan_id", "feature_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"))
    feature_id: Mapped[int] = mapped_column(ForeignKey("features.id", ondelete="CASCADE"))
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    limit_value: Mapped[int | None] = mapped_column(Integer)  # kind=limit için; None = sınırsız
    plan: Mapped[Plan] = relationship(back_populates="features")
    feature: Mapped[Feature] = relationship()


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(200), unique=True)
    name: Mapped[str | None] = mapped_column(String(100))
    plan_id: Mapped[int] = mapped_column(ForeignKey("plans.id"))
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    plan: Mapped[Plan] = relationship()
