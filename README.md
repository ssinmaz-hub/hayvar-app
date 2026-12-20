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
| 2b | Model değeri (adil değer), finansal sağlık skoru, güçlü/zayıf yön özetleri | ✅ |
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

## Model değeri ve sağlık skoru

`GET /api/securities/{sembol}/fair-value` ve `/health` — kod: `backend/app/analysis.py`.
Komut satırı: `python -m app.cli analysis THYAO,KO`.

![Sağlık skoru ve model değeri](docs/screenshots/adil-deger-saglik.png)

**Model değeri** (plan özelliği `fair_value`): geçerli modellerin **medyanı**, model aralığı ve
fiyatla fark. Her model formül, girdi, varsayım ve durumla döner.

| Model | Ne zaman uygulanır | Not |
|---|---|---|
| İndirgenmiş nakit akışı (USD) | ABD hisseleri; son 2–3 yılın serbest nakit akışı pozitifse | Büyüme 5 yıllık satış büyümesinden (%0–15), 10 yılda %2,5'e iner. İskonto ±1 puan duyarlılığı verilir |
| Geçmiş F/K medyanı | En az 3 yıl geçmiş F/K varsa | Son net kâr × medyan F/K |
| Geçmiş PD/DD medyanı | En az 3 yıl geçmiş PD/DD varsa | Son özkaynak × medyan PD/DD |
| Temettü indirgeme (USD) | Son 4 yılın ≥3'ünde temettü ve dağıtım oranı ≥ %35 | Büyüme = ÖK kârlılığı × (1 − dağıtım), en çok %4 |

- Özkaynak maliyeti = ABD 10 yıllık tahvil faizi (Yahoo ^TNX, günlük) + %5 hisse risk primi
  (beta 1) + BIST için %4 Türkiye ülke risk primi. Hepsi girdide ve varsayımlarda görünür.
- DCF; banka, finans, holding ve **BIST** şirketlerinde uygulanmaz (UFRS 16 kira ödemeleri
  finansmanda olduğundan serbest nakit akışı yüksek görünür; TMS 29 ayrıca bozar).
- Fiyatın 0,2 katından düşük veya 5 katından yüksek model sonucu **uç değer** sayılır, sonuca
  katılmaz ve nedeni yazılır. Modeller arası fark 2 katı aşarsa belirsizlik notu eklenir.
- Dil kuralı: "ucuz/pahalı", "hedef fiyat", "potansiyel" denmez; uyum denetimi
  (`packages/core/src/compliance`) bu ifadeleri yakalar. Model değeri paylaşılan karta konmaz.

**Finansal sağlık skoru** (`health_score`): 4 kategori, en çok 12 kontrol. Her kontrol eşikler
arasında doğrusal 0–100 puan alır (eşik metni yanında yazar); kategori ağırlıkları kârlılık %30,
büyüme %20, bilanço %25, nakit akışı %25. Sonuç 1–5 ölçeğinde: Zayıf · Orta altı · Orta · İyi ·
Güçlü; bir önceki yılla değişim gösterilir. Büyüme USD bazındadır. Bankalarda borç ve nakit akışı
kontrolleri uygulanmaz ve eşikler bankaya göredir; holdinglerde borç/nakit akışı kontrolleri
uygulanmaz. En az 5 kontrol ve 2 kategori yoksa skor verilmez. Güçlü/zayıf yön özetleri
`pro_tips` özelliğine bağlıdır.

Test ortamında uygulamanın planı `EXPO_PUBLIC_USER_ID` ile seçilir (backend kullanıcısının
kimliği; `X-User-Id` başlığı olarak gönderilir). Tanımsızsa Ücretsiz plan uygulanır.

## Sembol dizini (işlem formunda otomatik tamamlama)

İşlem eklerken kod yazınca ad, ad yazınca kod önerilir; seçilen öneri diğer alanı, varlık
sınıfını ve para birimini doldurur. Arama Türkçe karakterlere duyarsızdır ("turk hava" → THYAO).
Dizin uygulamaya gömülüdür (ağ gerekmez): ABD hisse ve ETF'leri (Nasdaq Trader) ile BIST
başlangıç listesi (`packages/core/fixtures/instruments.json`, ~11.800 kayıt). Yenilemek için:
`python -m app.cli directory`. TEFAS fonları ve BIST'in tamamı henüz dizinde yok (kaynak
bağlanınca eklenecek); listede olmayan kod elle girilebilir.

## Veri saklama, yedek ve fiyat

- **Saklama:** telefonda şifreli dosya (anahtar Keychain/Keystore'da). Web'de tarayıcının
  IndexedDB'sine WebCrypto AES-GCM ile şifreli yazılır; anahtar tarayıcıda dışa aktarılamaz
  olarak üretilir. Tarayıcı izin vermezse veriler yalnızca bellekte kalır ve üstte uyarı çıkar.
- **Yedek:** Güvenlik sekmesi → "Yedekle ve geri yükle". Yedek JSON'dur (tutar içerir); web'de
  kopyalanır veya indirilir, telefonda paylaşılır. Geri yüklemede yapı ve defter kuralları
  denetlenir, özet gösterilir, onayla mevcut verinin yerine konur.
- **Fiyatı olmayan varlık:** piyasa fiyatı bulunamazsa son alış/satış fiyatı kullanılır; satırda
  "son işlem fiyatıyla (güncel değil)" ve üstte uyarı yazar.
- **İstek üzerine fiyat:** backend, sembol dizinindeki bir kod ilk kez istendiğinde (ör. UPRO)
  kaydı açar ve fiyatı Yahoo'dan yükler; 12 saatten eski fiyatı yeniler.

## Analist görüşleri

`GET /api/securities/{sembol}/analysts` — plan özelliği `analyst_consensus` (varsayılan: Pro ve Pro+).
Üçüncü taraf analistlerin Al/Tut/Sat dağılımı ve 12 aylık fiyat beklentisi aralığı (en düşük,
medyan, en yüksek ve son fiyata göre fark). Hayvar'ın görüşü değildir: kaynak, tarih ve analist
sayısı her zaman yanında yazar; eski veri (45 günden eski), az analist (3'ten az) ve para birimi
uyuşmazlığı için not eklenir.

- **Kaynak henüz bağlı değil.** Veri yalnızca **lisanslı** bir sağlayıcıdan alınmalıdır (ör. Finnhub,
  Financial Modeling Prep, LSEG/FactSet). Haber sitelerinden (CNN vb.) veri kazınmaz: veri onların
  değil, lisanslı sağlayıcınındır. Sağlayıcı seçilene kadar yönetici içe aktarır:
  `POST /api/admin/analysts` (aynı hisse + tarih + kaynak güncellenir; en düşük ≤ medyan ≤ en yüksek
  denetlenir).
- Örnek veride analist görüşü yoktur; gerçek şirketler için uydurma not gösterilmez.
- Uyum denetimi bu bölümde yalnızca "hedef fiyat/beklenti" kuralını gevşetir
  (`ANALYST_SECTION_ALLOWED`); getiri vaadi, aciliyet ve yönlendirme kuralları burada da geçerlidir.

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
