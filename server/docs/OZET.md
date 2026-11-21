# Akıllı Fabrika: Proje Özeti

**Dağıtık IoT Gaz Maruziyet ve Personel Takip Sistemi** (Gömülü Sistemler dersi, ekip projesi)

Bu doküman, ekipteki herkesin aynı resmi görmesi için yazıldı. Tüm sistemin nasıl çalıştığını, kimin neyi yaptığını ve sizden neye ihtiyaç olduğunu anlatıyor. MQTT mesajlarının teknik ayrıntıları `docs/protocol.md` dosyasında.

---

## Kısaca

- Karton bir maket üzerinde iki oda var: **boya odası** ve **kaynak odası**. Ortada da bir **merkez** var.
- Her odada bir ESP32 gazı ölçüyor. Tehlike olursa **kendi başına** önlem alıyor: boya odasında fan açılıyor, kaynak odasında pencere açılıyor.
- Merkezdeki ESP32 odalardan veri topluyor, RFID kartla odaya giriş izni veriyor ve verileri internetteki sunucuya gönderiyor.
- Sunucu verileri kaydediyor ve bir web panelinde gösteriyor.
- **İnternet kesilse bile sistem çalışmaya devam ediyor.** Sunucu sadece izliyor ve kaydediyor; güvenlik kararlarını vermiyor.

> Bu bir eğitim maketidir, sertifikalı bir gaz algılama sistemi değildir.

---

## 1. Maket

```
   BOYA ODASI          MERKEZ KONTROL          KAYNAK ODASI
   ESP32 (paint-01)    ESP32 (central-01)      ESP32 (weld-01)
   - gaz sensörü       - RFID okuyucu          - gaz sensörü
   - sıcaklık/nem      - 2 buton (oda seçimi)  - sıcaklık/nem
   - fan                                       - servo pencere
```

Cihaz adları (kodda ve mesajlarda bu adlar kullanılacak): `paint-01`, `central-01`, `weld-01`.

---

## 2. Kim ne yapıyor?

| Kişi | Sorumluluk |
|---|---|
| **Oğuzalp** | Sunucu tarafı: MQTT broker, backend, veritabanı, web paneli. Ayrıca merkez ESP ile sunucu arasındaki mesaj formatı (`docs/protocol.md`). |
| **ESP ekibi** | Üç ESP'nin yazılımı: sensörler, fan ve servo kontrolü, RFID, odalar ile merkez arasındaki haberleşme, merkezin sunucuya bağlanması. |

ESP kodlarını ben yazmıyorum. Aramızdaki bağlantı noktası `docs/protocol.md`: merkez ESP o dosyadaki formatta mesaj gönderdiği sürece iki taraf birbirinden bağımsız ilerleyebilir.

---

## 3. Sistem nasıl çalışıyor?

### İnternet varken

```
[Boya ESP] ───┐
              ├──► [Merkez ESP] ──MQTT──► EMQX Cloud (broker) ──► Vercel (backend) ──► Firebase (veritabanı)
[Kaynak ESP] ─┘                                                                              │
                                                                       Web paneli (Vercel) ◄─┘
```

- Odalar verilerini merkeze gönderir. Merkez de bunları sunucuya iletir.
- Sunucu merkeze kart listesini, eşik değerlerini ve elle verilen komutları (ör. "fanı aç") gönderir.
- Web paneli her yerden açılabilir.

### İnternet yokken

- Odalar fanı ve pencereyi yönetmeye devam eder (bu zaten her zaman odanın kendi işi).
- Merkez, daha önce hafızasına kaydettiği kart listesiyle RFID kararlarını vermeye devam eder.
- Önemli **olaylar** (RFID girişleri, alarmlar) merkezin hafızasında birikir. En fazla yaklaşık 500 olay tutulur.
- Sürekli gelen sensör ölçümleri (telemetri) biriktirilmez; bu arada kaybolmaları sorun değil.
- Web paneli merkezi **çevrim dışı** olarak gösterir.

### İnternet geri gelince

1. Merkez "tekrar çevrim içiyim" mesajı gönderir.
2. Odaların güncel durumunu gönderir.
3. Biriken olayları eskiden yeniye doğru gönderir (bu mesajlarda `replay: true` olur).
4. Aynı mesaj iki kez gelirse sunucu bunu fark eder ve bir kez kaydeder.

### En önemli kural

**Sunucu güvenlik kararı vermez.** Fanın açılması, pencerenin açılması ve kapı izni sunucu olmadan da çalışmalı. Sunucu kapalıyken bile maket güvenli davranmalı.

---

## 4. Teknoloji seçimleri

| Konu | Seçim | Neden? |
|---|---|---|
| Haberleşme | **MQTT** | Cihaz koptuğunda broker bunu otomatik bildirir. Son durumu saklayabilir. Mesajın ulaştığından emin olma seçeneği var. |
| Broker | **EMQX Cloud Serverless** | Ücretsiz; TLS ve kullanıcı girişi hazır. Gelen mesajları webhook ile backend'e iletebiliyor (Vercel sürekli açık bir bağlantı tutamadığı için bu şart). |
| Bağlantı güvenliği | **TLS** ile şifreli MQTT, port **8883** | Veri internetten geçiyor, şifreli olmalı. |
| Backend | **Python FastAPI**, **Vercel**'de | Webhook'u alır, veriyi doğrular ve kaydeder; kart, eşik ve komutları EMQX üzerinden cihaza gönderir. |
| Veritabanı | **Firebase Realtime Database** | Ücretsiz planında işlem sınırı yok (Firestore'da günde 20 bin yazma sınırı var, bize yetmez). Tarayıcı veriyi canlı dinleyebiliyor. |
| Giriş | **Firebase Authentication** | E-posta + parola; roller: yönetici / izleyici. |
| Web arayüzü | **React + Chart.js**, Vercel'de | Grafikler ve canlı panel için. |

Hepsinin ücretsiz planı kullanılıyor. Sınırlar ve kurulum adımları: `server/README.md`.

### Sunum günü riski

Bu mimaride sunucu tarafının tamamı bulutta. **Sunumda internet yoksa panel açılmaz.** Maketin kendisi (fan, pencere, RFID) internetsiz de çalışır; sadece panelde izleyemeyiz. Önlemler:

- Sunum için internetli bir telefon hotspot'u hazır olsun (ESP'ler de aynı hotspot'a bağlanır).
- İstenirse merkez ESP'de basit bir yerel durum sayfası olabilir (ESP ekibinin kararı).

---

## 5. Wi-Fi hakkında dikkat

- ESP32 sadece **2.4 GHz** Wi-Fi'ye bağlanabilir.
- Üniversite Wi-Fi'si (eduroam, giriş sayfası açılan ağlar) büyük ihtimalle **çalışmaz**.
- Önerimiz: **telefon hotspot'u** (iPhone'da "Maksimum Uyumluluk" açık olmalı) ya da internetli bir router.
- Wi-Fi'ye bağlı olmak internete bağlı olmak demek değil. Odalar ile merkez arasındaki iletişim için Wi-Fi yeterli; sunucuya ulaşmak için internet gerekir.

---

## 6. Merkez ESP ile sunucu arasındaki mesajlar

Bu bölüm bir özet. Kod yazarken **`docs/protocol.md`** esas alınmalı.

### Bağlantı ayarları

| Ayar | Değer |
|---|---|
| Adres | `mqtts://<broker>:8883` |
| Client ID | `central-01` |
| Kullanıcı / şifre | Cihaza özel, ben vereceğim |
| Keepalive | 30 sn |
| Clean session | `true` |
| Kopma mesajı (LWT) | `fab/v1/central-01/status` → `{"online":false}`, retained |
| PubSubClient tamponu | `setBufferSize(2048)` |

**LWT nedir?** Merkez bağlanırken broker'a bir "vasiyet" mesajı bırakır. Merkez beklenmedik şekilde koparsa broker bu mesajı kendisi yayınlar; panel de merkezi çevrim dışı gösterir.

### Topic'ler (mesaj kanalları)

`{dev}` yerine cihaz adı gelir (`paint-01`, `weld-01`, `central-01`).

| Topic | Kimden kime | Ne için | QoS | Retain |
|---|---|---|---|---|
| `fab/v1/{dev}/status` | ESP → sunucu | Çevrim içi / dışı bilgisi | 1 | ✔ |
| `fab/v1/{dev}/telemetry` | ESP → sunucu | Düzenli sensör ölçümleri | 0 | |
| `fab/v1/{dev}/state` | ESP → sunucu | Güncel durum (alarm seviyesi, fan, pencere) | 1 | ✔ |
| `fab/v1/{dev}/event` | ESP → sunucu | Olaylar (alarm, RFID, arıza vb.) | 1 | |
| `fab/v1/{dev}/cmd` | sunucu → ESP | Komutlar | 1 | |
| `fab/v1/{dev}/cmd/ack` | ESP → sunucu | Komut alındı / uygulandı cevabı | 1 | |
| `fab/v1/{dev}/config` | sunucu → ESP | Kart listesi ve eşik değerleri | 1 | ✔ |

- **QoS 0:** gönder ve unut, kaybolabilir (sık gelen ölçümler için yeterli).
- **QoS 1:** ulaşana kadar tekrar denenir (önemli mesajlar için).
- **Retain:** broker son mesajı saklar; sonradan bağlanan da son durumu hemen görür.

Odalar internete doğrudan bağlanmadığı için **oda verilerini de merkez gönderir.** Örneğin boya odasının ölçümünü `fab/v1/paint-01/telemetry`'ye yazar ve mesaja `"via":"central-01"` ekler.

### Her mesajda bulunan alanlar

| Alan | Anlamı |
|---|---|
| `v` | Mesaj formatı sürümü |
| `dev` | Verinin ait olduğu cihaz |
| `via` | Mesajı ileten cihaz |
| `boot` | Cihaz her açıldığında değişen bir kimlik |
| `seq` | Her mesajda bir artan sayaç |
| `up_ms` | Cihaz açılalı kaç milisaniye geçti |
| `ts` | Gerçek zaman (epoch ms). Saat bilinmiyorsa `null` |

`boot` + `seq` sayesinde sunucu aynı mesajın iki kez geldiğini anlayabiliyor.

### Değer listeleri

- **Alarm seviyeleri:** `warmup` (sensör ısınıyor) → `normal` → `warn` (uyarı) → `danger` (tehlike). Sensör arızasında `fault`.
- **Olay türleri:** `alarm`, `actuator` (fan/pencere hareketi), `sensor_fault`, `access` (RFID), `link` (bağlantı), `boot` (açılış).
- **RFID sonuçları:** `ok`, `unknown_card` (tanınmayan kart), `no_permission` (yetki yok), `room_alarm` (odada alarm var), `room_offline` (odaya ulaşılamıyor), `button_timeout` (oda butonuna basılmadı).

### Komutlar

| Komut | Ne yapar |
|---|---|
| `set_mode` | `auto` veya `manual` moda geçer |
| `set_fan` | Fanı açar / kapatır |
| `set_window` | Pencereyi verilen dereceye getirir |
| `resync` | Merkez güncel durumu baştan gönderir |

Komut kuralları:

- Her komutun bir son kullanma zamanı var (`exp_ms`). Süresi geçmiş komut uygulanmaz.
- Oda `danger` durumundayken **fanı kapat** ve **pencereyi kapat** komutları cihazda reddedilir.
- Manuel mod 10 dakika sonra kendiliğinden `auto`ya döner.

### Gaz verisi

- `gas.raw`: ADC'den okunan ham değer
- `gas.filt`: filtrelenmiş değer
- **ppm gönderilmiyor.** Eşik değerleri, sensör seçilip kalibre edildikten sonra sunucudan `config` ile gönderilecek. O zamana kadar eşikler `null`.

---

## 7. Personel takibi nasıl çalışıyor?

Tek bir RFID okuyucuyla birinin odaya gerçekten girip girmediğini kesin bilemeyiz. Bu yüzden kişinin **"buradayım" beyanını** kaydediyoruz:

1. **Giriş:** Kişi kartını okutur, gireceği odanın butonuna basar. İzin verilirse "odada" olarak işaretlenir.
2. **Çıkış:** Odadayken tekrar kart okutur ve aynı butona basar. Çıkış kaydedilir.
3. **Unutulan çıkış:** Uzun süre (ör. 8 saat) çıkış yapılmazsa kayıt "kapanmadı" olarak işaretlenir.
4. **Alarm anında:** Panelde "şu an bu odada olduğunu bildiren kişiler" listesi gösterilir.

**İzin kararını merkez ESP verir.** Sunucu sadece kayıt tutar ve kart/yetki listesini yönetir.

---

## 8. Web paneli

**Ana ekran**
- İki odanın canlı gaz, sıcaklık ve nem değerleri
- Her odanın güvenlik durumu (alarm seviyesine göre renkli)
- Fan açık mı, pencere açık mı
- Merkez ve odaların bağlantı durumu
- Son RFID işlemleri
- Şu an odalarda olan kişiler

**Geçmiş**
- Sensör grafikleri
- Eşik aşımları
- Fan ve pencere hareketleri
- RFID kayıtları
- Bağlantı kopmaları

**Yönetim** (sadece giriş yapan yönetici)
- Eşik ayarları
- Kart ve oda yetkileri
- Elle fan/pencere kontrolü, auto/manuel mod

Panel internete açık olduğu için HTTPS ve giriş ekranı zorunlu.

---

## 9. ESP ekibi için teknik notlar

Önemli olanlar başta:

1. **Gaz sensörünü ADC1 pinine bağlayın.** ADC2 pinleri Wi-Fi açıkken çalışmıyor.
2. **5V çıkışlı MQ modüllerinde gerilim bölücü kullanın.** ESP32'nin ADC'si en fazla 3.3V okuyabilir.
3. **Kart listesini ve eşikleri flash'a kaydedin** (NVS veya LittleFS). İnternetsiz çalışma buna dayanıyor.
4. **Ana döngüde `delay()` ile beklemeyin.** Wi-Fi/MQTT bağlantısı koparsa yeniden bağlanma denemeleri sensör okumayı ve fan kontrolünü durdurmamalı.
5. **TLS için** `WiFiClientSecure` kullanın ve broker'ın CA sertifikasını ekleyin.
6. **PubSubClient tamponunu büyütün:** `setBufferSize(2048)`. Varsayılan tampon kart listesi için küçük.
7. **MQ sensörleri ısınma süresi ister.** Bu sürede alarm seviyesi `warmup` olarak gönderilmeli.

---

## 10. Test için simülatör

Gerçek ESP'ler hazır olmadan sunucuyu test edebilmek için sahte bir merkez ESP yazdım: `tools/simulator.py`. ESP ekibi de beklenen mesaj formatını görmek için kullanabilir.

Komutlar `server/` klasöründen çalıştırılır:

```bash
pip install paho-mqtt

# Broker'a bağlanmadan, gönderilecek mesajları ekrana yazar
python tools/simulator.py --dry-run

# Aynısı, ama 2 sn'de bir gelen ölçümleri gizler (olayları görmek kolaylaşır)
python tools/simulator.py --dry-run --hide-telemetry

# Bulut broker'a bağlanır
python tools/simulator.py --host <broker> --port 8883 --tls --user central-01 --password <şifre>
```

Çalışırken harfi yazıp Enter'a basın:

| Tuş | Ne olur |
|---|---|
| `g` | Boya odasında gaz sızıntısı → `warn` → fan açılır → `danger` → fan kilitlenir → gaz tahliye olur |
| `w` | Aynısı kaynak odasında, fan yerine pencere |
| `r` | Rastgele bir RFID işlemi (izin, red, giriş/çıkış) |
| `l` | Boya odasının merkezle bağlantısını keser / açar (10 sn sonra `room_offline`) |
| `o` | 20 sn internet kesintisi (olaylar birikir, sonra `replay` ile gönderilir) |
| `s` | Odaların ve merkezin güncel durumunu yazar |
| `q` | Çıkış |

İlk 10 sn sensörler `warmup` durumundadır. Eşikler sunucudan gelmediği için simülatör varsayılan değerleri kullanır (warn 1500, danger 2500).

Simülatör sunucudan gelen komutlara ve ayarlara da `protocol.md`'deki kurallarla cevap verir (manuel mod, danger kilidi, süresi geçmiş komut vb.).

Durum: Yerel bir broker ve backend ile uçtan uca test edildi; gaz alarmı, komut kuralları, kart listesi ve kesinti/replay senaryoları doğrulandı. EMQX Cloud ile henüz denenmedi.

---

## 11. Nerdeyiz?

**Bitenler (sunucu tarafı)**
- [x] Mimari kararlar
- [x] Mesaj formatı (`docs/protocol.md`)
- [x] Simülatör (`tools/simulator.py`)
- [x] Backend (Vercel): EMQX webhook'undan gelen veriyi doğrulama, tekrar eleme, Firebase'e yazma
- [x] Canlı panel (Firebase'den doğrudan)
- [x] Geçmiş grafikleri, alarm, fan/pencere ve bağlantı kayıtları
- [x] RFID kayıtları, kart/yetki yönetimi, personel takibi
- [x] Eşik ayarları ve elle komutlar (cevaplarıyla birlikte)
- [x] Firebase ile giriş (yönetici / izleyici), güvenlik kuralları
- [x] Testler: birim, API ve yerel broker + simülatör ile uçtan uca

**Sıradakiler**
- [ ] Mesaj formatını ESP ekibiyle birlikte onaylamak
- [ ] Firebase, EMQX Cloud ve Vercel hesaplarını açıp yayına almak (adımlar `server/README.md`'de)
- [ ] Simülatörle bulutta ilk deneme (EMQX webhook'unun mesaj biçimi burada doğrulanacak)
- [ ] Gerçek merkez ESP ile ilk bağlantı testi
- [ ] Sensör kalibre edilince eşikleri panelden girmek

Sunucuyu kurma ve çalıştırma: `server/README.md`.

---

## 12. Karar bekleyen konular

| Konu | Kim karar verecek | Önerim |
|---|---|---|
| Gaz sensörü modeli (eşik değerleri buna bağlı) | ESP ekibi | – |
| Sensör ölçümleri ne sıklıkla gönderilsin? | Birlikte | 2 saniyede bir |
| Oda çevrim dışıyken biri girmek isterse ne olsun? | Birlikte | Reddedilsin |
| Broker sağlayıcısı | Oğuzalp | **Karar verildi: EMQX Cloud Serverless** |
| Barındırma ve veritabanı | Oğuzalp | **Karar verildi: Vercel + Firebase Realtime Database** |
| Backend dili | Oğuzalp | **Karar verildi: Python** (FastAPI) |

**ESP ekibinden ilk ihtiyacım:** `docs/protocol.md`'yi okuyup itiraz ettiğiniz ya da anlamadığınız noktaları bana iletmeniz. Bu dosya onaylanınca iki taraf bağımsız ilerleyebilir.

---

<details>
<summary>Ek: Veritabanı yapısı (sunucu tarafı, bilgi amaçlı)</summary>

Firebase Realtime Database'deki ana düğümler:

| Düğüm | İçerik |
|---|---|
| `devices` | Cihazların son durumu, son veri zamanı, çevrim içi bilgisi |
| `readings` | Ham sensör ölçümleri (7 gün tutulur) |
| `readings_1min` | Dakikalık toplamlar (kalıcı) |
| `events` | Alarm, arıza, RFID ve bağlantı olayları |
| `actuator_log` | Fan ve pencere hareketleri |
| `access_log` | Giriş denemeleri ve sonuçları |
| `presence` | Giriş/çıkış kayıtları |
| `cards` | RFID kartlar ve oda yetkileri |
| `config` | Gönderilen son eşik ve kart listesi sürümü |
| `commands` | Gönderilen komutlar ve cevapları |
| `roles` | Panel kullanıcılarının rolleri |

- Aynı olayın tekrar kaydedilmesi, olayın `dev_boot_seq` kimliğiyle engellenir.
- Mesajda `ts` varsa o kullanılır; yoksa zaman, `up_ms` ile aynı açılıştaki başka bir mesajdan hesaplanır.

</details>

<details>
<summary>Ek: Sunucu klasör yapısı</summary>

```
server/
├─ README.md                 # kurulum ve çalıştırma
├─ vercel.json               # Vercel ayarları (yönlendirme, günlük bakım)
├─ requirements.txt          # Python paketleri
├─ database.rules.json       # Firebase güvenlik kuralları
├─ api/index.py              # Vercel'in çalıştırdığı giriş dosyası
├─ backend/app/
│  ├─ main.py                # FastAPI uygulaması
│  ├─ ingest.py              # mesaj doğrulama, tekrar eleme, kayıt
│  ├─ control.py             # kart listesi, eşikler, komutlar
│  ├─ maintenance.py         # eski veri silme
│  ├─ store.py               # Firebase erişimi
│  ├─ identity.py, auth.py   # giriş ve roller
│  ├─ publisher.py           # EMQX'e mesaj gönderme
│  └─ api/                   # REST uç noktaları
├─ frontend/                 # web paneli (React)
├─ tools/
│  ├─ simulator.py           # sahte merkez ESP
│  └─ bridge.py              # yerelde EMQX webhook'unun taklidi
└─ docs/
   ├─ protocol.md            # mesaj formatı
   └─ OZET.md                # bu dosya
```

</details>
