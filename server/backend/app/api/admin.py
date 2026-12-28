"""Yönetim: kartlar, eşikler, komutlar. Değişiklikler config/cmd olarak merkeze gönderilir.
Okumalar (kart listesi, config durumu, komut geçmişi) panelde doğrudan Firebase'den yapılır."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..auth import admin_user
from ..control import (COMMAND_SPECS, build_cards_config, commit_cards_config, config_topic,
                       latest_payloads, new_command, save_room_config)
from ..store import CENTRAL, ROOMS, now_ms

router = APIRouter(prefix="/api", tags=["yönetim"])

UID_PATTERN = r"^[0-9A-Fa-f]{8,20}$"


class CardIn(BaseModel):
    uid: str = Field(pattern=UID_PATTERN)
    name: str = Field(min_length=1, max_length=24)
    rooms: list[str] = []
    active: bool = True


class CardUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=24)
    rooms: list[str] | None = None
    active: bool | None = None


class RoomConfigIn(BaseModel):
    warn: int | None = Field(None, ge=0, le=4095)
    danger: int | None = Field(None, ge=0, le=4095)
    telemetry_s: int = Field(2, ge=1, le=60)
    hum_warn: int = Field(60, ge=1, le=99)
    hum_close: int = Field(52, ge=0, le=98)
    hum_danger: int = Field(80, ge=2, le=100)


class CommandIn(BaseModel):
    dev: str
    cmd: str
    args: dict = {}


def _check_rooms(rooms: list[str]):
    bad = [r for r in rooms if r not in ROOMS]
    if bad:
        raise HTTPException(400, f"Bilinmeyen oda: {', '.join(bad)}")


def _apply_cards(request: Request, cards: dict, user: dict, changed: dict) -> dict:
    """Yeni kart listesini doğrular, kaydeder ve merkeze gönderir."""
    sv = request.app.state.services()
    try:
        payload = build_cards_config(sv.store, cards)
    except ValueError as e:
        raise HTTPException(400, str(e))
    sv.store.update(changed)
    commit_cards_config(sv.store, payload, user["email"])
    published = sv.publisher.publish(config_topic(CENTRAL), payload, retain=True)
    return {"ok": True, "ver": payload["ver"], "published": published}


def _name_past_records(store, uid: str, name: str):
    """Kart adlandırılmadan önceki kayıtlarda da isim görünsün (bulunma ve son 1000 kart okutma)."""
    updates = {f"presence/{k}/card_name": name
               for k, v in store.query("presence", order_by="uid", equal=uid) if v.get("card_name") != name}
    updates.update({f"access_log/{k}/card_name": name
                    for k, v in store.query("access_log", order_by="ts", limit_last=1000)
                    if v.get("uid") == uid and v.get("card_name") != name})
    if updates:
        store.update(updates)


@router.post("/cards")
def add_card(body: CardIn, request: Request, user=Depends(admin_user)):
    _check_rooms(body.rooms)
    sv = request.app.state.services()
    uid = body.uid.upper()
    cards = sv.store.get("cards") or {}
    if uid in cards:
        raise HTTPException(409, "Bu kart zaten kayıtlı")
    card = {"name": body.name.strip(), "active": body.active, "created_ms": now_ms(),
            "rooms": {r: True for r in body.rooms}}
    cards[uid] = card
    result = _apply_cards(request, cards, user, {f"cards/{uid}": card})
    _name_past_records(sv.store, uid, card["name"])
    return result


@router.put("/cards/{uid}")
def update_card(uid: str, body: CardUpdate, request: Request, user=Depends(admin_user)):
    sv = request.app.state.services()
    uid = uid.upper()
    cards = sv.store.get("cards") or {}
    if uid not in cards:
        raise HTTPException(404, "Kart bulunamadı")
    card = cards[uid]
    if body.name is not None:
        card["name"] = body.name.strip()
    if body.active is not None:
        card["active"] = body.active
    if body.rooms is not None:
        _check_rooms(body.rooms)
        card["rooms"] = {r: True for r in body.rooms}
    result = _apply_cards(request, cards, user, {f"cards/{uid}": card})
    if body.name is not None:
        _name_past_records(sv.store, uid, card["name"])
    return result


@router.delete("/cards/{uid}")
def delete_card(uid: str, request: Request, user=Depends(admin_user)):
    sv = request.app.state.services()
    uid = uid.upper()
    cards = sv.store.get("cards") or {}
    if uid not in cards:
        raise HTTPException(404, "Kart bulunamadı")
    del cards[uid]
    return _apply_cards(request, cards, user, {f"cards/{uid}": None})


@router.put("/config/{dev}")
def put_config(dev: str, body: RoomConfigIn, request: Request, user=Depends(admin_user)):
    if dev not in ROOMS:
        raise HTTPException(404, "Bilinmeyen oda")
    if (body.warn is None) != (body.danger is None):
        raise HTTPException(400, "Uyarı ve tehlike eşikleri birlikte girilmeli (ya da ikisi de boş)")
    if body.warn is not None and body.warn >= body.danger:
        raise HTTPException(400, "Uyarı eşiği tehlike eşiğinden küçük olmalı")
    if not body.hum_close < body.hum_warn < body.hum_danger:
        raise HTTPException(400, "Nem eşikleri kapama < uyarı < tehlike olmalı")
    sv = request.app.state.services()
    payload = save_room_config(sv.store, dev, body.warn, body.danger, body.telemetry_s, user["email"],
                               body.hum_warn, body.hum_close, body.hum_danger)
    published = sv.publisher.publish(config_topic(dev), payload, retain=True)
    return {"ok": True, "ver": payload["ver"], "published": published}


@router.post("/config/republish")
def republish(request: Request, _=Depends(admin_user)):
    """Son ayarları broker'a yeniden gönder (broker'ın retained mesajları silinmişse)."""
    sv = request.app.state.services()
    results = {dev: sv.publisher.publish(config_topic(dev), p, retain=True)
               for dev, p in latest_payloads(sv.store).items()}
    return {"ok": all(results.values()), "results": results}


@router.post("/commands")
def send_command(body: CommandIn, request: Request, user=Depends(admin_user)):
    spec = COMMAND_SPECS.get(body.cmd)
    if not spec:
        raise HTTPException(400, "Bilinmeyen komut")
    devs, valid = spec
    if body.dev not in devs:
        raise HTTPException(400, f"{body.cmd} komutu {body.dev} için geçerli değil")
    if not valid(body.args):
        raise HTTPException(400, "Komut parametreleri hatalı")
    sv = request.app.state.services()
    payload = new_command(sv.store, body.dev, body.cmd, body.args, sv.settings.cmd_ttl_s, user["email"])
    if not sv.publisher.publish(f"fab/v1/{body.dev}/cmd", payload):
        sv.store.update({f"commands/{payload['id']}/status": "timeout",
                         f"commands/{payload['id']}/reason": "publish_failed"})
        raise HTTPException(503, "Komut broker'a iletilemedi")
    return {"id": payload["id"], "exp_ms": payload["exp_ms"]}
