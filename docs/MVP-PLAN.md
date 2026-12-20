# Hayvar — MVP geliştirme planı

Türkiye odaklı, çoklu varlık destekli finansal karar destek uygulaması. Emir iletmez; hızlı
doğrulama, tek ekranda netlik ve düşük sürtünmeli karar desteği sunar.

## Mimari

```
apps/mobile (Expo, React Native)  ──►  packages/core (TypeScript)  ◄──  ileride: web / SEO sayfaları
        │                                   tipler, hesaplamalar, biçim, gizlilik, uyum,
        │                                   alarmlar, brifing, kartlar, büyüme, adaptörler
        ▼
backend (Python, FastAPI)  ─►  SEC EDGAR · Yahoo · Nasdaq Trader   (+ TODO: KAP, TEFAS, TCMB EVDS, TÜİK)
   fiyat, finansal, kur, plan/özellik matrisi
```

**Neden iki dil?** Repoda çalışan bir Python veri katmanı vardı; ikinci bir TypeScript sunucusu
yazmak yerine hesaplama ve tipler ortak TS paketine kondu. Mobil ve ileride web aynı kodu
kullanır. Sunucu tarafında TS gerekirse (ör. alarm zamanlayıcısı) aynı paket Node'da çalışır.

## Durum

| Alan | MVP (bu adım) | Kalan |
|---|---|---|
| Birleşik portföy & net değer | ✅ FIFO pozisyon, TL/USD görünüm, tarihî kurla maliyet, dağılım, borçlar | Nakit/mevduat ve borç giriş formu |
| İşlem girişi & CSV | ✅ İşlem ekle/düzenle/sil (geçmişi bozan değişiklik reddedilir), işlem günü kuru otomatik, CSV içe aktarma (UTF-8/Windows-1254, otomatik sütun eşleştirme, TR/EN sayı ve tarih biçimi, mükerrer tespiti, atomik kayıt), CSV dışa aktarma, AES-256-GCM şifreli yerel depo, "Verilerimi sil" | Aracı kuruma özel hazır şablonlar (örnek dökümlerle), bölünme/bedelsiz düzeltmesi |
| Gerçek getiri, maliyet, vergi | ✅ Komisyon/saklama/stopaj, kur etkisi ayrıştırma, TÜFE ile reel getiri, tarihli vergi kuralları | Vergi kurallarının resmî kaynaktan doğrulanması, yıllık beyan eşikleri |
| Akıllı alarmlar | ✅ 9 tür: fiyat, % hareket, bilanço/temettü tarihi, ağırlık sapması, kur, faiz, maksimum düşüş | Sunucuda zamanlanmış değerlendirme + push bildirimi, kural formu |
| Açıklanabilir AI özetleri | ✅ Kaynak bağlantılı kart sözleşmesi, kural tabanlı üretici, uyum doğrulaması | Claude ile özet (backend), KAP bağlantısı |
| Güvenlik & izin şeffaflığı | ✅ Biyometrik kilit, 60 sn otomatik kilit, şifreli yerel depo, izin ekranı, PII'siz log | Gerçek oturum yönetimi (giriş sistemi), açık bankacılık |
| Karar kartları | ✅ Tutarsız kart (otomatik denetim), 4:5 görsel, denetim kodu, paylaşım | – |
| Sabah/akşam brifingi | ✅ Kaynaklı, tarih damgalı, maskeli, ≤2 dk | Endeksler (XU100, S&P 500), zamanlanmış push |
| Veride doğrulama kartı | ✅ Dönem getirisi, maksimum düşüş, kaldıraç uyarısı, çarpanlar (F/K, PD/DD, FD/FAVÖK, temettü verimi, dağıtım oranı) ve geçmiş medyanı, "Nasıl hesaplandı?" | Çeyreklik / son 12 ay finansallar, fon ücretleri (TEFAS), sektör karşılaştırması |
| Uyum & itibar koruması | ✅ Getiri vaadi/yönlendirme denetimi, uyarı metinleri, tarih damgası | Hukuki gözden geçirme (SPK) |
| Anonim kıyaslama | ✅ Yüzdelik hesap, k-anonimlik eşiği | Sunucuda oran dağılımı toplama (izinli kullanıcılar) |
| Deep-link & attribution | ✅ Uygulama/web bağlantısı çözümleme, UTM, ilk/son dokunuş | Ertelenmiş deep link (MMP / Install Referrer), web sitesi |
| SEO/ASO şemaları | ✅ Temettü takvimi ve fon karşılaştırma JSON-LD | Web sayfaları |
| Planlar | ✅ Backend'de özellik matrisi, alarm türleri plana bağlı | Uygulama içi plan ekranı, ödeme |

## Sonraki adımlar (öneri sırası)

1. ~~İşlem girişi ve içe aktarma~~ ✅
2. ~~Hesaplama motoru: çarpanlar, model değeri, finansal sağlık skoru~~ ✅ — açık konular: çeyreklik/son 12 ay
   finansallar, sektör karşılaştırması, BIST için TL bazlı nakit akışı modeli, alarm: model değerine yaklaşma.
3. **Analist görüşleri kaynağı**: plan özelliği ve ekran hazır (`analyst_consensus`); lisanslı sağlayıcı seçilip bağlanacak.
4. **KAP ve TEFAS bağlantısı**: ağ izni ve kullanım şartları kontrolü gerekli.
5. **TCMB EVDS**: resmî kur, TÜFE, politika faizi (API anahtarı gerekir).
6. **Alarm zamanlayıcısı + push bildirimi** (expo-notifications).
7. **Giriş sistemi, oturum yönetimi, plan ekranı**.
8. **Claude ile açıklanabilir özet** (kaynak dışına çıkmayan, cümle başına kaynak numaralı).

## Bilinen sınırlar

- Örnek verideki fiyatlar, işlemler, TEFAS fon kodları (ORN, ORP) ve kira sertifikası (ORK)
  gösterim amaçlıdır.
- Vergi oranları `packages/core/src/tax` içinde **doğrulanmamış** olarak işaretlidir; uygulama
  bunları "doğrulanmadı" notuyla gösterir. Oranı bilinmeyenler için tahmin yapılmaz.
- BIST finansalları yalnızca ~4 yıllık; 2023 sonrası TMS 29 (enflasyon muhasebesi) nedeniyle
  TL rakamlar yıllar arasında doğrudan karşılaştırılamaz.
- Web sürümünde biyometrik kilit ve şifreli depo yoktur (yalnızca önizleme içindir); web'de girilen
  işlemler sayfa yenilenince kaybolur.
- Çarpanlar son yıllık rapora dayanır (çeyreklik yok); BIST'te ~4 yıl geçmiş vardır ve
  bedelsiz sermaye artırımları nedeniyle geçmiş çarpanlar yaklaşıktır. Banka/sigorta listesi elle
  tutulur (`FINANCIALS`); çok sınıflı hisselerde (V, BRK.B) çarpan hesaplanmaz.
- CSV içe aktarımı genel sütun eşleştirmesiyle çalışır; aracı kurumların gerçek döküm biçimleriyle
  henüz denenmedi. Bölünme/bedelsiz sermaye artırımı işlem türü yok (adet elle düzeltilmeli).
