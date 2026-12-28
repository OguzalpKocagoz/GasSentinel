"""
EMQX webhook'undan gelen MQTT mesajlarını doğrular ve Firebase'e yazar.
Sözleşme: docs/protocol.md

Vercel'de istekler eşzamanlı işlenir, yani mesajlar sırasız gelebilir:
  - status/state: broker'ın mesajı aldığı zaman (ord) karşılaştırılır, eski mesaj yeniyi ezemez.
  - event: kimlik = dev_boot_seq; transaction ile ilk gelen yazılır, tekrarlar elenir.
  - telemetry: anahtar ts_seq, aynı mesaj tekrar gelse aynı yere yazılır.
"""
import json
import logging
import os
import re

from .store import CENTRAL, DEVICES, now_ms

log = logging.getLogger("ingest")

# EMQX Cloud Serverless, kurallara giden topic'in başına kiracı ön eki ekler:
#   $tenants/<deployment>/fab/v1/...  → ön ek yok sayılır.
TOPIC_RE = re.compile(r"^(?:\$tenants/[^/]+/)?fab/v1/([A-Za-z0-9_-]+)/(status|telemetry|state|event|door|cmd/ack)$")


def canonical_dev(name) -> str | None:
    """ESP firmware'inin kullandığı adları protokoldeki adlara çevirir (ör. welding-01 → weld-01)."""
    if not isinstance(name, str):
        return None
    n = name.strip().lower()
    if n in DEVICES:
        return n
    if n.startswith(("weld", "kaynak")):
        return "weld-01"
    if n.startswith(("paint", "boya")):
        return "paint-01"
    if n.startswith(("central", "merkez")):
        return "central-01"
    return None


def normalize(kind: str, msg: dict, topic_dev: str | None = None) -> dict:
    """Protokolden sapmaları kabul et:
      - cihaz adı "dev", "room", "device" ya da "id" alanından gelebilir; topic'teki cihazla eşleşen
        alan esas alınır (ör. {"dev":"room-esp32-02","room":"welding-01"} → weld-01),
      - "gas": 560 → {"raw","filt"}, "temp"/"hum" → "temp_c"/"rh", "v" yoksa 1,
      - fab/v1/central-01/door {"uid","room","action":"enter|exit"} → access olayı."""
    msg = dict(msg)
    msg.setdefault("v", 1)
    names = [msg.get(k) for k in ("dev", "room", "device", "id") if k in msg]
    if topic_dev and any(canonical_dev(n) == topic_dev for n in names):
        msg["dev"] = topic_dev
    elif names:
        msg["dev"] = canonical_dev(names[0]) or names[0]
    if kind == "door":
        action = str(msg.get("action", "")).lower()
        msg.update(type="access", room=canonical_dev(msg.get("room")),
                   dir={"enter": "in", "in": "in", "exit": "out", "out": "out"}.get(action),
                   granted=msg.get("granted", True))
    if kind == "telemetry":
        g = msg.get("gas")
        if isinstance(g, (int, float)) and not isinstance(g, bool):
            msg["gas"] = {"raw": g, "filt": g}
        for src, dst in (("temp", "temp_c"), ("temperature", "temp_c"), ("hum", "rh"), ("humidity", "rh")):
            if dst not in msg and src in msg:
                msg[dst] = msg[src]
    return msg
HEX_RE = re.compile(r"[0-9a-fA-F]{1,16}")
MIN_VALID_TS = 1_600_000_000_000
MAX_FUTURE_MS = 24 * 3600 * 1000
LEVELS = {"warmup", "normal", "warn", "danger", "fault"}
# Yönetimden eşik girilmemişse kullanılır; frontend/src/api.js DEFAULT_THR ile aynı olmalı.
DEFAULT_THR = {"warn": 1500, "danger": 2500}
RANK = {"normal": 0, "warn": 1, "danger": 2}
ACCESS_REASONS = {"ok", "unknown_card", "no_permission", "room_alarm", "room_offline", "button_timeout", "capacity_full"}
ACK_STATUSES = {"ok", "rejected", "expired"}
ENVELOPE = ("v", "dev", "via", "boot", "seq", "up_ms", "ts")


class _Skip(Exception):
    def __init__(self, result: str):
        self.result = result


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _int(v):
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def level_for(value: float, cfg: dict | None, current: str | None) -> str:
    """Gaz değerinin seviyesi. Yükselirken eşikte, düşerken eşiğin %10 altında değişir (protocol.md bölüm 7)."""
    cfg = cfg or {}
    warn = cfg["warn"] if cfg.get("warn") is not None else DEFAULT_THR["warn"]
    danger = cfg["danger"] if cfg.get("danger") is not None else DEFAULT_THR["danger"]
    cur = RANK.get(current, 0)
    if value >= danger * (0.9 if cur == 2 else 1):
        return "danger"
    return "warn" if value >= warn * (0.9 if cur >= 1 else 1) else "normal"


def ts_key(ts: int) -> str:
    return f"{ts:013d}"


class Ingest:
    def __init__(self, store):
        self.store = store
        self._boot_offsets: dict[str, int] = {}   # sıcak Vercel örneklerinde tekrar okumayı önler

    def handle(self, topic: str, raw, received_ms: int | None = None, broker_ts: int | None = None) -> str:
        """Sonuç: ok | dup | stale | ignored | invalid"""
        now = received_ms or now_ms()
        m = TOPIC_RE.match(topic or "")
        if not m:
            return "ignored"
        raw_dev, kind = m.groups()
        dev = canonical_dev(raw_dev)
        if dev is None:
            log.warning("bilinmeyen cihaz: %s", topic)
            return "ignored"
        if raw in (None, "", b""):
            return "ignored"
        if isinstance(raw, dict):
            msg = raw
        else:
            try:
                msg = json.loads(raw)
            except (ValueError, UnicodeDecodeError):
                log.warning("geçersiz JSON: %s", topic)
                return "invalid"
        if isinstance(msg, dict):
            msg = normalize(kind, msg, dev)
        if not isinstance(msg, dict) or msg.get("v") != 1 or msg.get("dev") != dev:
            log.warning("sözleşmeye uymayan mesaj: %s %r", topic, msg)
            return "invalid"

        ord_ = _int(broker_ts) or now
        ts, ts_src = self._resolve_ts(msg, now)
        handler = {"status": self._status, "telemetry": self._telemetry, "state": self._state,
                   "event": self._event, "door": self._event, "cmd/ack": self._ack}[kind]
        try:
            handler(dev, msg, ts, ts_src, now, ord_)
        except _Skip as s:
            if s.result == "invalid":
                log.warning("sözleşmeye uymayan mesaj: %s %r", topic, msg)
            return s.result
        return "ok"

    def _resolve_ts(self, msg: dict, now: int) -> tuple[int, str]:
        ts, up, boot = _int(msg.get("ts")), _int(msg.get("up_ms")), msg.get("boot")
        boot = boot if isinstance(boot, str) and HEX_RE.fullmatch(boot) else None
        if ts is not None and MIN_VALID_TS < ts < now + MAX_FUTURE_MS:
            if boot and up is not None and boot not in self._boot_offsets:
                self._boot_offsets[boot] = ts - up
                self.store.set(f"boot_ref/{boot}", ts - up)
            return ts, "device"
        if boot and up is not None:
            off = self._boot_offsets.get(boot)
            if off is None:
                off = self.store.get(f"boot_ref/{boot}")
                if off is not None:
                    self._boot_offsets[boot] = off
            if off is not None:
                return off + up, "derived"
        return now, "received"

    @staticmethod
    def _event_id(dev: str, msg: dict, now: int) -> str:
        boot, seq = msg.get("boot"), _int(msg.get("seq"))
        if isinstance(boot, str) and HEX_RE.fullmatch(boot) and seq is not None:
            return f"{dev}_{boot}_{seq}"
        return f"srv_{now}_{os.urandom(3).hex()}"

    # ------------------------------------------------------------------ status

    def _status(self, dev, msg, ts, ts_src, now, ord_):
        online = msg.get("online")
        if not isinstance(online, bool):
            raise _Skip("invalid")
        source = "lwt" if (dev == CENTRAL and not online and "seq" not in msg) else "device"
        prev = {}

        def fn(cur):
            if cur and cur.get("ord", 0) > ord_:
                raise _Skip("stale")
            prev["online"] = (cur or {}).get("online")
            return {"online": online, "ord": ord_, "ts": ts, "source": source}

        self.store.transaction(f"devices/{dev}/link", fn)
        updates = {f"devices/{dev}/status": {k: v for k, v in msg.items() if k not in ENVELOPE}}
        if online:
            updates[f"devices/{dev}/last_seen_ms"] = now
        if prev.get("online") != online:
            eid = f"srv_{ord_}_{dev}_{'on' if online else 'off'}"
            updates[f"events/{eid}"] = {"dev": dev, "ts": ts, "ts_src": "server", "type": "status",
                                        "replay": False, "data": {"online": online, "source": source},
                                        "received_ms": now}
        self.store.update(updates)

    # ------------------------------------------------------------------ telemetry

    def _telemetry(self, dev, msg, ts, ts_src, now, ord_):
        if DEVICES[dev] != "room":
            raise _Skip("ignored")
        gas = msg.get("gas") if isinstance(msg.get("gas"), dict) else {}
        level = msg.get("level") if msg.get("level") in LEVELS else None
        row = {"ts": ts, "raw": _num(gas.get("raw")), "filt": _num(gas.get("filt")),
               "temp_c": _num(msg.get("temp_c")), "rh": _num(msg.get("rh")), "level": level}
        # Oda millis() ile merkez millis() farkli acilislara aittir. Sadece ayni
        # saatin farkini al: NTP senkron merkez alis saati -> sunucu alis saati.
        center_epoch = _int(msg.get("center_rx_epoch_ms"))
        delivery_ms = now - center_epoch if center_epoch is not None else None
        if delivery_ms is not None and not 0 <= delivery_ms <= 86_400_000:
            delivery_ms = None  # saat kaymasi veya bayat/offline kayit
        tx_epoch = _int(msg.get("center_tx_epoch_ms"))
        tx_uptime = _int(msg.get("center_tx_ms"))
        rx_uptime = _int(msg.get("center_rx_ms"))
        same_boot = bool(msg.get("center_boot") and msg.get("center_boot") == msg.get("center_tx_boot"))
        queue_ms = (tx_uptime - rx_uptime if same_boot and tx_uptime is not None and rx_uptime is not None
                    and 0 <= tx_uptime - rx_uptime <= 86_400_000 else None)
        transport_ms = now - tx_epoch if tx_epoch is not None else None
        if transport_ms is not None and not 0 <= transport_ms <= 86_400_000:
            transport_ms = None
        sample_ms = _int(msg.get("sample_ms"))
        sent_ms = _int(msg.get("ms"))
        # Merkeze varis anindan kartin yerel ornek-yollama yasini cikararak
        # ornekleme aninin EN GEC zamanini buluruz; Wi-Fi tasima suresi bilinmez.
        latest_sample_epoch = (center_epoch - (sent_ms - sample_ms)
                               if center_epoch is not None and sample_ms is not None
                               and sent_ms is not None and 0 <= sent_ms - sample_ms <= 86_400_000
                               else None)
        send_delay_ms = (sent_ms - sample_ms if sent_ms is not None and sample_ms is not None
                         and 0 <= sent_ms - sample_ms <= 86_400_000 else None)
        last_http_rtt_ms = _int(msg.get("last_http_rtt_ms"))
        if last_http_rtt_ms is not None and not 1 <= last_http_rtt_ms <= 30_000:
            last_http_rtt_ms = None
        act_seq = _int(msg.get("act_sample_seq"))
        previous_diag = self.store.get(f"diagnostics/telemetry/{dev}") or {}
        new_act_event = (act_seq is not None and act_seq > 0 and
                         (act_seq != previous_diag.get("act_sample_seq") or
                          (sample_ms is not None and previous_diag.get("sample_ms", 0) > sample_ms)))
        act_delay = _int(msg.get("act_delay_ms")) if new_act_event else None
        if act_delay is not None and not 0 <= act_delay <= 120_000:
            act_delay = None
        # Tahmin; RTT onceki HTTP isteginden, tek yon gecikme dogrudan olculmuyor.
        estimated_total = (send_delay_ms + last_http_rtt_ms // 2 + delivery_ms
                           if None not in (send_delay_ms, last_http_rtt_ms, delivery_ms) else None)
        diag = {"sample_seq": _int(msg.get("sample_seq")), "sample_ms": _int(msg.get("sample_ms")),
                "center_rx_ms": _int(msg.get("center_rx_ms")), "center_rx_epoch_ms": center_epoch,
                "center_tx_ms": tx_uptime, "center_tx_epoch_ms": tx_epoch,
                "center_queue_ms": queue_ms, "mqtt_to_server_ms": transport_ms,
                "server_rx_epoch_ms": now, "center_to_server_ms": delivery_ms,
                "sample_latest_epoch_ms": latest_sample_epoch,
                "sample_to_http_ms": send_delay_ms, "previous_http_rtt_ms": last_http_rtt_ms,
                "act_delay_ms": act_delay, "act_sample_seq": act_seq,
                "actuator_on": msg.get("actuator_on") if isinstance(msg.get("actuator_on"), bool) else None,
                "estimated_sample_to_server_ms": estimated_total,
                "time_valid": delivery_ms is not None}
        row["diag"] = diag
        key = f"{ts_key(ts)}_{_int(msg.get('seq')) or 0}"
        self.store.update({
            f"readings/{dev}/{key}": row,
            f"devices/{dev}/telemetry": row,
            f"devices/{dev}/last_seen_ms": now,
            f"devices/{CENTRAL}/last_seen_ms": now,
            f"diagnostics/telemetry/{dev}": diag,
        })
        minute = ts // 60000 * 60000

        def agg(cur):
            cur = cur or {"ts": minute, "n": 0}
            cur["n"] = cur.get("n", 0) + 1
            for name in ("raw", "filt", "temp_c", "rh"):
                v = row[name]
                if v is not None:
                    cur[f"sum_{name}"] = cur.get(f"sum_{name}", 0) + v
                    cur[f"n_{name}"] = cur.get(f"n_{name}", 0) + 1
            if row["filt"] is not None:
                cur["max_filt"] = max(cur.get("max_filt", row["filt"]), row["filt"])
            actuator_on = diag.get("actuator_on")
            if isinstance(actuator_on, bool):
                cur["actuator_on"] = actuator_on
            if isinstance(level, str) and level in LEVELS:
                cur["level"] = level
            return cur

        self.store.transaction(f"readings_1min/{dev}/{ts_key(minute)}", agg)
        if row["filt"] is not None and level is None:
            self._server_level(dev, row["filt"], ts, ts_src, now)

    def _server_level(self, dev, value, ts, ts_src, now):
        """Cihaz seviye göndermiyorsa sunucu eşiklere göre hesaplar ve değişince alarm olayı yazar."""
        device = self.store.get(f"devices/{dev}") or {}
        if (device.get("state") or {}).get("level") in LEVELS:
            return                                   # cihaz kendi seviyesini ve alarm olaylarını gönderiyor
        cfg = self.store.get(f"config/{dev}")
        known = (device.get("alarm") or {}).get("level")
        if known and level_for(value, cfg, known) == known:
            return
        change = {}

        def fn(cur):
            cur = cur or {}
            if cur.get("ts", 0) > ts:
                raise _Skip("stale")
            new = level_for(value, cfg, cur.get("level"))
            if new == cur.get("level"):
                raise _Skip("dup")                   # eşzamanlı başka bir istek aynı değişimi yazdı
            change.update({"from": cur.get("level") or "normal", "to": new})
            return {"level": new, "ts": ts}

        try:
            self.store.transaction(f"devices/{dev}/alarm", fn)
        except _Skip:
            return
        if change["from"] != change["to"]:
            self.store.set(f"events/srv_{ts}_{dev}_{change['to']}", {
                "dev": dev, "ts": ts, "ts_src": ts_src, "type": "alarm", "replay": False,
                "data": {**change, "gas_filt": value, "by": "server"}, "received_ms": now})

    # ------------------------------------------------------------------ state

    def _state(self, dev, msg, ts, ts_src, now, ord_):
        state = {k: v for k, v in msg.items() if k not in ENVELOPE}
        state["ts"] = ts
        state["_ord"] = ord_

        def fn(cur):
            if cur and cur.get("_ord", 0) > ord_:
                raise _Skip("stale")
            return state

        self.store.transaction(f"devices/{dev}/state", fn)
        cfg_ver = _int(msg.get("cfg_ver"))
        if cfg_ver:
            cfg = self.store.get(f"config/{dev}") or {}
            if cfg.get("ver") and cfg["ver"] <= cfg_ver and not cfg.get("applied_ms"):
                self.store.set(f"config/{dev}/applied_ms", now)

    # ------------------------------------------------------------------ event

    def _event(self, dev, msg, ts, ts_src, now, ord_):
        etype = msg.get("type")
        if not isinstance(etype, str) or not re.fullmatch(r"[a-z_]{1,32}", etype):
            raise _Skip("invalid")
        replay = bool(msg.get("replay"))
        data = {k: v for k, v in msg.items() if k not in ENVELOPE + ("type", "replay")}
        eid = self._event_id(dev, msg, now)
        record = {"dev": dev, "ts": ts, "ts_src": ts_src, "type": etype, "replay": replay,
                  "data": data, "received_ms": now}

        def create(cur):
            if cur is not None:
                raise _Skip("dup")
            return record

        self.store.transaction(f"events/{eid}", create)

        updates = {}
        if not replay:
            updates[f"devices/{CENTRAL}/last_seen_ms"] = now
        if etype == "actuator" and data.get("target") in ("fan", "window"):
            updates[f"actuator_log/{eid}"] = {"dev": dev, "ts": ts, "target": data["target"],
                                              "value": data.get("value"), "cause": data.get("cause")}
        if updates:
            self.store.update(updates)
        if etype == "access":
            self._access(eid, data, ts, replay, now)

    def _access(self, eid, data, ts, replay, now):
        uid = data.get("uid")
        if not isinstance(uid, str) or not re.fullmatch(r"[0-9A-Fa-f]{4,20}", uid):
            return
        uid = uid.upper()
        reason = data.get("reason") if data.get("reason") in ACCESS_REASONS else "ok"
        granted = bool(data.get("granted"))
        room = data.get("room") if data.get("room") in DEVICES else None
        direction = data.get("dir") if data.get("dir") in ("in", "out") else None
        name = self.store.get(f"cards/{uid}/name")
        self.store.set(f"access_log/{eid}", {"ts": ts, "uid": uid, "card_name": name, "room": room,
                                             "dir": direction, "granted": granted, "reason": reason,
                                             "replay": replay})
        if granted and room and direction:
            self._presence(eid, uid, name, room, direction, ts, now)

    def _presence(self, eid, uid, name, room, direction, ts, now):
        open_ = [(k, v) for k, v in self.store.query("presence", order_by="uid", equal=uid)
                 if v.get("status") == "open"]
        updates = {}
        if direction == "in":
            # Aynı anda tek odada olunabilir: çıkış yapılmadan kalan oturumlar "kapanmadı" olur.
            for k, _ in open_:
                updates[f"presence/{k}/status"] = "unclosed"
                updates[f"presence/{k}/closed_ms"] = now
            updates[f"presence/{eid}"] = {"uid": uid, "card_name": name, "room": room, "in_ts": ts,
                                          "status": "open"}
        else:
            same = sorted((kv for kv in open_ if kv[1].get("room") == room),
                          key=lambda kv: kv[1].get("in_ts") or 0)
            if same:
                k = same[-1][0]
                updates[f"presence/{k}/status"] = "closed"
                updates[f"presence/{k}/out_ts"] = ts
                updates[f"presence/{k}/closed_ms"] = now
            else:
                updates[f"presence/{eid}"] = {"uid": uid, "card_name": name, "room": room, "in_ts": None,
                                              "out_ts": ts, "status": "closed", "closed_ms": now}
        self.store.update(updates)

    # ------------------------------------------------------------------ ack

    def _ack(self, dev, msg, ts, ts_src, now, ord_):
        cid, status = msg.get("id"), msg.get("status")
        if not isinstance(cid, str) or not re.fullmatch(r"c-[0-9a-f]{6,32}", cid) or status not in ACK_STATUSES:
            raise _Skip("invalid")
        reason = msg.get("reason") if isinstance(msg.get("reason"), str) else None

        def fn(cur):
            if not cur or cur.get("status") not in ("sent", "timeout"):
                raise _Skip("stale")
            cur.update(status=status, reason=reason, ack_ms=now)
            created = _int(cur.get("created_ms"))
            cur["end_to_end_ms"] = now - created if created is not None and 0 <= now - created <= 86_400_000 else None
            cur["room_http_rtt_ms"] = _int(msg.get("room_http_rtt_ms"))
            cur["center_rx_ms"] = _int(msg.get("center_rx_ms"))
            center_epoch = _int(msg.get("center_rx_epoch_ms"))
            if center_epoch is not None and created is not None and 0 <= center_epoch - created <= 86_400_000 and 0 <= now - center_epoch <= 86_400_000:
                cur["server_to_center_ms"] = center_epoch - created
                cur["center_to_ack_ms"] = now - center_epoch
            else:
                cur["server_to_center_ms"] = None
                cur["center_to_ack_ms"] = None
            cur["room_apply_ms"] = _int(msg.get("room_apply_ms"))
            return cur

        self.store.transaction(f"commands/{cid}", fn)
