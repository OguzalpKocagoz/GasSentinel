"""Sunucu → ESP: EMQX Cloud REST API ile MQTT mesajı yayınlama (POST {api}/publish)."""
import json
import logging

import httpx

log = logging.getLogger("publisher")


class EmqxPublisher:
    def __init__(self, api_url: str, app_id: str, app_secret: str):
        self.url = api_url.rstrip("/") + "/publish"
        self.auth = (app_id, app_secret)

    @property
    def configured(self) -> bool:
        return bool(self.url and self.auth[0] and self.auth[1])

    def publish(self, topic: str, payload: dict, retain: bool = False) -> bool:
        if not self.configured:
            log.warning("EMQX API ayarlanmamış, yayınlanamadı: %s", topic)
            return False
        body = {"topic": topic, "qos": 1, "retain": retain,
                "payload": json.dumps(payload, ensure_ascii=False, separators=(",", ":"))}
        try:
            r = httpx.post(self.url, json=body, auth=self.auth, timeout=8)
        except httpx.HTTPError as e:
            log.error("EMQX'e ulaşılamadı: %s", e)
            return False
        # 200: iletildi, 202: şu an abone yok (retained mesaj yine de saklanır)
        if r.status_code in (200, 202):
            return True
        log.error("EMQX yayın hatası %s: %s", r.status_code, r.text[:300])
        return False


class LocalMqttPublisher:
    """Sadece yerel geliştirme: EMQX REST API yerine yerel broker'a doğrudan yayın.
    paho-mqtt gerektirir (requirements-dev.txt); Vercel'de kullanılmaz."""

    configured = True

    def __init__(self, host: str, port: int):
        self.host, self.port = host, port

    def publish(self, topic: str, payload: dict, retain: bool = False) -> bool:
        import paho.mqtt.publish as mqtt_publish
        try:
            mqtt_publish.single(topic, json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
                                qos=1, retain=retain, hostname=self.host, port=self.port,
                                client_id=f"fab-backend-pub-{id(self) % 10000}")
            return True
        except Exception as e:  # noqa: BLE001
            log.error("yerel broker'a yayınlanamadı: %s", e)
            return False


class FakePublisher:
    def __init__(self):
        self.published: list[tuple[str, dict, bool]] = []
        self.ok = True
        self.configured = True

    def publish(self, topic: str, payload: dict, retain: bool = False) -> bool:
        if self.ok:
            self.published.append((topic, payload, retain))
        return self.ok
