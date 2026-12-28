# Otomatik test ve gecikme kayitlari

Sistem gercek donanimla calisirken kayitlari kendisi uretir; bu belge ornek olcum sonucu **iddia etmez**.

| Asama | Kaydedilen yer | Olcum |
|---|---|---|
| Oda sensor orneklemesi | `readings/{oda}/{kayit}/diag` | `sample_seq`, oda uptime `sample_ms`, `sample_to_http_ms` |
| Oda → merkez HTTP | Ayni `diag` ve oda seri portu | Onceki istegin `previous_http_rtt_ms`; ilk pakette 0 |
| Merkezde kabul | Ayni `diag`; `GET /metrics` | `center_rx_ms` ve NTP varsa `center_rx_epoch_ms` |
| Merkez → sunucu | Ayni `diag` ve `diagnostics/telemetry/{oda}` | `server_rx_epoch_ms`, `center_to_server_ms`, `time_valid` |
| Sunucu → merkez → oda → sunucu komutu | `commands/{id}` | `created_ms`, `ack_ms`, `end_to_end_ms`, `room_http_rtt_ms`, kartlarin ayri uptime degerleri |

`sample_latest_epoch_ms` orneklemenin en gec gercek zaman tahminidir: merkez alis saati eksi odanin gonderime kadarki gecen suresi. Oda ile merkez arasindaki tek yonlu iletim suresi bilinmediginden kesin olcum anini vermez. Farkli kartlarin `millis()` degerleri birbirinden cikarilmaz.

`end_to_end_ms = ack_ms - created_ms` sunucu tarafindaki ayni saati kullanir. Merkez → sunucu suresine offline kuyruk beklemesi dahildir. NTP gecersizse `time_valid=false`, `center_to_server_ms` hesaplanmaz. `room_http_rtt_ms` bir gidiş dönüş süresidir; tek yönlü gecikme olarak etiketlenmez. Servo icin `room_apply_ms` hedefin ayarlandigi andir, kapinin/pencerenin fiziksel olarak son konuma ulastigi an degildir.

Sunumdan once gercek kayitlardan her asama icin sayi, ortanca ve p95 hesaplayin; `time_valid=false` kayitlarini merkez → sunucu gecikme istatistiklerine katmayin. Veri yoksa sayi uydurmak yerine "olcum yapilmadi" yazin. Kesinti deneyi icin interneti kesin, kuyruk boyutunu `/metrics` ile izleyin, baglanti donunce sunucu alis saati ile merkez alis saati farkinin buyudugunu kontrol edin. Oda → merkez yerel HTTP calismaya devam etmelidir.
