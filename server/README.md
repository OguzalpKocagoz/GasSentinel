# Akıllı Fabrika: Sunucu (Vercel + Firebase + EMQX Cloud)

Genel resim: [docs/OZET.md](docs/OZET.md) · MQTT sözleşmesi: [docs/protocol.md](docs/protocol.md)

```
ESP ──MQTT/TLS──► EMQX Cloud ──webhook──► Vercel /api/ingest (Python) ──► Firebase Realtime Database
                      ▲                                                          │
                      └──── komut / ayar (EMQX REST) ◄── Vercel /api ◄── panel   ▼ canlı dinleme
                                                                         Tarayıcı (React, Vercel)
```

- **EMQX Cloud Serverless:** MQTT broker. Gelen mesajları webhook ile Vercel'e iletir.
- **Vercel:** web panelini ve Python API'yi (`/api/*`) barındırır.
- **Firebase Realtime Database:** tüm veriler. Panel veriyi doğrudan buradan, canlı okur.
- **Firebase Authentication:** panel girişi (e-posta + parola).

Hepsinin ücretsiz planı yetiyor. Sınırlar bu dosyanın sonunda.

```
server/
├─ api/index.py          Vercel Python fonksiyonu (backend'i yükler)
├─ backend/app/          FastAPI: ingest, kartlar, eşikler, komutlar, kullanıcılar, bakım
├─ backend/tests/        birim, API ve uçtan uca testler
├─ frontend/             React paneli
├─ tools/simulator.py    sahte merkez ESP
├─ tools/bridge.py       yerelde EMQX webhook'unun taklidi
├─ database.rules.json   Firebase güvenlik kuralları
├─ vercel.json
└─ requirements.txt      Vercel'in kuracağı Python paketleri
```

---

## 1. Kurulum (bir kez)

### 1.1 Firebase

1. https://console.firebase.google.com adresinde yeni bir proje açın. Google Analytics gerekmez.
2. **Build → Realtime Database → Create database.** Bölge olarak `europe-west1` seçin, "locked mode" ile başlayın.
3. **Rules** sekmesine [`database.rules.json`](database.rules.json) içeriğini yapıştırıp **Publish**'e basın.
4. **Build → Authentication → Get started → Email/Password** seçeneğini açın.
5. **Authentication → Users → Add user** ile kendi hesabınızı oluşturun. Bu e-postayı `ADMIN_EMAILS`'e yazacaksınız. Diğer kullanıcıları sonra panelden eklersiniz.
6. **Proje ayarları → Genel → Uygulamalarınız → Web (`</>`)** ile bir web uygulaması ekleyin. Çıkan `firebaseConfig` değerleri `VITE_FIREBASE_*` alanlarına girer.
7. **Proje ayarları → Hizmet hesapları → Yeni özel anahtar oluştur.** İnen JSON dosyası `FIREBASE_SERVICE_ACCOUNT` alanına girer. **Bu dosya gizlidir**, repoya koymayın.

### 1.2 EMQX Cloud

1. https://www.emqx.com/en/cloud adresinde bir **Serverless** deployment açın.
2. **Access Control → Authentication** altında iki kullanıcı oluşturun: `central-01` (ESP için) ve isterseniz test için bir kullanıcı daha. Adres ve port (8883, TLS) ESP ekibine verilir.
3. **API** sayfasında bir App Key oluşturun. REST API adresi, App ID ve App Secret değerleri `EMQX_API_URL`, `EMQX_APP_ID` ve `EMQX_APP_SECRET` alanlarına girer.
4. **Data Integration → HTTP Server** ile bir connector oluşturun:
   - URL: `https://<vercel-adresiniz>/api/ingest`
   - Headers: varsayılan satırlara dokunmadan **Add** ile `X-Ingest-Secret: <INGEST_SECRET değeri>` ekleyin.
   - **TLS/SSL anahtarını açın.** Açmazsanız "HTTPS connector must enable SSL" hatası alırsınız.
5. Connector oluşunca **New Rule** ile kuralı oluşturun:
   ```sql
   SELECT topic, payload, publish_received_at
   FROM "fab/v1/+/status", "fab/v1/+/telemetry", "fab/v1/+/state", "fab/v1/+/event", "fab/v1/+/cmd/ack"
   ```
   Action ayarları:
   - Method: `POST`
   - URL Path: boş
   - Headers: `X-Ingest-Secret` satırını buraya da ekleyin.
   - **Body: boş bırakın.** EMQX, SQL'deki üç alanı JSON olarak gönderir (`payload` metin halinde); backend bu biçimi bekliyor.

> `config` ve `cmd` topic'leri kurala bilerek eklenmedi. Onları zaten sunucu gönderiyor; eklenirlerse kota boşa harcanır.
>
> Serverless, kurala giden topic'in başına `$tenants/<deployment>/` ön ekini ekler. Backend bu ön eki kendisi siler.
>
> Kontrol: kuralın **Metrics** sayfasında *Matched* ve *Action Success* artmalı. Mesaj Firebase'e gelmiyorsa Vercel → **Logs**'ta `ingest: sonuç=...` satırı nedeni gösterir.

### 1.3 Vercel

1. Repoyu GitHub'a koyun ve https://vercel.com/new adresinden içe aktarın.
2. **Root Directory** olarak `server` seçin. Vercel projeyi "multi-service" olarak algılar ve iki servisi [`vercel.json`](vercel.json)'dan okur: `app` (FastAPI, `/api/*`) ve `frontend` (Vite, diğer tüm adresler).
3. **Environment Variables** bölümüne [`.env.example`](.env.example)'daki tüm değerleri girin, `VITE_` ile başlayanlar dahil.
4. **Deploy.** Ardından Vercel adresini EMQX'teki connector URL'ine yazın.
5. `https://<adres>/api/health` adresini açın. Her alan `true` olmalı.
6. Panele `ADMIN_EMAILS`'teki hesapla giriş yapın. Bu hesap ilk girişte otomatik yönetici olur.

Günlük bakım işi (eski ölçümleri silme vb.) `vercel.json`'daki cron ile her gece kendiliğinden çalışır.

---

## 2. Yerel geliştirme

Gerekenler: Python 3.12+, Node 20+, bir Firebase projesi (panel veriyi doğrudan Firebase'den okur).

```bash
cd server/backend
python -m venv .venv
.venv\Scripts\activate                 # Linux/macOS: source .venv/bin/activate
pip install -r requirements-dev.txt
cd ../frontend && npm install
```

`server/.env` dosyasını `.env.example`'dan doldurun. Sonra dört terminal açın:

```bash
# 1) Yerel broker
amqtt                                          # 127.0.0.1:1883'te dinler

# 2) Backend (server/backend klasöründe). .env değerlerini ortam değişkeni olarak verin.
#    EMQX yerine yerel broker'a yayın için:  LOCAL_MQTT_PUBLISH=127.0.0.1:1883
uvicorn app.main:create_app --factory --port 8000

# 3) EMQX webhook'unun taklidi (server klasöründe)
python tools/bridge.py --broker 127.0.0.1:1883 --secret <INGEST_SECRET>

# 4) Sahte merkez ESP
python tools/simulator.py --host 127.0.0.1 --port 1883
```

Paneli açmak için `cd frontend && npm run dev` çalıştırın ve http://localhost:5173 adresine gidin.

### Testler

```bash
cd server/backend
python -m pytest -q
```

Testler Firebase yerine bellekte çalışan bir taklit kullanır. `test_e2e.py` gerçek bir broker, simülatör ve köprüyle tüm zinciri dener.

---

## 3. Veri yapısı (Realtime Database)

| Yol | İçerik |
|---|---|
| `devices/{dev}` | `link` (çevrim içi/dışı), `status`, `state`, `telemetry`, `last_seen_ms` |
| `readings/{dev}/{ts_seq}` | Ham ölçümler (7 gün tutulur) |
| `readings_1min/{dev}/{dakika}` | Dakikalık toplamlar (kalıcı) |
| `events/{dev_boot_seq}` | Tüm olaylar (alarm, RFID, bağlantı…) |
| `actuator_log`, `access_log` | Fan/pencere hareketleri, RFID işlemleri |
| `presence/{id}` | Giriş/çıkış oturumları (`open`, `closed`, `unclosed`) |
| `cards/{uid}` | Kartlar ve oda yetkileri |
| `config/{dev}` | Son gönderilen ayar ve cihazın uygulayıp uygulamadığı |
| `commands/{id}` | Komutlar ve cevapları |
| `roles/{firebase-uid}` | `admin` / `painter` (yalnızca boya odası) / `welder` (yalnızca kaynak odası) |

Tarayıcı sadece okuyabilir, o da rolü olan kullanıcılar için. Yazma işlerini yalnızca backend yapar.

---

## 4. Ücretsiz plan sınırları

| Servis | Sınır | Bizim kullanım |
|---|---|---|
| Firebase Realtime Database (Spark) | 1 GB depolama, ayda 10 GB indirme, 100 eş zamanlı bağlantı | ~13 MB/gün ham veri; 7 günde ~100 MB |
| Vercel Hobby | Ayda 1 milyon fonksiyon çağrısı, cron günde 1 kez | Her MQTT mesajı 1 çağrı. 2 sn'de bir: ~1 çağrı/sn |
| EMQX Serverless | Ayda 1 milyon kural çalışması, 1 milyon oturum-dakikası | Her mesaj 1 kural çalışması |

**Önemli:** 2 saniyelik ölçüm aralığıyla hem Vercel hem EMQX kotası yaklaşık **280 saatlik** kesintisiz çalışmaya yetiyor (ayda ~11,5 gün). Maket sadece test ve sunumda açık kalacağı için bu yeterli. Daha uzun süre açık kalacaksa panelden ölçüm aralığını 5 sn'ye çıkarın; o zaman ayda ~29 güne çıkar.

Firebase'in ücretsiz planında bir sınır aşılırsa o ay için hizmet kapanır, ücret çıkmaz.
