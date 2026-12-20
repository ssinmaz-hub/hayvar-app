"""Uygulama ayarları. Hepsi ortam değişkeniyle değiştirilebilir."""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

# Test ortamında SQLite; yayında PostgreSQL adresi verilir (postgresql+psycopg://...).
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR / 'hayvar.db'}")

# SEC, otomatik istemcilerden iletişim bilgisi içeren bir User-Agent ister.
# Yayına almadan önce kendi iletişim adresinizle değiştirin.
SEC_USER_AGENT = os.getenv("SEC_USER_AGENT", "HayvarApp-Test research contact@example.com")

# Yahoo istekleri için tarayıcı benzeri bir User-Agent.
YAHOO_USER_AGENT = os.getenv("YAHOO_USER_AGENT", "Mozilla/5.0 (X11; Linux x86_64)")

# Yönetici uçlarını koruyan basit anahtar (test ortamı için). Gerçek giriş sistemi Adım 5'te.
ADMIN_TOKEN = os.getenv("ADMIN_TOKEN", "test-admin")

# Kaynaklara nazik davranmak için istekler arası bekleme (saniye).
REQUEST_PAUSE = float(os.getenv("REQUEST_PAUSE", "0.25"))

# Web sürümünün API'ye erişebileceği adresler (virgülle). Mobil uygulama için gerekmez.
CORS_ORIGINS = [o.strip() for o in os.getenv(
    "CORS_ORIGINS", "http://localhost:8081,http://localhost:19006,http://127.0.0.1:8090").split(",") if o.strip()]
