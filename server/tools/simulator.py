#!/usr/bin/env python3
"""
Sahte merkez ESP (central-01). docs/protocol.md v1 ile uyumlu mesajlar üretir.

Kullanım:
    python tools/simulator.py --dry-run
    python tools/simulator.py --host <broker> --port 8883 --tls --user central-01 --password <şifre>

Çalışırken harf yazıp Enter'a basın:
    g  boya odasında gaz yükselir      w  kaynak odasında gaz yükselir
    r  rastgele RFID işlemi            l  boya odası bağlantısını kes / aç
    o  20 sn internet kesintisi        s  durumu ekrana yaz
    q  çıkış
"""
import argparse
import json
import os
import random
import ssl
import sys
import threading
import time
from collections import deque

V = 1
CENTRAL = "central-01"
ROOMS = ("paint-01", "weld-01")
ACTUATOR = {"paint-01": "fan", "weld-01": "window"}
BASE = "fab/v1"
FW = "sim-1.0"

WARMUP_S = 10                 # gerçek MQ sensörlerinde birkaç dakika
DEFAULT_THR = {"warn": 1500, "danger": 2500}  # config'te eşik null ise kullanılır
HYST = 0.9                    # seviyeden çıkış: eşiğin %90'ı
MANUAL_TIMEOUT_S = 600
BUTTON_TIMEOUT_CHANCE = 0.1
OUTAGE_S = 20
BUFFER_MAX = 500
ROOM_OFFLINE_S = 10

DEFAULT_CARDS = [
    {"uid": "04A1B2C3", "name": "Test Kart 1", "rooms": ["paint-01", "weld-01"]},
    {"uid": "04D4E5F6", "name": "Test Kart 2", "rooms": ["paint-01"]},
]
UNKNOWN_UIDS = ["0499AA11", "04FFEE22"]


def now_ms():
    return int(time.time() * 1000)


class Room:
    def __init__(self, dev):
        self.dev = dev
        self.spike = 0.0
        self.leak_ticks = 0
        self.raw = 400
        self.filt = 400.0
        self.temp = 23.0 + random.random() * 2
        self.rh = 40.0 + random.random() * 5
        self.level = "warmup"
        self.mode = "auto"
        self.manual_until = None
        self.fan = False
        self.window = 0
        self.thr = dict(DEFAULT_THR)
        self.cfg_ver = 0
        self.link_up = True
        self.last_seen = time.monotonic()

    def actuator_open(self):
        return self.fan if self.dev == "paint-01" else self.window >= 90


class Simulator:
    def __init__(self, args):
        self.args = args
        self.dry = args.dry_run
        self.boot = os.urandom(4).hex()
        self.seq = 0
        self.t0 = time.monotonic()
        self.lock = threading.RLock()
        self.connected = False
        self.outage = False
        self.running = True
        self.buffer = deque()
        self.dropped = 0
        self.rooms = {d: Room(d) for d in ROOMS}
        self.cards = {c["uid"]: c for c in DEFAULT_CARDS}
        self.cards_ver = 0
        self.inside = set()        # {(uid, room)}
        self.client = None
        self.reported_offline = {d: False for d in ROOMS}

    # ---------- yardımcılar ----------

    def up_ms(self):
        return int((time.monotonic() - self.t0) * 1000)

    def envelope(self, dev):
        self.seq += 1
        return {"v": V, "dev": dev, "via": CENTRAL, "boot": self.boot,
                "seq": self.seq, "up_ms": self.up_ms(), "ts": now_ms()}

    def log(self, text):
        print(text, flush=True)

    def publish(self, topic, payload, qos=1, retain=False):
        data = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        if self.dry:
            if not (self.args.hide_telemetry and topic.endswith("/telemetry")):
                flag = " [R]" if retain else ""
                self.log(f"-> {topic}{flag} {data}")
            return
        self.client.publish(topic, data, qos=qos, retain=retain)

    def topic(self, dev, kind):
        return f"{BASE}/{dev}/{kind}"

    def emit_event(self, dev, etype, **fields):
        msg = self.envelope(dev)
        msg["type"] = etype
        msg.update(fields)
        topic = self.topic(dev, "event")
        if self.connected:
            self.publish(topic, msg, qos=1)
        else:
            if len(self.buffer) >= BUFFER_MAX:
                self.buffer.popleft()
                self.dropped += 1
            self.buffer.append((topic, msg))
            self.log(f"  (biriktirildi: {etype} @ {dev}, tamponda {len(self.buffer)})")

    def publish_status(self, dev):
        msg = self.envelope(dev)
        if dev == CENTRAL:
            msg.update(online=True, fw=FW, rssi=random.randint(-70, -45))
        else:
            msg["online"] = self.rooms[dev].link_up
        self.publish(self.topic(dev, "status"), msg, qos=1, retain=True)

    def publish_state(self, dev):
        if not self.connected:
            return
        msg = self.envelope(dev)
        if dev == CENTRAL:
            msg.update(cfg_ver=self.cards_ver, buffered=len(self.buffer), dropped=self.dropped,
                       inside=[{"uid": u, "room": r} for (u, r) in sorted(self.inside)])
        else:
            room = self.rooms[dev]
            left = None
            if room.mode == "manual" and room.manual_until:
                left = max(0, int(room.manual_until - time.monotonic()))
            msg.update(level=room.level, mode=room.mode, manual_left_s=left, cfg_ver=room.cfg_ver)
            if dev == "paint-01":
                msg["fan"] = {"on": room.fan}
            else:
                msg["window"] = {"deg": room.window}
        self.publish(self.topic(dev, "state"), msg, qos=1, retain=True)

    # ---------- bağlantı ----------

    def on_online(self):
        with self.lock:
            self.connected = True
            self.log("* çevrim içi")
            self.publish_status(CENTRAL)
            for d in ROOMS:
                self.publish_status(d)
            for d in ROOMS + (CENTRAL,):
                self.publish_state(d)
            if self.buffer:
                self.log(f"  {len(self.buffer)} biriken olay gönderiliyor (replay)")
            while self.buffer:
                topic, msg = self.buffer.popleft()
                msg["replay"] = True
                self.publish(topic, msg, qos=1)
            self.emit_event(CENTRAL, "link", peer="broker", up=True)
            self.publish_state(CENTRAL)

    def start_outage(self):
        with self.lock:
            if self.outage:
                return
            self.outage = True
            self.log(f"x internet kesintisi ({OUTAGE_S} sn)")
            if not self.dry:
                # Gerçek kopmada LWT'yi broker yayınlar. Temiz disconnect LWT tetiklemediği
                # için simülatör aynı mesajı kendisi yazıyor.
                self.client.publish(self.topic(CENTRAL, "status"),
                                    json.dumps({"v": V, "dev": CENTRAL, "online": False}),
                                    qos=1, retain=True)
            self.connected = False
            self.emit_event(CENTRAL, "link", peer="broker", up=False)
        if not self.dry:
            time.sleep(0.5)
            self.client.disconnect()
            self.client.loop_stop()
        threading.Timer(OUTAGE_S, self.end_outage).start()

    def end_outage(self):
        self.outage = False
        self.log("~ internet geri geldi")
        if self.dry:
            self.on_online()
        else:
            self.client.reconnect()
            self.client.loop_start()

    # ---------- MQTT ----------

    def connect(self):
        import paho.mqtt.client as mqtt
        try:
            client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=CENTRAL, clean_session=True)
        except AttributeError:  # paho-mqtt 1.x
            client = mqtt.Client(client_id=CENTRAL, clean_session=True)
        if self.args.user:
            client.username_pw_set(self.args.user, self.args.password)
        if self.args.tls:
            ctx = ssl.create_default_context(cafile=self.args.ca) if self.args.ca else ssl.create_default_context()
            client.tls_set_context(ctx)
        client.will_set(self.topic(CENTRAL, "status"),
                        json.dumps({"v": V, "dev": CENTRAL, "online": False}), qos=1, retain=True)
        client.on_connect = self._on_connect
        client.on_message = self._on_message
        client.on_disconnect = self._on_disconnect
        client.reconnect_delay_set(min_delay=2, max_delay=30)
        self.client = client
        self.log(f"broker'a bağlanılıyor: {self.args.host}:{self.args.port}")
        client.connect(self.args.host, self.args.port, keepalive=30)
        client.loop_start()

    def _on_connect(self, client, userdata, flags, rc, properties=None):
        code = getattr(rc, "value", rc)
        if code != 0:
            self.log(f"bağlantı reddedildi: {rc}")
            return
        client.subscribe([(f"{BASE}/+/cmd", 1), (f"{BASE}/+/config", 1)])
        self.on_online()

    def _on_disconnect(self, client, userdata, *args):
        if self.connected:
            self.log("x broker bağlantısı koptu, yeniden denenecek")
            with self.lock:
                self.connected = False
                self.emit_event(CENTRAL, "link", peer="broker", up=False)

    def _on_message(self, client, userdata, msg):
        try:
            payload = json.loads(msg.payload.decode("utf-8")) if msg.payload else None
        except (ValueError, UnicodeDecodeError):
            self.log(f"geçersiz JSON: {msg.topic}")
            return
        self.handle_message(msg.topic, payload)

    # ---------- gelen mesajlar ----------

    def handle_message(self, topic, payload):
        parts = topic.split("/")
        if len(parts) < 4 or parts[0] != "fab" or parts[1] != "v1":
            return
        dev, kind = parts[2], "/".join(parts[3:])
        if payload is None or dev not in ROOMS + (CENTRAL,):
            return
        with self.lock:
            if kind == "cmd":
                self.handle_cmd(dev, payload)
            elif kind == "config":
                self.handle_config(dev, payload)

    def ack(self, dev, cmd_id, status, reason=None):
        msg = self.envelope(dev)
        msg.update(id=cmd_id, status=status, reason=reason)
        self.log(f"  komut {cmd_id} -> {status}" + (f" ({reason})" if reason else ""))
        self.publish(self.topic(dev, "cmd/ack"), msg, qos=1)

    def handle_cmd(self, dev, p):
        cmd_id, cmd, args = p.get("id"), p.get("cmd"), p.get("args") or {}
        exp = p.get("exp_ms")
        self.log(f"<- komut {dev}: {cmd} {args}")
        if exp is not None and now_ms() > exp:
            return self.ack(dev, cmd_id, "expired")

        if cmd == "resync":
            for d in (CENTRAL,) + ROOMS:
                self.publish_status(d)
                self.publish_state(d)
            return self.ack(dev, cmd_id, "ok")

        if dev not in ROOMS:
            return self.ack(dev, cmd_id, "rejected", "unknown_cmd")
        room = self.rooms[dev]
        if not room.link_up:
            return self.ack(dev, cmd_id, "rejected", "room_offline")

        if cmd == "set_mode":
            mode = args.get("mode")
            if mode not in ("auto", "manual"):
                return self.ack(dev, cmd_id, "rejected", "bad_args")
            room.mode = mode
            room.manual_until = time.monotonic() + MANUAL_TIMEOUT_S if mode == "manual" else None
            self.ack(dev, cmd_id, "ok")
            if mode == "auto":
                self.apply_auto(room)
            return self.publish_state(dev)

        if cmd == "set_fan" and dev == "paint-01":
            on = args.get("on")
            if not isinstance(on, bool):
                return self.ack(dev, cmd_id, "rejected", "bad_args")
            if room.mode != "manual":
                return self.ack(dev, cmd_id, "rejected", "auto_mode")
            if room.level == "danger" and not on:
                return self.ack(dev, cmd_id, "rejected", "danger_lock")
            self.set_actuator(room, on, "cmd")
            return self.ack(dev, cmd_id, "ok")

        if cmd == "set_window" and dev == "weld-01":
            deg = args.get("deg")
            if not isinstance(deg, int) or isinstance(deg, bool) or not 0 <= deg <= 90:
                return self.ack(dev, cmd_id, "rejected", "bad_args")
            if room.mode != "manual":
                return self.ack(dev, cmd_id, "rejected", "auto_mode")
            if room.level == "danger" and deg < 90:
                return self.ack(dev, cmd_id, "rejected", "danger_lock")
            self.set_actuator(room, deg, "cmd")
            return self.ack(dev, cmd_id, "ok")

        self.ack(dev, cmd_id, "rejected", "unknown_cmd")

    def handle_config(self, dev, p):
        ver = p.get("ver", 0)
        if dev == CENTRAL:
            if ver <= self.cards_ver:
                return
            cards = p.get("cards")
            if isinstance(cards, list):
                self.cards = {c["uid"].upper(): c for c in cards if isinstance(c, dict) and c.get("uid")}
            self.cards_ver = ver
            self.log(f"<- kart listesi v{ver}: {len(self.cards)} kart")
        else:
            room = self.rooms[dev]
            if ver <= room.cfg_ver:
                return
            thr = p.get("thr") or {}
            room.thr = {k: (thr.get(k) if thr.get(k) is not None else DEFAULT_THR[k]) for k in DEFAULT_THR}
            room.cfg_ver = ver
            self.log(f"<- {dev} eşikleri v{ver}: {room.thr}")
        self.publish_state(dev)

    # ---------- oda mantığı ----------

    def set_actuator(self, room, value, cause):
        if room.dev == "paint-01":
            value = bool(value)
            if room.fan == value:
                return
            room.fan = value
        else:
            value = 90 if value is True else (0 if value is False else int(value))
            if room.window == value:
                return
            room.window = value
        self.emit_event(room.dev, "actuator", target=ACTUATOR[room.dev], value=value, cause=cause)
        self.publish_state(room.dev)

    def apply_auto(self, room):
        if room.level == "danger":
            self.set_actuator(room, True, "danger_lock")
        elif room.mode == "auto":
            self.set_actuator(room, room.level in ("warn", "fault"), "auto")

    def compute_level(self, room):
        if time.monotonic() - self.t0 < WARMUP_S:
            return "warmup"
        f, warn, danger = room.filt, room.thr["warn"], room.thr["danger"]
        cur = room.level
        if f >= danger or (cur == "danger" and f >= danger * HYST):
            return "danger"
        if f >= warn or (cur in ("warn", "danger") and f >= warn * HYST):
            return "warn"
        return "normal"

    def tick_room(self, room):
        # sızıntı birkaç tick boyunca gaz ekler; havalandırma fazlalığı hızlı tahliye eder
        source = 0.0
        if room.leak_ticks > 0:
            room.leak_ticks -= 1
            source = 700.0
        venting = room.actuator_open()
        room.spike = room.spike * (0.75 if venting else 0.97) + source
        room.raw = int(min(4095, max(0, 400 + room.spike + random.gauss(0, 25))))
        room.filt = round(room.filt * 0.7 + room.raw * 0.3, 1)
        room.temp = round(room.temp + random.gauss(0, 0.05), 1)
        room.rh = round(min(100, max(0, room.rh + random.gauss(0, 0.2))), 1)

        if room.mode == "manual" and room.manual_until and time.monotonic() > room.manual_until:
            room.mode, room.manual_until = "auto", None
            self.log(f"  {room.dev}: manuel süre doldu, auto'ya dönüldü")
            self.publish_state(room.dev)
            self.apply_auto(room)

        new = self.compute_level(room)
        if new != room.level:
            old, room.level = room.level, new
            self.emit_event(room.dev, "alarm", **{"from": old, "to": new, "gas_filt": room.filt})
            self.publish_state(room.dev)
        self.apply_auto(room)

        if room.link_up and self.connected:
            msg = self.envelope(room.dev)
            msg.update(gas={"raw": room.raw, "filt": room.filt}, temp_c=room.temp, rh=room.rh, level=room.level)
            self.publish(self.topic(room.dev, "telemetry"), msg, qos=0)

    def telemetry_loop(self):
        interval = self.args.interval
        while self.running:
            with self.lock:
                for room in self.rooms.values():
                    if room.link_up:
                        room.last_seen = time.monotonic()
                    self.check_room_link(room)
                    self.tick_room(room)
            time.sleep(interval)

    def check_room_link(self, room):
        offline = time.monotonic() - room.last_seen > ROOM_OFFLINE_S
        if offline != self.reported_offline[room.dev]:
            self.reported_offline[room.dev] = offline
            self.emit_event(CENTRAL, "link", peer=room.dev, up=not offline)
            if self.connected:
                msg = self.envelope(room.dev)
                msg["online"] = not offline
                self.publish(self.topic(room.dev, "status"), msg, qos=1, retain=True)

    # ---------- RFID ----------

    def rfid(self):
        with self.lock:
            uid = random.choice(list(self.cards) + UNKNOWN_UIDS)
            room = random.choice(ROOMS)
            card = self.cards.get(uid)
            if card is None:
                return self.access(uid, None, None, False, "unknown_card")
            if random.random() < BUTTON_TIMEOUT_CHANCE:
                return self.access(uid, None, None, False, "button_timeout")
            if (uid, room) in self.inside:
                self.inside.discard((uid, room))
                return self.access(uid, room, "out", True, "ok")
            if room not in card.get("rooms", []):
                return self.access(uid, room, "in", False, "no_permission")
            if self.reported_offline[room]:
                return self.access(uid, room, "in", False, "room_offline")
            if self.rooms[room].level == "danger":
                return self.access(uid, room, "in", False, "room_alarm")
            self.inside.add((uid, room))
            return self.access(uid, room, "in", True, "ok")

    def access(self, uid, room, direction, granted, reason):
        name = self.cards.get(uid, {}).get("name", "?")
        self.log(f"  RFID {uid} ({name}) -> {room or '-'}: {'İZİN' if granted else 'RED'} ({reason})")
        self.emit_event(CENTRAL, "access", uid=uid, room=room, dir=direction, granted=granted, reason=reason)
        self.publish_state(CENTRAL)

    # ---------- klavye ----------

    def show(self):
        with self.lock:
            for r in self.rooms.values():
                act = f"fan={'açık' if r.fan else 'kapalı'}" if r.dev == "paint-01" else f"pencere={r.window}°"
                self.log(f"  {r.dev}: filt={r.filt} seviye={r.level} mod={r.mode} {act} "
                         f"bağlantı={'var' if r.link_up else 'yok'}")
            self.log(f"  çevrim içi={self.connected} tampon={len(self.buffer)} içeride={sorted(self.inside)}")

    def input_loop(self):
        actions = {
            "g": lambda: self.gas("paint-01"),
            "w": lambda: self.gas("weld-01"),
            "r": self.rfid,
            "l": self.toggle_link,
            "o": lambda: threading.Thread(target=self.start_outage, daemon=True).start(),
            "s": self.show,
        }
        for line in sys.stdin:
            key = line.strip().lower()
            if key == "q":
                break
            if key in actions:
                actions[key]()
            elif key:
                self.log("tuşlar: g w r l o s q")
        self.running = False

    def gas(self, dev):
        with self.lock:
            self.rooms[dev].leak_ticks = 10
            self.log(f"  {dev}: gaz sızıntısı başladı")

    def toggle_link(self):
        with self.lock:
            room = self.rooms["paint-01"]
            room.link_up = not room.link_up
            self.log(f"  paint-01 yerel bağlantısı: {'açık' if room.link_up else 'kesik'} "
                     f"(merkez {ROOM_OFFLINE_S} sn sonra fark eder)")

    # ---------- ana akış ----------

    def run(self):
        self.log(f"simülatör başladı  boot={self.boot}  {'(dry-run)' if self.dry else ''}")
        self.log("tuşlar: g=boya gaz  w=kaynak gaz  r=RFID  l=boya bağlantı  o=kesinti  s=durum  q=çıkış")
        with self.lock:
            self.emit_event(CENTRAL, "boot", reason="power_on", fw=FW)
        if self.dry:
            self.on_online()
        else:
            self.connect()
        threading.Thread(target=self.telemetry_loop, daemon=True).start()
        try:
            self.input_loop()
        except KeyboardInterrupt:
            pass
        self.running = False
        if not self.dry and self.client:
            self.client.disconnect()   # temiz çıkış: LWT yayınlanmaz
            self.client.loop_stop()
        self.log("çıkış")


def main():
    try:
        sys.stdout.reconfigure(errors="replace")
    except AttributeError:
        pass
    ap = argparse.ArgumentParser(description="Sahte merkez ESP (central-01)")
    ap.add_argument("--dry-run", action="store_true", help="broker'a bağlanmadan mesajları ekrana yaz")
    ap.add_argument("--host", default="localhost")
    ap.add_argument("--port", type=int, default=1883)
    ap.add_argument("--tls", action="store_true")
    ap.add_argument("--ca", help="broker CA sertifikası (varsayılan: sistem sertifikaları)")
    ap.add_argument("--user")
    ap.add_argument("--password")
    ap.add_argument("--interval", type=float, default=2.0, help="telemetri aralığı (sn)")
    ap.add_argument("--hide-telemetry", action="store_true", help="dry-run'da telemetriyi yazma")
    Simulator(ap.parse_args()).run()


if __name__ == "__main__":
    main()
