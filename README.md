# Hayvar

Türkiye odaklı, çoklu varlık destekli (BIST, TEFAS, ABD ETF/hisse, altın, nakit, borç, kira
sertifikası) finansal karar destek uygulaması. Emir iletmez. Planlarla fiyatlandırılabilir.

| Klasör | İçerik |
|---|---|
| `apps/mobile` | Expo (React Native) mobil uygulama |
| `packages/core` | TypeScript çekirdek: tipler, hesaplamalar, biçim, gizlilik, uyum, alarm, brifing, kartlar, adaptörler |
| `backend` | Python (FastAPI) veri katmanı: fiyat, finansal, kur, plan/özellik matrisi |
| `docs/MVP-PLAN.md` | Kapsam, durum ve sonraki adımlar |

## Mobil ve çekirdek

```bash
npm install
npm test                                   # çekirdek birim testleri (vitest)
cd apps/mobile && npx expo start           # Expo Go ile telefonda açın
EXPO_PUBLIC_API_URL=http://<bilgisayar-ip>:8000 npx expo start   # backend'e bağlı
```

`EXPO_PUBLIC_API_URL` verilmezse uygulama örnek veriyle çalışır.

## Durum

| Adım | İçerik | Durum |
|---|---|---|
| 1 | Veri katmanı: hisse listeleri, fiyatlar, yıllık finansallar, kurlar, plan/özellik sistemi | ✅ |
| 2a | Hesaplama motoru: çarpanlar (F/K, PD/DD, FD/FAVÖK, temettü verimi, dağıtım oranı, ÖK kârlılığı…), geçmiş çarpanlar | ✅ |
| 2b | Adil değer, sağlık skoru, otomatik ipuçları | ⏳ |
| 3 | Arayüz: hisse sayfası, tarayıcı, izleme listesi, yönetici paneli | ⏳ |
| 4 | Yapay zekâ asistanı (Claude) | ⏳ |
| 5 | Giriş sistemi, ödeme | ⏳ |
| 6 | Test sunucusuna kurulum | ⏳ |

## Kurulum (test ortamı)

```bash
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m app.cli init
.venv/bin/python -m app.cli load --us AAPL,MSFT --bist THYAO,ASELS
.venv/bin/python -m app.cli report
.venv/bin/python -m app.cli valuation THYAO,AAPL   # çarpanlar ve notları
.venv/bin/uvicorn app.main:app --reload       # http://127.0.0.1:8000/docs
.venv/bin/python -m pytest -q
```

Diğer komutlar: `load --bist-all` (BIST başlangıç listesi), `us-universe` (tüm ABD hisse
listesi, veri çekmeden), `fx` (kurları yenile).

## Veri kaynakları

| Veri | Kaynak | Not |
|---|---|---|
| ABD hisse listesi | Nasdaq Trader sembol dizinleri | ETF, varant, imtiyazlı vb. ayıklanır |
| ABD finansallar | SEC EDGAR XBRL (10-K) | 2007'den bugüne, resmi kaynak |
| Fiyatlar (ABD + BIST) | Yahoo Finance | Gecikmeli, 10 yıllık günlük |
| BIST finansallar | Yahoo Finance | Yalnızca ~4 yıl; para birimi etiketleri güvenilmez |
| USD/TRY, EUR/TRY | Yahoo Finance | 15 yıllık günlük |

**Para birimi:** Her finansal kalem raporlama para biriminde, ayrıca USD ve TRY karşılığıyla
saklanır. Bilanço kalemleri dönem sonu kuruyla, gelir tablosu ve nakit akışı kalemleri yıllık
ortalama kurla çevrilir. Yahoo, USD raporlayan bazı BIST şirketlerini (ör. THYAO) yanlış
etiketler; kurallar ve elle düzeltme listesi `backend/app/data/currency.py` içindedir.

## Çarpanlar (hesaplama motoru)

`GET /api/securities/{sembol}/valuation` — kod: `backend/app/valuation.py`.

- Her çarpan **formül, girdiler (değer, dönem, kaynak etiketi) ve durumla** döner. Hesaplanamayan
  çarpan için sayı uydurulmaz: `negative` (zarar, negatif özkaynak), `not_meaningful` (bankada
  FD/FAVÖK, holdingde dağıtım oranı), `unavailable` (eksik kalem, doğrulanamayan hisse adedi).
- Finansallar son **yıllık** rapordur (çeyreklik/son 12 ay henüz yok). Temettü verimi son 12 ayda
  ödenen hisse başı temettüden hesaplanır.
- Fiyat ve raporlama para birimi farklıysa (THYAO: fiyat TL, finansallar USD) piyasa değeri
  güncel kurla raporlama para birimine çevrilir; geçmiş çarpanlarda dönem sonu kuru kullanılır.
- Hisse adedi yıllık raporla doğrulanır (seyreltilmiş adet veya net kâr / hisse başı kâr). SEC
  adetleri rapordan sonraki bölünmelerle bugünkü baza çevrilir; Yahoo (BIST) adetleri zaten
  bugünkü bazdadır. Doğrulanamazsa (ör. V, BRK.B: çok sınıflı) çarpan hesaplanmaz.
- FAVÖK: kaynak verdiyse kaynaktaki değer, yoksa esas faaliyet kârı + amortisman, o da yoksa
  vergi öncesi kâr + faiz gideri + amortisman. Hangisinin kullanıldığı girdide yazar.
- BIST'te dağıtım oranı = o yıl ödenen temettü / önceki yıl net kârı (temettü bir önceki yılın
  kârından ödenir).
- Plan: `multiples` (çarpanlar) ve `multiples_history` (yıl sonu çarpanları ve medyan; kaç yıl
  görüleceği `history_years` limitine bağlı) yönetici panelinden taşınabilir.

**Enflasyon muhasebesi:** BIST şirketleri 2023'ten itibaren TMS 29'a göre raporlar; nominal TL
rakamlar yıllar arasında doğrudan karşılaştırılamaz. Karşılaştırmalarda USD karşılığı kullanılmalı.

## Planlar ve özellikler

Her ücretli yetenek, alarm türleri dahil, `features` tablosunda bir satırdır. Hangi planda açık
olduğu ve limiti `plan_features` tablosundadır. Kod plan adı bilmez; yalnızca
`has_feature(user, "fair_value")` veya `feature_limit(user, "alert_price")` diye sorar.

Yönetici uçları (`X-Admin-Token` başlığı, test değeri `test-admin`):

| İşlem | Uç |
|---|---|
| Tüm matris | `GET /api/admin/matrix` |
| Tek tıkla taşı (bu plandan itibaren aç, alttakilerde kapat) | `POST /api/admin/features/{özellik}/move` `{"from_plan": "pro_plus"}` |
| Tek hücre (aç/kapa, limit) | `PUT /api/admin/plans/{plan}/features/{özellik}` `{"enabled": true, "limit": 10}` |
| Plan adı / fiyatı | `PUT /api/admin/plans/{plan}` `{"price_monthly": 249}` |
| Test kullanıcısı / plan değiştir | `POST /api/admin/users`, `PUT /api/admin/users/{id}/plan` |

Test ortamında kullanıcı `X-User-Id` başlığıyla seçilir; başlık yoksa Ücretsiz plan uygulanır.

> Bu uygulamadaki hiçbir içerik yatırım tavsiyesi değildir.
