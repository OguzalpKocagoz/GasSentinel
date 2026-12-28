# MQTT Sözleşmesi (v1)

Merkez ESP (`central-01`) ile sunucu arasındaki mesajların tam tanımı.
Genel resim için `OZET.md`'ye bakın. Bu dosya **kod yazarken referans** olarak hazırlandı.

> Bu dosyada değişiklik gerekirse önce birlikte konuşalım. Tek taraflı değişiklik iki tarafı da bozar.
> Geriye uyumsuz bir değişiklik olursa topic'teki `v1` → `v2` olur.

---

## 0. Şu anki firmware: ne gönderilmeli

Bu bölüm, ESP'lerin **bugün kullandığı kısa formatı** anlatır. Sunucu bunu kabul eder; aşağıdaki mesajları göndermeniz yeterli. Sonraki bölümler tam sözleşmedir: ek alanlar (`boot`, `seq`, `ts`...) tekrar eleme ve kesinti kaydı gibi özellikleri açar.

### Durum

| Mesaj | Topic | Durum (20 Aralık 2026) |
|---|---|---|
| Kaynak odası ölçümü | `fab/v1/welding-01/telemetry` | Geliyor |
| Boya odası ölçümü | `fab/v1/paint-01/telemetry` | **Henüz hiç gelmedi** |
| Kapı geçişi | `fab/v1/central-01/door` | Geliyor |
| Merkez bağlantısı / LWT | `fab/v1/central-01/status` | Geliyor |
| Pencere durumu | `fab/v1/welding-01/state` | **Eksik** |
| Fan durumu | `fab/v1/paint-01/state` | **Eksik** |

### Mesajlar

**Ölçüm** (2 saniyede bir yeterli):
```json
{"v":1,"dev":"room-esp32-02","room":"welding-01","gas":18.50,"temp":24.40,"hum":46.80,"ms":12500}
```

**Pencere ve fan durumu** (her açılıp kapandığında ve ESP bağlandığında, retain açık):
```json
{"v":1,"dev":"room-esp32-02","room":"welding-01","mode":"auto","window":{"deg":90}}
{"v":1,"dev":"room-esp32-01","room":"paint-01","mode":"auto","fan":{"on":true}}
```
`deg`: açık `90`, kapalı `0`. `mode`: `auto` ya da `manual`. Paneldeki Aç / Kapat düğmeleri ancak `mode` `manual` gelince açılır.

**Kapı geçişi** (yalnızca kapı gerçekten açıldığında):
```json
{"v":1,"dev":"central-01","uid":"C0DB2332","door":2,"room":"welding-01","action":"enter","ms":15400}
```
`action`: `enter` ya da `exit`. Reddedilen kart da gönderilecekse `"granted":false` ekleyin; yoksa sunucu kişiyi içeri girmiş sayar.

**Merkez bağlantısı** (bağlanınca `true`; LWT `false`; ikisi de retain):
```json
{"v":1,"dev":"central-01","online":true}
```

### Sunucunun kabul ettiği kısaltmalar

| Siz | Sunucudaki karşılığı |
|---|---|
| `welding-01`, `weld...`, `kaynak...` | `weld-01` |
| `paint...`, `boya...` | `paint-01` |
| `"gas": 18.5` | `"gas":{"raw":18.5,"filt":18.5}` |
| `temp` / `temperature`, `hum` / `humidity` | `temp_c`, `rh` |
| `dev` donanım adı, `room` oda adı | Topic'teki cihazla eşleşen alan esas alınır |

Topic'teki oda ile mesajdaki oda farklıysa mesaj reddedilir. Yeni bir topic eklerseniz haber verin; EMQX kuralına da eklenmesi gerekir.

### Panelden size gelenler

Bunlar **sunucudaki adlarla** gelir. Dikkat: kaynak odası burada `welding-01` değil, **`weld-01`**.

| Topic | İçerik | Bölüm |
|---|---|---|
| `fab/v1/paint-01/cmd`, `fab/v1/weld-01/cmd`, `fab/v1/central-01/cmd` | Komutlar | 6.5 |
| `fab/v1/paint-01/config`, `fab/v1/weld-01/config` | Gaz eşikleri | 6.7 |
| `fab/v1/central-01/config` | Kart listesi; `rooms` içinde de `paint-01` / `weld-01` yazar | 6.7 |

### Gaz seviyesi ve alarm

Siz `level` göndermiyorsanız seviyeyi sunucu hesaplar ve alarm geçmişini kendisi yazar (bölüm 7'deki kurallarla). Eşikler Yönetim sayfasından girilir; girilmemişse uyarı **1500**, tehlike **2500** kullanılır. `level` gönderirseniz alarm olaylarını da (`event`, `type: alarm`) siz göndermelisiniz.

**Cevap beklediğimiz soru:** `gas` önceden 414–755 arasındaydı, şimdi 5 civarında geliyor. Birimi ne, fanı ve pencereyi hangi değerlerde açıyorsunuz? Eşikler bu bilgiyle girilecek. O zamana kadar panel her değeri "Normal" gösterir.

---

## 1. Temel kurallar

1. **Güvenlik kararları cihazda verilir.** Fan, pencere ve kapı izni sunucuya hiç bağlı olmadan çalışmalı. Sunucu sadece izler, kaydeder ve ayar gönderir.
2. **Sunucuya yalnızca merkez bağlanır.** Odalar (`paint-01`, `weld-01`) internete çıkmaz. Odaların verisini merkez iletir.
3. **Tüm mesajlar JSON** ve UTF-8. Alan adları küçük harf ve `snake_case`.
4. **Bilinmeyen alanlar yok sayılır.** Her iki taraf da tanımadığı bir alan görünce hata vermez, sadece atlar. Böylece yeni alan eklemek bir şeyi bozmaz.

---

## 2. Cihazlar

| `dev` | Yer | Donanım |
|---|---|---|
| `paint-01` | Boya odası | Gaz sensörü, sıcaklık/nem, fan |
| `weld-01` | Kaynak odası | Gaz sensörü, sıcaklık/nem, servo pencere |
| `central-01` | Merkez | RFID (MFRC522), 2 oda butonu, broker bağlantısı |

---

## 3. Bağlantı

| Ayar | Değer |
|---|---|
| Adres | `mqtts://<broker>:8883` (TLS zorunlu) |
| Client ID | `central-01` |
| Kullanıcı / şifre | Cihaza özel. Oğuzalp verecek; koda gömülmez, ayrı bir `secrets.h` dosyasında tutulur ve repoya eklenmez. |
| Keepalive | 30 sn |
| Clean session | `true` |
| LWT topic | `fab/v1/central-01/status` |
| LWT mesajı | `{"v":1,"dev":"central-01","online":false}` |
| LWT QoS / retain | 1 / `true` |
| PubSubClient | `setBufferSize(2048)` |

**TLS:** `WiFiClientSecure` + broker'ın CA sertifikası (`setCACert`). `setInsecure()` sadece ilk denemede kullanılabilir, teslimde kullanılmaz.

**Saat:** Wi-Fi bağlanınca NTP ile saat alınmalı (`configTime`). Saat alınamadıysa `ts` alanı `null` gönderilir (bkz. bölüm 5).

**Yeniden bağlanma:** Bağlantı koparsa birkaç saniyede bir tekrar denenir (ör. 2 sn → 4 → 8 → en fazla 30 sn). Deneme **ana döngüyü bloklamamalı**: sensör okuma, fan/pencere ve RFID bu sırada çalışmaya devam eder.

---

## 4. Topic'ler

Hepsi `fab/v1/{dev}/...` biçiminde. `{dev}` verinin **ait olduğu** cihazdır. Örneğin boya odasının ölçümü, merkez gönderse bile `fab/v1/paint-01/telemetry`'ye yazılır.

| Topic | Yön | QoS | Retain | Ne zaman |
|---|---|---|---|---|
| `fab/v1/{dev}/status` | ESP → sunucu | 1 | ✔ | Bağlanınca ve bağlantı durumu değişince |
| `fab/v1/{dev}/telemetry` | ESP → sunucu | 0 | | Her 2 sn'de bir (oda başına) |
| `fab/v1/{dev}/state` | ESP → sunucu | 1 | ✔ | Durum değişince ve yeniden bağlanınca |
| `fab/v1/{dev}/event` | ESP → sunucu | 1 | | Olay olduğunda |
| `fab/v1/central-01/door` | ESP → sunucu | 1 | | Kapı geçişinde (kısa format, bölüm 0). `access` olayının yerine kullanılabilir. |
| `fab/v1/{dev}/cmd` | sunucu → ESP | 1 | | Yönetici komut verdiğinde |
| `fab/v1/{dev}/cmd/ack` | ESP → sunucu | 1 | | Her komuta cevap olarak |
| `fab/v1/{dev}/config` | sunucu → ESP | 1 | ✔ | Ayar değişince |

**Merkez şunlara abone olur:** `fab/v1/+/cmd` ve `fab/v1/+/config` (QoS 1).
Oda için gelen komutu ve ayarı merkez ilgili odaya iletir.

- **QoS 0:** Bir kez gönderilir, kaybolabilir. Sık gelen ölçümler için yeterli.
- **QoS 1:** Ulaştığı onaylanana kadar tekrar gönderilir. Aynı mesaj iki kez gelebilir; sunucu tekrarları eler (bölüm 5).
- **Retain:** Broker o topic'teki son mesajı saklar. Sonradan bağlanan (ör. yeniden başlayan sunucu ya da merkez) son durumu hemen alır.

---

## 5. Ortak alanlar (zarf)

Tam sözleşmede cihazdan çıkan **her** mesajda bulunur (LWT hariç; o sabit ve kısa). Şu anki firmware bunların çoğunu göndermiyor; o durumda zaman olarak mesajın sunucuya geliş anı kullanılır ve aynı mesaj iki kez gelirse iki kez kaydedilebilir.

| Alan | Tip | Anlamı |
|---|---|---|
| `v` | int | Sözleşme sürümü, şimdilik `1` |
| `dev` | string | Verinin ait olduğu cihaz |
| `via` | string | Mesajı yayınlayan cihaz, her zaman `"central-01"` |
| `boot` | string | Merkezin her açılışında üretilen rastgele kimlik (8 hex karakter, ör. `"a3f09c11"`) |
| `seq` | int | Merkezin bu açılışta gönderdiği mesaj sayacı. 1'den başlar, **her mesajda** (hangi topic olursa olsun) 1 artar. |
| `up_ms` | int | Merkez açılalı geçen süre (`millis()`) |
| `ts` | int / null | Gerçek zaman, epoch milisaniye. Saat yoksa `null` |
| `replay` | bool | Sadece internet yokken biriktirilip sonradan gönderilen olaylarda, `true` |

**Tekrar eleme:** Sunucu `(dev, boot, seq)` üçlüsünü benzersiz kabul eder. Aynı üçlüyle gelen ikinci mesaj kaydedilmez.

**`boot` ve `seq` kime ait?** Tamamı **merkeze** ait, oda mesajlarında da merkezinkiler kullanılır. Odaların kendi sayaçlarına gerek yok.

**Biriken olaylar:** Bir olay hafızaya yazılırken `boot`, `seq`, `up_ms` ve `ts` değerleri **o anki** halleriyle saklanır. Sonradan gönderilirken değiştirilmez, sadece `"replay": true` eklenir. Merkez arada yeniden başlasa bile eski olaylar kendi eski `boot` değerleriyle gider.

**Zaman hesabı (sunucu tarafı):** `ts` doluysa o kullanılır. `null` ise sunucu, aynı `boot`'tan gelen ve `ts`'i olan bir mesajı referans alarak `up_ms` farkından zamanı hesaplar. Bu da mümkün değilse mesajın sunucuya geliş zamanı kullanılır ve kayıt "zaman tahmini" olarak işaretlenir.

---

## 6. Mesajlar

Örneklerde zarf alanları sadece ilk örnekte tam yazıldı. Diğerlerinde `...` ile kısaltıldı ama **her mesajda gönderilmeli**.

### 6.1 `status`

Merkez:
```json
{"v":1,"dev":"central-01","via":"central-01","boot":"a3f09c11","seq":1,"up_ms":5120,"ts":1763712000000,
 "online":true,"fw":"1.0.0","rssi":-58}
```

Oda (merkez yayınlar; merkez ile oda arasındaki yerel bağlantının durumu):
```json
{"v":1,"dev":"paint-01","via":"central-01", ..., "online":true}
```

- Merkez bir odadan **10 sn** veri alamazsa o odanın `status`'unu `"online":false` yapar. Veri tekrar gelince `true` yapar.
- Merkezin kendisi koparsa broker LWT'yi yayınlar. Sunucu bu durumda odaları "bilinmiyor" olarak gösterir.

### 6.2 `telemetry` (sadece odalar)

```json
{"v":1,"dev":"paint-01","via":"central-01", ...,
 "gas":{"raw":1834,"filt":1790.4},
 "temp_c":24.6,"rh":41.2,
 "level":"normal"}
```

| Alan | Açıklama |
|---|---|
| `gas.raw` | ADC ham değeri (0–4095) |
| `gas.filt` | Filtrelenmiş değer (ör. hareketli ortalama). Eşikler bu değerle karşılaştırılır. |
| `temp_c`, `rh` | °C ve % bağıl nem. Sensör okunamazsa `null` |
| `level` | Anlık alarm seviyesi (bölüm 7) |

**ppm gönderilmez.** Sensör kalibre edilmediği sürece ppm değeri anlamsız olur.

### 6.3 `state`

Oda:
```json
{"v":1,"dev":"paint-01","via":"central-01", ...,
 "level":"normal","mode":"auto","manual_left_s":null,
 "fan":{"on":false},
 "cfg_ver":3}
```
```json
{"v":1,"dev":"weld-01","via":"central-01", ...,
 "level":"warn","mode":"auto","manual_left_s":null,
 "window":{"deg":90},
 "cfg_ver":3}
```

| Alan | Açıklama |
|---|---|
| `level` | Alarm seviyesi |
| `mode` | `auto` veya `manual` |
| `manual_left_s` | Manuel modda kalan saniye, auto'da `null` |
| `fan.on` | Sadece boya odası |
| `window.deg` | Sadece kaynak odası. `0` = kapalı, `90` = tam açık |
| `cfg_ver` | Odanın uyguladığı son `config` sürümü |

Merkez:
```json
{"v":1,"dev":"central-01","via":"central-01", ...,
 "cfg_ver":7,"buffered":0,"dropped":0,
 "dropped_telemetry":0,"dropped_state":0}
```

| Alan | Açıklama |
|---|---|
| `cfg_ver` | Uygulanan son kart listesi sürümü |
| `buffered` | LittleFS olay kuyruğunun bayt cinsinden boyutu |
| `dropped` | Kuyruk dolduğu için kaydedilemeyen önemli olay sayısı (açılıştan beri) |
| `dropped_telemetry`, `dropped_state` | İnternet kesintisinde atlanan anlık mesaj sayıları |

### 6.4 `event`

Ortak alan: `type`. Türe göre ek alanlar:

| `type` | Hangi `dev` | Ek alanlar |
|---|---|---|
| `alarm` | oda | `from`, `to` (seviyeler), `gas_filt` |
| `actuator` | oda | `target` (`fan` / `window`), `value` (`true`/`false` ya da derece), `cause` (`auto` / `cmd` / `danger_lock` / `manual_timeout`) |
| `sensor_fault` | oda | `sensor` (`gas` / `temp_rh`), `detail` (serbest metin) |
| `access` | `central-01` | `uid`, `room`, `dir`, `granted`, `reason` |
| `link` | `central-01` | `peer` (`paint-01` / `weld-01` / `broker`), `up` (bool) |
| `boot` | `central-01` | `reason` (`power_on` / `watchdog` / `brownout` / `other`), `fw` |

Örnekler:
```json
{"v":1,"dev":"paint-01","via":"central-01", ..., "type":"alarm","from":"normal","to":"warn","gas_filt":1620.0}
{"v":1,"dev":"paint-01","via":"central-01", ..., "type":"actuator","target":"fan","value":true,"cause":"auto"}
{"v":1,"dev":"central-01","via":"central-01", ..., "type":"access","uid":"04A1B2C3","room":"weld-01","dir":"in","granted":true,"reason":"ok"}
{"v":1,"dev":"central-01","via":"central-01", ..., "type":"link","peer":"weld-01","up":false}
```

**`access` alanları:**

| Alan | Açıklama |
|---|---|
| `uid` | Kart UID'i, büyük harf hex, ayraçsız (`"04A1B2C3"`) |
| `room` | Seçilen oda. Butona basılmadıysa `null` |
| `dir` | `in` (giriş), `out` (çıkış), karar verilemediyse `null` |
| `granted` | İzin verildi mi |
| `reason` | Aşağıdaki tablo |

| `reason` | `granted` | Anlamı |
|---|---|---|
| `ok` | true | İzin verildi |
| `unknown_card` | false | Kart listede yok |
| `no_permission` | false | Kartın bu odaya yetkisi yok |
| `room_alarm` | false | Oda `danger`, `warmup`, `fault` veya bilinmeyen seviyede; girişe kapalı |
| `room_offline` | false | Merkez odaya ulaşamıyor, giriş reddedildi |
| `button_timeout` | false | Kart okundu ama 10 sn içinde oda butonuna basılmadı |
| `capacity_full` | false | Merkezin personel kayıt kapasitesi dolu |

Biriken olay yeniden gönderilirken `"replay": true` eklenir.

### 6.5 `cmd`

```json
{"v":1,"id":"c-000123","cmd":"set_fan","args":{"on":true},"exp_ms":1763712030000}
```

| Alan | Açıklama |
|---|---|
| `id` | Komut kimliği. Ack'te aynen geri gönderilir. |
| `cmd` | Komut adı |
| `args` | Komuta göre parametreler |
| `exp_ms` | Son kullanma zamanı (epoch ms). Sunucu genelde "şimdi + 30 sn" gönderir. |

| `cmd` | Hedef | `args` |
|---|---|---|
| `set_mode` | `paint-01`, `weld-01` | `{"mode":"auto"}` veya `{"mode":"manual"}` |
| `set_fan` | `paint-01` | `{"on":true}` / `{"on":false}` |
| `set_window` | `weld-01` | `{"deg":0..90}` |
| `resync` | `central-01` | `{}`. Merkez kendi `state` mesajını yeniden gönderir; odalar periyodik durum yayınına devam eder. |

**Kurallar (cihazda uygulanır):**

1. `exp_ms` geçmişse komut uygulanmaz, ack `expired` döner. Merkezin saati yoksa komut uygulanmaz, ack `rejected` / `no_clock` döner.
2. `set_fan` ve `set_window` sadece `manual` modda kabul edilir. Auto moddaysa ack `rejected` / `auto_mode` döner.
3. Oda `danger` durumundayken **fanı kapatma** ve **pencereyi 90°'nin altına indirme** reddedilir. Ack `rejected` / `danger_lock` döner.
4. Manuel moda geçince 10 dakikalık sayaç başlar. Süre dolunca oda kendiliğinden `auto`ya döner, `state` yayınlar.
5. Oda `danger` seviyesine girerse, mod ne olursa olsun fan açılır ve pencere 90° olur (`actuator`, `cause: danger_lock`).

### 6.6 `cmd/ack`

```json
{"v":1,"dev":"paint-01","via":"central-01", ..., "id":"c-000123","status":"ok","reason":null}
```

| `status` | Anlamı |
|---|---|
| `ok` | Uygulandı |
| `rejected` | Reddedildi, `reason` doldurulur: `auto_mode`, `danger_lock`, `no_clock`, `bad_args`, `unknown_cmd`, `room_offline` |
| `expired` | Süresi geçmişti, uygulanmadı |

### 6.7 `config` (retained)

Merkez için kart listesi:
```json
{"v":1,"ver":7,"cards":[
  {"uid":"04A1B2C3","name":"Ayşe","rooms":["paint-01","weld-01"]},
  {"uid":"04D4E5F6","name":"Mehmet","rooms":["paint-01"]}
]}
```

Odalar için eşikler:
```json
{"v":1,"ver":3,"thr":{"warn":null,"danger":null},"telemetry_s":2}
```

| Alan | Açıklama |
|---|---|
| `ver` | Artan sürüm numarası. Cihaz aynı ya da daha eski `ver` gelirse yok sayar. Sunucu bunu saniye cinsinden zamana göre üretir (ör. `1763712000`), `uint32` ile saklanabilir. |
| `cards` | En fazla ~30 kart (2048 bayt tampona sığması için). `name` panelde ve yerel ekranda gösterilir. |
| `thr.warn`, `thr.danger` | `gas.filt` birimindeki eşikler. **`null` ise cihaz firmware'e gömülü varsayılan eşiği kullanır.** Böylece ayar gelmese bile alarm çalışır. |
| `telemetry_s` | Telemetri aralığı (saniye) |

- Merkez config'i **flash'a kaydeder** (NVS veya LittleFS). Açılışta önce flash'taki sürümü kullanır, internet varsa broker'dan güncelini alır.
- Uyguladıktan sonra ilgili `state` mesajını yeni `cfg_ver` ile yayınlar. Sunucu ayarın ulaştığını buradan anlar.
- Retained olduğu için merkez her bağlandığında güncel config otomatik gelir.

---

## 7. Alarm seviyeleri

| Seviye | Ne zaman | Fan / pencere |
|---|---|---|
| `warmup` | Açılıştan sonraki ısınma süresi (MQ sensörleri için birkaç dakika) | Auto moddaysa kapalı |
| `normal` | `filt < warn` | Kapalı |
| `warn` | `warn ≤ filt < danger` | Auto moddaysa açık |
| `danger` | `filt ≥ danger` | **Her zaman açık**, kapatılamaz |
| `fault` | Gaz sensörü okunamıyor ya da değer mantıksız (ör. sürekli 0 veya 4095) | Güvenli taraf: açık |

**Histerezis:** Seviyeden çıkmak için değerin eşiğin **%10 altına** inmesi gerekir. Örneğin danger eşiği 2500 ise `danger`'dan çıkış 2250'nin altında olur. Böylece değer eşiğin etrafında gidip gelirken fan sürekli açılıp kapanmaz. Cihaz `level` göndermiyorsa sunucu da seviyeyi aynı kuralla hesaplar.

---

## 8. RFID akışı (merkez)

```
Kart okutuldu
  ├─ Listede yok ─────────────────────────► reddet: unknown_card
  └─ 10 sn içinde oda butonu bekle
       ├─ Basılmadı ──────────────────────► reddet: button_timeout
       └─ Basıldı (oda seçildi)
            ├─ Kart bu odada "içeride" mi?
            │    └─ Evet ─────────────────► İZİN: dir=out (çıkış her zaman serbest)
            ├─ Kartın odaya yetkisi yok ──► reddet: no_permission
            ├─ Odaya ulaşılamıyor ────────► reddet: room_offline
            ├─ Oda danger durumunda ──────► reddet: room_alarm
            └─ ───────────────────────────► İZİN: dir=in
```

Merkez giriş kararından hemen önce odanın yerel `GET /access-state` adresinden
`room` ve `level` okur. Yanıt alınmazsa giriş reddedilir; `warmup`, `fault` ve
bilinmeyen seviyeler de güvenli tarafta `room_alarm` sayılır. Çıkış bu sorguya
bağlı değildir.

- Kimin hangi odada olduğunu merkez RAM'de tutar ("inside" listesi) ve `state` ile paylaşır. Kalıcı kayıt sunucudadır.
- Merkez yeniden başlarsa "inside" listesi boşalır. Bu durumda kart okutan kişi giriş olarak kaydedilir. Sunucu, karşılığı olmayan eski girişleri "kapanmadı" olarak işaretler.
- Çıkış alarmda da serbesttir: alarm anında odadan çıkmak engellenmez.

---

## 9. İnternet kesintisi

**Kesintide:**
- `event` ve `cmd/ack` mesajları LittleFS'teki 64 KB kuyruğa yazılır. Kuyruk dolarsa yeni olay kaydedilemez ve `dropped` 1 artar.
- `telemetry` biriktirilmez.
- `status` ve `state` biriktirilmez. Bağlantı gelince güncel halleri gönderilir.

**Bağlantı geri gelince sırayla:**
1. `central-01/status` → `"online":true` (LWT'nin yazdığı `false`'u ezer)
2. Merkezin `state`'i; odalar bağlıysa kendi periyodik `state` mesajlarını gönderir.
3. Biriken olaylar, **eskiden yeniye**, `"replay":true` ile yayınlanır.
4. Yeni telemetri akışı devam eder.

Mevcut PubSubClient firmware'i yayınlarda QoS 0 kullanır; `publish()` başarısı broker PUBACK'i değildir. Kritik olaylar çevrimdışıyken saklanır, ancak ağ üzerindeki kesin teslim garantisi için QoS 1 destekleyen bir istemci ve PUBACK sonrası kuyruktan silme gerekir.

---

## 10. Sürüm geçmişi

| Sürüm | Tarih | Değişiklik |
|---|---|---|
| v1 | 2026-11 | İlk sürüm |
| v1 | 2026-12-20 | Bölüm 0 eklendi: firmware'in kısa formatı, `door` topic'i, sunucunun hesapladığı seviye ve alarm. Geriye uyumlu. |
