#!/usr/bin/env python3
"""
Yerel geliştirme için EMQX webhook'unun taklidi: bir MQTT broker'ındaki mesajları
backend'in /api/ingest adresine POST eder.

    python tools/bridge.py --broker 127.0.0.1:1883 --url http://127.0.0.1:8000/api/ingest --secret <INGEST_SECRET>

Bulutta buna gerek yok; orada EMQX'in HTTP Server entegrasyonu aynı işi yapar.
"""
import argparse
import json
import time
import urllib.request

import paho.mqtt.client as mqtt

TOPICS = [(f"fab/v1/+/{k}", 1) for k in ("status", "telemetry", "state", "event", "cmd/ack")]


def make_forwarder(url: str, secret: str):
    def forward(topic: str, payload: bytes, broker_ts: int):
        body = json.dumps({"topic": topic, "payload": payload.decode("utf-8", "replace"),
                           "publish_received_at": broker_ts}).encode()
        req = urllib.request.Request(url, data=body, method="POST",
                                     headers={"Content-Type": "application/json", "X-Ingest-Secret": secret})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001
            print(f"iletilemedi {topic}: {e}", flush=True)
            return None
    return forward


def run(broker: str, forward, client_id: str = "fab-bridge"):
    host, _, port = broker.partition(":")
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
    c.on_connect = lambda cl, *_: cl.subscribe(TOPICS)
    c.on_message = lambda cl, ud, m: forward(m.topic, m.payload, int(time.time() * 1000))
    c.connect(host, int(port or 1883), keepalive=30)
    return c


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--broker", default="127.0.0.1:1883")
    ap.add_argument("--url", default="http://127.0.0.1:8000/api/ingest")
    ap.add_argument("--secret", required=True)
    a = ap.parse_args()
    client = run(a.broker, make_forwarder(a.url, a.secret))
    print(f"köprü çalışıyor: {a.broker} → {a.url}", flush=True)
    try:
        client.loop_forever()
    except KeyboardInterrupt:
        pass
