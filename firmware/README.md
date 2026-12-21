# GasSentinel firmware paketi

Bu üç firmware aynı protokol sürümünü kullanır:

- `central_esp32/central_esp32.ino`: ESP32 merkez, RFID/kapılar, MQTT–HTTP köprüsü.
- `paint_room/paint_room.ino`: Raspberry Pi Pico W boya odası, fan ve sensörler.
- `weld_room/weld_room.ino`: ESP32 kaynak odası, pencere servosu ve sensörler.

## Yükleme sırası

1. Oda kartlarına kendi dosyalarını yükleyin.
2. Merkez ESP32'ye `central_esp32.ino` yükleyin.
3. Üç cihazı yeniden başlatın; odalar `Bulgur` ağına bağlanıp telemetri gönderdikten sonra merkez yerel IP'lerini öğrenir.
4. Panelden önce **Manuel**, ardından fan/pencere komutu gönderin.

Merkez, MQTT komutunu odanın `/command` endpoint'ine aktarır. Oda komutu uygular veya güvenlik nedeniyle reddeder; merkez sonucu `fab/v1/{oda}/cmd/ack` üzerinden buluta yollar. Oda aynı anda `/state` gönderdiği için panelde mod ve aktüatör durumu güncellenir.

## Gerekli Arduino kütüphaneleri

- Merkez ESP32: `PubSubClient`, `MFRC522`, `ESP32Servo`, ESP32 çekirdeğinin `WiFi`, `WebServer`, `HTTPClient`, `LittleFS` bileşenleri.
- Boya Pico W: Arduino-Pico (Earle Philhower), `DHT sensor library`, çekirdeğin `WiFi` ve `WebServer` bileşenleri.
- Kaynak ESP32: `DHT sensor library`, `ESP32Servo`, ESP32 çekirdeğinin `WiFi`, `WebServer`, `HTTPClient` bileşenleri.

## Beklenen seri port doğrulaması

- Merkez: `[MQTT KOMUT] ...` ardından oda çevrimdışı değilse bir ack yayını.
- Oda: `/command` isteğinden sonra mod/aktüatör değişimi.
- Panel komut tablosu: `Bekliyor` → `Uygulandı` veya açıklamalı `Reddedildi`.

Manuel mod 10 dakika sonra otomatik moda döner. Tehlike seviyesinde fanı kapatma ve pencereyi kapatma komutu cihaz tarafından reddedilir.

## Güvenlik

Firmware içindeki Wi-Fi ve MQTT parolaları örnek dosyalarda düz metindir. Bunlar bu konuşmada paylaşılmış olduğundan üretimden önce parolaları değiştirin; tercihen `secrets.h` gibi sürüm kontrolü dışında tutulan bir dosyaya taşıyın.
