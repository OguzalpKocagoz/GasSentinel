"""
Uçtan uca: yerel broker (amqtt) + simülatör + köprü (EMQX webhook taklidi) + backend + yerel yayıncı.
Firebase yerine MemoryStore kullanılır. amqtt kurulu değilse atlanır.
"""
import asyncio
import importlib.util
import os
import socket
import threading
import time
import types

import pytest
from fastapi.testclient import TestClient

amqtt = pytest.importorskip("amqtt.broker")

from app.main import create_app  # noqa: E402
from app.publisher import LocalMqttPublisher  # noqa: E402

TOOLS = os.path.join(os.path.dirname(__file__), "..", "..", "tools")
ADMIN = {"Authorization": "Bearer tok-admin1"}


def load(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(TOOLS, f"{name}.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


@pytest.fixture
def broker():
    port = free_port()
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    cfg = {"listeners": {"default": {"type": "tcp", "bind": f"127.0.0.1:{port}"}},
           "plugins": {"amqtt.plugins.authentication.AnonymousAuthPlugin": {"allow_anonymous": True}}}
    b = amqtt.Broker(cfg, loop=loop)
    ready = threading.Event()

    def run():
        asyncio.set_event_loop(loop)
        loop.run_until_complete(b.start())
        ready.set()
        loop.run_forever()

    threading.Thread(target=run, daemon=True).start()
    assert ready.wait(10)
    yield port
    asyncio.run_coroutine_threadsafe(b.shutdown(), loop).result(10)
    loop.call_soon_threadsafe(loop.stop)


def wait_for(fn, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(0.2)
    raise AssertionError("zaman aşımı")


def test_end_to_end(broker, settings, store, identity):
    app = create_app(settings, store=store, identity=identity,
                     publisher=LocalMqttPublisher("127.0.0.1", broker))
    with TestClient(app) as c:
        bridge_mod = load("bridge")

        def forward(topic, payload, broker_ts):
            c.post("/api/ingest", headers={"X-Ingest-Secret": "ing-secret"},
                   json={"topic": topic, "payload": payload.decode(), "publish_received_at": broker_ts})

        lock = threading.Lock()

        def forward_serial(*a):     # TestClient thread-safe değil
            with lock:
                forward(*a)

        bridge = bridge_mod.run(f"127.0.0.1:{broker}", forward_serial)
        bridge.loop_start()

        # Kart ve eşik, simülatör bağlanmadan önce: retained config olarak beklemeli
        assert c.post("/api/cards", headers=ADMIN, json={"uid": "04A1B2C3", "name": "Ayşe",
                                                         "rooms": ["paint-01", "weld-01"]}).json()["published"]
        assert c.put("/api/config/paint-01", headers=ADMIN, json={"warn": 1500, "danger": 2500}).json()["published"]

        sim_mod = load("simulator")
        sim_mod.WARMUP_S = 1
        sim = sim_mod.Simulator(types.SimpleNamespace(
            dry_run=False, host="127.0.0.1", port=broker, tls=False, ca=None, user=None, password=None,
            interval=0.3, hide_telemetry=True))
        sim.log = lambda t: None
        with sim.lock:
            sim.emit_event(sim_mod.CENTRAL, "boot", reason="power_on", fw="sim")
        sim.connect()
        threading.Thread(target=sim.telemetry_loop, daemon=True).start()
        try:
            # 1) Durum ve telemetri Firebase'e (burada MemoryStore) ulaşıyor
            wait_for(lambda: store.get("devices/central-01/link/online") and store.get("devices/paint-01/telemetry"))
            assert store.get("readings_1min/paint-01")

            # 2) Retained config cihaza ulaştı ve cihaz uyguladığını bildirdi
            wait_for(lambda: store.get("config/paint-01/applied_ms") and store.get("config/central-01/applied_ms"))
            assert "04A1B2C3" in sim.cards

            def cmd_result(cid):
                return wait_for(lambda: (lambda v: v if v and v["status"] != "sent" else None)(
                    store.get(f"commands/{cid}")))

            # 3) Komut → ack (auto modda fan komutu reddedilir)
            cid = c.post("/api/commands", headers=ADMIN,
                         json={"dev": "paint-01", "cmd": "set_fan", "args": {"on": True}}).json()["id"]
            r = cmd_result(cid)
            assert r["status"] == "rejected" and r["reason"] == "auto_mode"

            # 4) Gaz alarmı → tehlike → fan açıldı
            sim.gas("paint-01")
            wait_for(lambda: any(e["type"] == "alarm" and e["data"].get("to") == "danger"
                                 for e in (store.get("events") or {}).values()))
            assert any(a["target"] == "fan" and a["value"] is True for a in store.get("actuator_log").values())

            # 5) RFID girişi → odadakiler listesi
            with sim.lock:
                sim.access("04A1B2C3", "weld-01", "in", True, "ok")
            wait_for(lambda: any(p["status"] == "open" for p in (store.get("presence") or {}).values()))

            # 6) İnternet kesintisi: olaylar birikir, sonra replay ile gelir
            threading.Thread(target=sim.start_outage, daemon=True).start()
            wait_for(lambda: store.get("devices/central-01/link/online") is False)
            time.sleep(0.5)
            sim.rfid()
            sim.rfid()
            assert len(sim.buffer) >= 2
            sim.end_outage()
            wait_for(lambda: sum(1 for a in store.get("access_log").values() if a["replay"]) >= 2)
            wait_for(lambda: store.get("devices/central-01/link/online") is True)
        finally:
            sim.running = False
            sim.client.disconnect()
            sim.client.loop_stop()
            bridge.disconnect()
            bridge.loop_stop()
