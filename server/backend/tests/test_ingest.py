import json

from app import maintenance
from app.config import Settings

NOW = 1_763_712_000_000
BOOT = "a3f09c11"


class Seq:
    def __init__(self, boot=BOOT):
        self.boot, self.n = boot, 0

    def env(self, dev, up_ms=1000, ts=NOW, **kw):
        self.n += 1
        return {"v": 1, "dev": dev, "via": "central-01", "boot": self.boot, "seq": self.n,
                "up_ms": up_ms, "ts": ts, **kw}


def send(ingest, dev, kind, msg, now=NOW, broker_ts=None):
    return ingest.handle(f"fab/v1/{dev}/{kind}", json.dumps(msg), received_ms=now, broker_ts=broker_ts)


def test_telemetry_written_and_aggregated(ingest, store):
    s = Seq()
    for i in range(3):
        msg = s.env("paint-01", ts=NOW + i * 2000, gas={"raw": 1800, "filt": 1790.0 + i}, temp_c=24.0, rh=40.0,
                    level="normal", actuator_on=True)
        assert send(ingest, "paint-01", "telemetry", msg) == "ok"
    assert len(store.get("readings/paint-01")) == 3
    agg = list(store.get("readings_1min/paint-01").values())[0]
    assert agg["n"] == 3 and agg["max_filt"] == 1792.0 and agg["sum_filt"] == 1790 + 1791 + 1792
    assert agg["actuator_on"] is True and agg["level"] == "normal"
    assert store.get("devices/paint-01/telemetry/filt") == 1792.0
    assert store.get("devices/central-01/last_seen_ms") == NOW


def test_latency_diagnostics_only_compare_synchronized_clocks(ingest, store):
    msg = Seq().env("paint-01", gas={"raw": 200, "filt": 200},
                    sample_seq=42, sample_ms=5100, ms=5300, last_http_rtt_ms=120,
                    act_sample_seq=42, act_delay_ms=75, actuator_on=True,
                    center_rx_ms=87500,
                    center_rx_epoch_ms=NOW - 720)
    assert send(ingest, "paint-01", "telemetry", msg) == "ok"
    diag = store.get("diagnostics/telemetry/paint-01")
    assert diag["sample_seq"] == 42 and diag["center_to_server_ms"] == 720
    assert diag["sample_latest_epoch_ms"] == NOW - 920
    assert diag["sample_to_http_ms"] == 200 and diag["previous_http_rtt_ms"] == 120
    assert diag["server_rx_epoch_ms"] == NOW
    assert diag["act_delay_ms"] == 75 and diag["actuator_on"] is True
    assert diag["estimated_sample_to_server_ms"] == 980
    assert "sample_to_center_ms" not in diag  # iki bagimsiz uptime saati cikarilamaz

    msg = Seq().env("paint-01", gas=200, sample_seq=43, act_sample_seq=42, act_delay_ms=75,
                    center_rx_epoch_ms=NOW + 3000)
    assert send(ingest, "paint-01", "telemetry", msg) == "ok"
    assert store.get("diagnostics/telemetry/paint-01/time_valid") is False
    assert store.get("diagnostics/telemetry/paint-01/act_delay_ms") is None


def test_actuator_event_recorded_once_even_when_sample_changed(ingest, store):
    s = Seq()
    first = s.env("weld-01", sample_seq=12, sample_ms=3500, ms=4000,
                  act_sample_seq=11, act_delay_ms=1800)
    assert send(ingest, "weld-01", "telemetry", first) == "ok"
    assert store.get("diagnostics/telemetry/weld-01/act_delay_ms") == 1800
    repeated = s.env("weld-01", sample_seq=13, sample_ms=6500, ms=7000,
                     act_sample_seq=11, act_delay_ms=1800)
    assert send(ingest, "weld-01", "telemetry", repeated, now=NOW + 3000) == "ok"
    assert store.get("diagnostics/telemetry/weld-01/act_delay_ms") is None


def test_queue_wait_is_measured_on_center_uptime_and_transport_from_timestamps(ingest, store):
    message = Seq().env("paint-01", gas={"raw": 500, "filt": 500},
                        center_rx_ms=10000, center_tx_ms=11000,
                        center_boot="abc123", center_tx_boot="abc123",
                        center_rx_epoch_ms=NOW - 1400, center_tx_epoch_ms=NOW - 400)
    assert send(ingest, "paint-01", "telemetry", message) == "ok"
    diag = store.get("diagnostics/telemetry/paint-01")
    assert diag["center_queue_ms"] == 1000 and diag["mqtt_to_server_ms"] == 400
    assert diag["center_to_server_ms"] == 1400

    message = Seq().env("weld-01", gas={"raw": 500, "filt": 500},
                        center_rx_ms=50000, center_tx_ms=11000,
                        center_boot="oldboot", center_tx_boot="newboot",
                        center_rx_epoch_ms=NOW - 120000, center_tx_epoch_ms=NOW - 300)
    assert send(ingest, "weld-01", "telemetry", message) == "ok"
    diag = store.get("diagnostics/telemetry/weld-01")
    assert diag.get("center_queue_ms") is None and diag["mqtt_to_server_ms"] == 300


def test_command_ack_stores_delivery_and_room_rtt(ingest, store):
    store.set("commands/c-123456", {"status": "sent", "created_ms": NOW - 1800})
    reply = {"v": 1, "dev": "weld-01", "id": "c-123456", "status": "ok",
             "center_rx_ms": 45800, "center_rx_epoch_ms": NOW - 900,
             "room_apply_ms": 91200, "room_http_rtt_ms": 160}
    assert send(ingest, "weld-01", "cmd/ack", reply) == "ok"
    saved = store.get("commands/c-123456")
    assert saved["end_to_end_ms"] == 1800
    assert saved["room_http_rtt_ms"] == 160
    assert saved["room_apply_ms"] == 91200
    assert saved["server_to_center_ms"] == 900 and saved["center_to_ack_ms"] == 900


def test_event_duplicate_dropped(ingest, store):
    s = Seq()
    msg = s.env("paint-01", type="actuator", target="fan", value=True, cause="auto")
    assert send(ingest, "paint-01", "event", msg) == "ok"
    assert send(ingest, "paint-01", "event", msg) == "dup"
    assert len(store.get("events")) == 1
    assert list(store.get("actuator_log").values())[0] == {"dev": "paint-01", "ts": NOW, "target": "fan",
                                                           "value": True, "cause": "auto"}


def test_rejects_bad_messages(ingest):
    s = Seq()
    assert send(ingest, "paint-01", "telemetry", s.env("weld-01")) == "invalid"
    assert send(ingest, "paint-01", "telemetry", dict(s.env("paint-01"), v=2)) == "invalid"
    assert ingest.handle("fab/v1/unknown-01/status", "{}") == "ignored"
    assert ingest.handle("fab/v1/paint-01/status", "not json") == "invalid"
    assert ingest.handle("fab/v1/paint-01/config", "{}") == "ignored"
    assert send(ingest, "central-01", "event", s.env("central-01", type="../x")) == "invalid"


def test_emqx_serverless_tenant_prefix(ingest, store):
    msg = Seq().env("paint-01", gas={"raw": 1, "filt": 1.0}, level="normal")
    assert ingest.handle("$tenants/v2208877/fab/v1/paint-01/telemetry", json.dumps(msg), received_ms=NOW) == "ok"
    assert store.get("devices/paint-01/telemetry/filt") == 1.0
    assert ingest.handle("$tenants/v2208877/baska/topic", "{}") == "ignored"


def test_esp_firmware_format_accepted(ingest, store):
    """Gerçek ESP'nin gönderdiği biçim (2026-11-21 Vercel loglarından)."""
    payload = '{"v":1,"room":"welding-01","gas":560,"temp":26.6,"hum":45.5}'
    assert ingest.handle("fab/v1/welding-01/telemetry", payload, received_ms=NOW) == "ok"
    t = store.get("devices/weld-01/telemetry")
    assert t["raw"] == 560 and t["filt"] == 560 and t["temp_c"] == 26.6 and t["rh"] == 45.5
    assert ingest.handle("fab/v1/painting-01/telemetry", '{"room":"painting-01","gas":300}', received_ms=NOW) == "ok"
    assert store.get("devices/paint-01/telemetry/raw") == 300
    assert ingest.handle("fab/v1/mutfak-01/telemetry", '{"room":"mutfak-01","gas":1}') == "ignored"


def test_esp_firmware_2026_12_format(ingest, store):
    """ESP ekibinin 2026-12-09'da bildirdiği biçim: "dev" donanım adı, oda "room" alanında; kapı ayrı topic'te."""
    payload = '{"v":1,"dev":"room-esp32-02","room":"welding-01","gas":18.50,"temp":24.40,"hum":46.80,"ms":12500}'
    assert ingest.handle("$tenants/x/fab/v1/welding-01/telemetry", payload, received_ms=NOW) == "ok"
    t = store.get("devices/weld-01/telemetry")
    assert t["filt"] == 18.5 and t["temp_c"] == 24.4 and t["rh"] == 46.8
    # topic ile alanlar hiçbir şekilde eşleşmiyorsa yine reddedilir
    assert ingest.handle("fab/v1/welding-01/telemetry", '{"dev":"room-esp32-02","room":"paint-01","gas":1}') == "invalid"

    enter = '{"v":1,"dev":"central-01","uid":"A1B2C3D4","door":2,"room":"welding-01","action":"enter","ms":15400}'
    assert ingest.handle("fab/v1/central-01/door", enter, received_ms=NOW) == "ok"
    log = list(store.get("access_log").values())
    assert log[0]["uid"] == "A1B2C3D4" and log[0]["room"] == "weld-01" and log[0]["dir"] == "in" and log[0]["granted"]
    open_ = [v for v in store.get("presence").values() if v["status"] == "open"]
    assert len(open_) == 1 and open_[0]["room"] == "weld-01"

    exit_ = enter.replace('"enter"', '"exit"').replace("15400", "25400")
    assert ingest.handle("fab/v1/central-01/door", exit_, received_ms=NOW + 10_000) == "ok"
    assert [v["status"] for v in store.get("presence").values()] == ["closed"]


def test_server_alarm_when_device_sends_no_level(ingest, store):
    """ESP seviye göndermiyorsa alarm geçmişini sunucu yazar; eşik çevresinde gidip gelme olay üretmez."""
    store.set("config/weld-01", {"ver": 1, "warn": 100, "danger": 200})
    for i, gas in enumerate([50, 99, 100, 95, 91, 210, 185, 205, 179, 150, 60, 250]):
        assert ingest.handle("fab/v1/welding-01/telemetry", json.dumps({"room": "welding-01", "gas": gas}),
                             received_ms=NOW + i * 1000) == "ok"
    ev = sorted((e for e in store.get("events").values() if e["type"] == "alarm"), key=lambda e: e["ts"])
    assert [(e["data"]["from"], e["data"]["to"], e["data"]["gas_filt"]) for e in ev] == [
        ("normal", "warn", 100), ("warn", "danger", 210), ("danger", "warn", 179), ("warn", "normal", 60),
        ("normal", "danger", 250)]
    assert ev[0]["dev"] == "weld-01" and store.get("devices/weld-01/alarm/level") == "danger"
    # geç gelen eski ölçüm yeni seviyeyi ezmez
    old = json.dumps({"room": "welding-01", "gas": 10, "ts": NOW + 500})
    ingest.handle("fab/v1/welding-01/telemetry", old, received_ms=NOW + 20_000)
    assert store.get("devices/weld-01/alarm/level") == "danger"


def test_no_server_alarm_when_device_sends_level(ingest, store):
    s = Seq()
    send(ingest, "paint-01", "telemetry", s.env("paint-01", gas={"raw": 4000, "filt": 4000}, level="danger"))
    send(ingest, "weld-01", "state", s.env("weld-01", level="normal", mode="auto"))
    send(ingest, "weld-01", "telemetry", s.env("weld-01", gas={"raw": 4000, "filt": 4000}))
    assert store.get("events") is None and store.get("devices/weld-01/alarm") is None


def test_out_of_order_state_does_not_overwrite(ingest, store):
    s = Seq()
    newer = s.env("paint-01", level="danger", mode="auto", fan={"on": True})
    older = s.env("paint-01", level="normal", mode="auto", fan={"on": False})
    assert send(ingest, "paint-01", "state", newer, broker_ts=NOW + 500) == "ok"
    assert send(ingest, "paint-01", "state", older, broker_ts=NOW + 100) == "stale"
    assert store.get("devices/paint-01/state/level") == "danger"


def test_timestamp_derived_from_boot_offset(ingest, store):
    s = Seq()
    send(ingest, "central-01", "status", s.env("central-01", up_ms=5000, ts=NOW, online=True))
    send(ingest, "central-01", "event", s.env("central-01", up_ms=65000, ts=None, type="link", peer="broker", up=False),
         now=NOW + 999_999)
    ev = next(v for v in store.get("events").values() if v["type"] == "link")
    assert ev["ts"] == NOW + 60000 and ev["ts_src"] == "derived"


def test_lwt_marks_offline_and_logs(ingest, store):
    s = Seq()
    send(ingest, "central-01", "status", s.env("central-01", online=True), broker_ts=NOW)
    assert ingest.handle("fab/v1/central-01/status", '{"v":1,"dev":"central-01","online":false}',
                         received_ms=NOW + 10, broker_ts=NOW + 10) == "ok"
    link = store.get("devices/central-01/link")
    assert link["online"] is False and link["source"] == "lwt"
    st = sorted((v for v in store.get("events").values() if v["type"] == "status"), key=lambda e: e["received_ms"])
    assert [e["data"]["online"] for e in st] == [True, False]


def test_access_and_presence(ingest, store):
    store.set("cards/04A1B2C3", {"name": "Ayşe", "active": True, "rooms": {"paint-01": True}})
    s = Seq()

    def access(room, direction, granted=True, reason="ok", t=0, replay=False):
        m = s.env("central-01", ts=NOW + t, type="access", uid="04a1b2c3", room=room, dir=direction,
                  granted=granted, reason=reason)
        if replay:
            m["replay"] = True
        return send(ingest, "central-01", "event", m)

    def open_rooms():
        return [v["room"] for v in (store.get("presence") or {}).values() if v["status"] == "open"]

    access("paint-01", "in", t=0)
    assert open_rooms() == ["paint-01"]
    access("weld-01", "in", t=1000)
    assert open_rooms() == ["weld-01"]
    access("weld-01", "out", t=2000)
    assert open_rooms() == []
    access("paint-01", "in", granted=False, reason="room_alarm", t=3000)
    assert open_rooms() == []
    access("paint-01", "out", t=4000, replay=True)
    access("paint-01", "in", granted=False, reason="capacity_full", t=5000)
    statuses = sorted(v["status"] for v in store.get("presence").values())
    assert statuses == ["closed", "closed", "unclosed"]
    assert any("in_ts" not in v for v in store.get("presence").values())   # giriş kaydı olmayan çıkış
    log = sorted(store.get("access_log").values(), key=lambda a: a["ts"])
    assert log[0]["card_name"] == "Ayşe" and log[3]["reason"] == "room_alarm" and log[4]["replay"] is True
    assert log[5]["reason"] == "capacity_full" and log[5]["granted"] is False


def test_ack_and_config_applied(ingest, store):
    store.set("commands/c-abc123", {"dev": "paint-01", "cmd": "set_fan", "status": "sent", "exp_ms": NOW})
    store.set("config/paint-01", {"ver": 5, "warn": 1, "danger": 2})
    s = Seq()
    send(ingest, "paint-01", "cmd/ack", s.env("paint-01", id="c-abc123", status="rejected", reason="danger_lock"))
    c = store.get("commands/c-abc123")
    assert c["status"] == "rejected" and c["reason"] == "danger_lock"
    assert send(ingest, "paint-01", "cmd/ack", s.env("paint-01", id="c-abc123", status="ok")) == "stale"
    send(ingest, "paint-01", "state", s.env("paint-01", level="normal", mode="auto", fan={"on": False}, cfg_ver=5))
    assert store.get("config/paint-01/applied_ms") == NOW


def test_maintenance(ingest, store):
    s = Seq()
    send(ingest, "paint-01", "telemetry", s.env("paint-01", ts=NOW - 8 * 86400_000, gas={"raw": 1, "filt": 1}))
    send(ingest, "paint-01", "telemetry", s.env("paint-01", ts=NOW, gas={"raw": 1, "filt": 1}))
    store.set("presence/p1", {"uid": "X", "room": "paint-01", "in_ts": NOW - 9 * 3600_000, "status": "open"})
    store.set("commands/c-1", {"status": "sent", "exp_ms": NOW - 60_000})
    stats = maintenance.run_once(store, Settings(), now=NOW)
    assert stats == {"readings_deleted": 1, "presence_stale": 1, "commands_timeout": 1}
    assert len(store.get("readings/paint-01")) == 1
    assert store.get("presence/p1/status") == "unclosed"
