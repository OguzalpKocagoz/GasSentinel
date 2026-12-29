# GasSentinel firmware paketi

Bu üç firmware aynı protokol sürümünü kullanır:

- `central_esp32/central_esp32.ino`: ESP32 merkez, RFID/kapılar, MQTT–HTTP köprüsü.
- `paint_room/paint_room.ino`: Raspberry Pi Pico W boya odası, fan ve sensörler.
- `weld_room/weld_room.ino`: ESP32 kaynak odası, pencere servosu ve sensörler.

Üç `.ino` dosyası ayrı tutulur. Bölüm başlıkları `// --- BASLIK ---` biçimindedir;
oda kimlikleri her yerde `paint-01` ve `weld-01` olarak yazılır. İki oda
personel sayısını merkezdeki `/occupancy?room=...` adresinden alır, aynı
uyarı/tehlike ses desenlerini kullanır ve tehlike varken fanı kapatma veya
pencereyi kapatma isteğini reddeder. Tehlike, manuel kontrolü de geçersiz kılar.
Merkez eski `welding-01` telemetri ve durum mesajlarını okumaya devam eder.

## Yükleme sırası

1. Oda kartlarına kendi dosyalarını yükleyin.
2. Merkez ESP32'ye `central_esp32.ino` yükleyin.
3. Üç cihazı yeniden başlatın; odalar `Bulgur` ağına bağlanıp telemetri gönderdikten sonra merkez yerel IP'lerini öğrenir.
4. Panelden önce **Manuel**, ardından fan/pencere komutu gönderin.

`Bulgur` Wi-Fi ağına bağlanınca `http://192.168.4.1/` adresi internet gerektirmeyen yerel izleme panelini açar. Boya ve kaynak odalarının son ölçümü, alarm seviyesi, kişi sayısı ve merkez bağlantısı burada görünür. Sayfa beş saniyede bir güncellenir; ayrıntılı bulut yönetim paneli ayrı çalışır. Yerel sayfa merkez firmware'ine gömülüdür; `local_panel.h` aynı klasörde kalmalıdır.

Merkez, MQTT komutunu odanın `/command` endpoint'ine aktarır. Oda komutu uygular veya güvenlik nedeniyle reddeder; merkez sonucu `fab/v1/{oda}/cmd/ack` üzerinden buluta yollar. Oda aynı anda `/state` gönderdiği için panelde mod ve aktüatör durumu güncellenir.

## Gerekli Arduino kütüphaneleri

- Merkez ESP32: `PubSubClient`, `MFRC522`, `ESP32Servo`, `ArduinoJson` 7, ESP32 çekirdeğinin `WiFi`, `WebServer`, `HTTPClient`, `LittleFS` bileşenleri.
- Boya Pico W: Arduino-Pico (Earle Philhower), `DHT sensor library`, `ArduinoJson` 7, çekirdeğin `WiFi` ve `WebServer` bileşenleri.
- Kaynak ESP32: `DHT sensor library`, `ESP32Servo`, `ArduinoJson` 7, ESP32 çekirdeğinin `WiFi`, `WebServer`, `HTTPClient` bileşenleri.

## Beklenen seri port doğrulaması

- Merkez: `[MQTT KOMUT] ...` ardından oda çevrimdışı değilse bir ack yayını.
- Oda: `/command` isteğinden sonra mod/aktüatör değişimi.
- Panel komut tablosu: `Bekliyor` → `Uygulandı` veya açıklamalı `Reddedildi`.

Paneldeki fan, pencere, LED, buzzer ve kapı testleri yalnızca manuel modda çalışır. Otomatik moda geçince veya manuel mod 10 dakika sonunda bitince LED/buzzer test ayarları temizlenir; odalar kendi kişi ve sensör mantığına döner. Tehlike seviyesinde fanı kapatma ve pencereyi kapatma komutu cihaz tarafından reddedilir.

Merkez RFID girişinde kartın seçilen oda yetkisini ve odanın
`GET /access-state` yanıtıyla güncel erişilebilirlik/alarm seviyesini denetler.
Çıkış işlemi alarmda ve
bağlantı kesintisinde de serbesttir. Merkez saati eşitlenmemişse bulut komutunu
`no_clock` ile reddeder; süresi dolmuş `exp_ms` için `expired` yanıtı verir.
Oda ayarları sunucunun `thr.warn` ve `thr.danger` alanlarından okunur.

Sahada RFID akışını şu sırayla doğrulayın: tanınmayan kart, yalnızca diğer
odaya yetkili kart, çevrimdışı oda, `danger` seviyesindeki oda ve normal giriş.
İçeride görünen kartın çıkışı, oda çevrimdışıyken ve alarmdayken de kapıyı
açmalıdır. Son olarak NTP yokken ve `exp_ms` geçtikten sonra gönderilen
komutların uygulanmadığını paneldeki yanıt tablosundan kontrol edin.

## Parolalar

Wi-Fi ve MQTT parolaları kodda değil, her klasördeki `secrets.h` dosyasında. Bu dosya `.gitignore`'da olduğu için GitHub'a gönderilmez.

İlk kurulumda her klasörde `secrets.example.h` dosyasını `secrets.h` adıyla kopyalayıp değerleri yazın. `secrets.h` yoksa derleme "secrets.h yok" hatasıyla durur.

Eski parolalar GitHub geçmişinde göründüğü için değiştirilmelidir.

## Otomatik tanılama ve kesmeler

- Merkez GPIO26 (boya) ve GPIO25 (kaynak) butonlarının FALLING kesmeleri yalnızca bayrak yazar. 50 ms debounce, RFID yetkisi ve servo kontrolü ana döngüdedir.
- Kaynak ESP32, Arduino-ESP32 çekirdeği 3.x ile 1 Hz donanım zamanlayıcısı kullanır. ISR saniye sayacını artırır; maruziyet ve buzzer kararı ana döngüde alınır. Eski 2.x çekirdeğinin zamanlayıcı API'si bu kodla uyumlu değildir.
- Oda telemetrisi `sample_seq` ve `sample_ms` (kart açılışından beri ms) içerir. Merkez `center_rx_ms` ve geçerli NTP zamanı varsa `center_rx_epoch_ms` ekler. Kuyruk artık her saniye en fazla 25 kayıt gönderir. Yayın sırasında `center_tx_ms` ve `center_tx_epoch_ms` eklenir. Sunucu aynı boot içindeki merkez uptime değerleriyle `center_queue_ms`, senkron saatlerle `mqtt_to_server_ms` ve `center_to_server_ms` kaydeder. Sonuncusu kuyruk beklemesini de içerir; saat kayması kesin iletim gecikmesi gibi yorumlanmamalıdır.
- Odanın `ms` değeri de varsa sunucu `sample_latest_epoch_ms` hesaplar: örneklemenin gerçekleşmiş olabileceği **en geç** an. Yerel Wi-Fi taşıma süresi bu tahminde bilinmediğinden kesin ölçüm saati değildir.
- Odalar seri porta örnekleme→HTTP başlatma ve HTTP gidiş dönüş sürelerini yazar. İki ayrı cihazın `millis()` değerleri birbirinden çıkarılmaz. NTP yoksa `time_valid=false` ve merkez→sunucu gecikmesi boş olur.
- Bir sonraki pakette önceki isteğin `last_http_rtt_ms` değeri gider; sunucu bunu `previous_http_rtt_ms` olarak saklar. Aynı karttaki örnekleme→gönderme süresi `sample_to_http_ms` olarak kaydedilir. İlk paketteki RTT 0'dır.
- Yönetim panelinde nem kapama/uyarı/tehlike eşikleri oda bazında değişir; ayarlar MQTT üzerinden merkeze, yerel HTTP ile odaya gider. Oda `cfg_ver` durumunu yayımladığında panelde uygulama zamanı kaydedilir. Uyarıda üç net 300 ms bip (300 ms aralıkla) her 10 saniyede bir çalar; arada buzzer sessizdir. Tehlikede ayrı 5 saniyelik pattern kullanılır: 500 ms ses, 500 ms sessizlik, 500 ms ses, 2,5 s ses ve LED yanıp söner.
- `act_delay_ms` ilk telemetride olayın tetikleyici `act_sample_seq` değeriyle gösterilir; sonraki örneklerde tekrarlanmaz. Fan için GPIO komutuna, pencere için servo komutunun bitişine kadar geçen süredir. Ayrı olayların süreleri toplamı değildir. Pencere açısı servo komutundan okunur, gerçek mekanik konum için ayrıca geri bildirim sensörü gerekir.
- Panelin geçmişteki Gecikme testleri sekmesi bu değerleri gösterir. Geçmiş bölümünde kayıt sayısı, ortanca, p95 ve en yüksek süre otomatik hesaplanır; CSV rapora kopyalanabilecek ölçüm satırlarını içerir. `estimated_sample_to_server_ms`, örnekleme→HTTP + **önceki** HTTP RTT/2 + merkez→sunucu toplamıdır; önceki RTT güncel paketin ağ süresini doğrudan ölçmez. Bu istatistikler sadece sunucuya ulaşmış örnekleri kapsar, kayıp oranı değildir.
- Komut yanıtında `center_rx_ms`, varsa `center_rx_epoch_ms`, `room_http_rtt_ms` ve `room_apply_ms` vardır. Sunucu `commands/{id}` altında komut oluşturma→merkeze ulaşma, oda HTTP gidiş dönüşü, merkez→yanıt ve toplam süreyi otomatik tutar. Saat eşzamanı yoksa ilk/son aşama boş görünür. `room_apply_ms` oda kartının uptime değeridir; başka cihazın saatiyle çıkarılmaz.
- Merkezi yerel ağdan `GET http://192.168.4.1/metrics` ile son örnek numaraları, merkeze varış uptime değerleri ve çevrimdışı kuyruk boyutu görülebilir. Sunucuda `diagnostics/telemetry/{oda}` en son iletim ölçümünü tutar; `readings/{oda}` ise her örneğin `diag` alanını saklar.
- Çevrimdışıyken telemetri, durum, RFID/alarm olayları ve komut yanıtları 64 KB LittleFS kuyruğuna eklenir. Kuyruk dolarsa yeni önemli olaylara yer açmak için en eski telemetri/durum kayıtları çıkarılır; önemli kayıtlar korunur. Kuyruk yalnızca önemli kayıtlardan oluşuyorsa yeni kayıt reddedilebilir. Bağlantı dönünce kuyruk saniyede en fazla 25 kayıt gönderir; çıkarılan veya sığmayan örnekler `/metrics` sayaçlarında görünür.

Boya odası Pico W'dir; merkez AP kapalıyken sensör ve buzzer/LED döngüsü bağımsız devam eder. Wi-Fi 10 saniye aralıkla non-blocking yeniden denenir, kapı isteği 5 saniyede bir yapılır ve merkez HTTP bağlantı beklemeleri en fazla 500 ms ile sınırlandırılır. Bağlantı yokken tekrar tekrar "gönderim atlandı" yazılmaz.

Bu ölçümler sahada denendiğinde rapordaki sonuç tablosuna gerçek dağılım (ortanca, p95, kayıp sayısı) yazılmalıdır; yazılım eklenmesi tek başına bir başarı ölçümü değildir. Gaz değerleri sensör kalibrasyonu yapılmadan ppm değildir.
