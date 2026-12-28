"""Sunucu → ESP: config (kart listesi, eşikler) ve komutlar."""
import json
import os
import time

from .store import CENTRAL, ROOMS, now_ms

CONFIG_MAX_BYTES = 1900          # PubSubClient tamponu 2048; topic ve başlık için pay bırakıldı

COMMAND_SPECS = {
    # cmd: (izinli cihazlar, args doğrulayıcı)
    "set_mode": (ROOMS, lambda a: a.get("mode") in ("auto", "manual") and set(a) == {"mode"}),
    "set_fan": (("paint-01",), lambda a: isinstance(a.get("on"), bool) and set(a) == {"on"}),
    "set_led": (ROOMS, lambda a: isinstance(a.get("on"), bool) and set(a) == {"on"}),
    "set_buzzer": (ROOMS, lambda a: isinstance(a.get("on"), bool) and set(a) == {"on"}),
    "open_door": ((CENTRAL,), lambda a: a.get("room") in ROOMS and set(a) == {"room"}),
    "set_window": (("weld-01",), lambda a: isinstance(a.get("deg"), int) and not isinstance(a.get("deg"), bool)
                   and 0 <= a["deg"] <= 90 and set(a) == {"deg"}),
    "resync": ((CENTRAL,), lambda a: a == {}),
}


def config_topic(dev: str) -> str:
    return f"fab/v1/{dev}/config"


def next_ver(store, dev: str) -> int:
    """Artan sürüm, saniye cinsinden zaman tabanlı: veriler silinse bile cihazdaki sürümün
    gerisinde kalmaz (cihaz eski sürümü yok sayar)."""
    prev = store.get(f"config/{dev}/ver") or 0
    return max(prev + 1, int(time.time()))


def card_list(cards: dict | None) -> list[dict]:
    out = []
    for uid, c in sorted((cards or {}).items()):
        if c.get("active", True):
            rooms = sorted(r for r, on in (c.get("rooms") or {}).items() if on and r in ROOMS)
            out.append({"uid": uid, "name": c.get("name", ""), "rooms": rooms})
    return out


def cards_payload(cards: dict | None, ver: int) -> dict:
    return {"v": 1, "ver": ver, "cards": card_list(cards)}


def payload_size(payload: dict) -> int:
    return len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def room_payload(ver: int, warn, danger, telemetry_s: int, hum_warn=60, hum_close=52, hum_danger=80) -> dict:
    return {"v": 1, "ver": ver, "thr": {"warn": 1500 if warn is None else warn,
                                          "danger": 2500 if danger is None else danger}, "telemetry_s": telemetry_s,
            "hum_warn": hum_warn, "hum_close": hum_close, "hum_danger": hum_danger}


def save_room_config(store, dev: str, warn, danger, telemetry_s: int, user: str | None,
                     hum_warn=60, hum_close=52, hum_danger=80) -> dict:
    ver = next_ver(store, dev)
    store.set(f"config/{dev}", {"ver": ver, "warn": warn, "danger": danger, "telemetry_s": telemetry_s,
                                "hum_warn": hum_warn, "hum_close": hum_close, "hum_danger": hum_danger,
                                "created_ms": now_ms(), "created_by": user, "applied_ms": None})
    return room_payload(ver, warn, danger, telemetry_s, hum_warn, hum_close, hum_danger)


def build_cards_config(store, cards: dict | None) -> dict:
    """Kart listesinden yeni config üretir. Boyut sınırı aşılırsa ValueError (hiçbir şey yazılmaz)."""
    ver = next_ver(store, CENTRAL)
    payload = cards_payload(cards, ver)
    size = payload_size(payload)
    if size > CONFIG_MAX_BYTES:
        raise ValueError(f"Kart listesi çok büyük ({size} bayt, sınır {CONFIG_MAX_BYTES}). "
                         "Kullanılmayan kartları silin veya isimleri kısaltın.")
    return payload


def commit_cards_config(store, payload: dict, user: str | None):
    store.set(f"config/{CENTRAL}", {"ver": payload["ver"], "size": payload_size(payload),
                                    "max_bytes": CONFIG_MAX_BYTES, "created_ms": now_ms(),
                                    "created_by": user, "applied_ms": None})


def new_command(store, dev: str, cmd: str, args: dict, ttl_s: int, user: str | None) -> dict:
    cid = "c-" + os.urandom(5).hex()
    created = now_ms()
    exp = created + ttl_s * 1000
    store.set(f"commands/{cid}", {"dev": dev, "cmd": cmd, "args": json.dumps(args), "created_ms": created,
                                  "exp_ms": exp, "created_by": user, "status": "sent"})
    return {"v": 1, "id": cid, "cmd": cmd, "args": args, "exp_ms": exp}


def latest_payloads(store) -> dict[str, dict]:
    """Kayıtlı son config'lerden yayınlanacak mesajları yeniden üretir."""
    out = {}
    c = store.get(f"config/{CENTRAL}")
    if c and c.get("ver"):
        out[CENTRAL] = cards_payload(store.get("cards"), c["ver"])
    for dev in ROOMS:
        r = store.get(f"config/{dev}")
        if r and r.get("ver"):
            out[dev] = room_payload(r["ver"], r.get("warn"), r.get("danger"), r.get("telemetry_s", 2),
                                    r.get("hum_warn", 60), r.get("hum_close", 52), r.get("hum_danger", 80))
    return out
