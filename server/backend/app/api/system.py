"""EMQX webhook girişi, günlük bakım (Vercel Cron) ve sağlık kontrolü."""
import hmac
import json
import logging

from fastapi import APIRouter, HTTPException, Request

from ..maintenance import run_once

router = APIRouter(prefix="/api", tags=["sistem"])
log = logging.getLogger("ingest-api")


def _secret_ok(given: str | None, expected: str) -> bool:
    return bool(expected) and given is not None and hmac.compare_digest(given.encode(), expected.encode())


def _first_int(d: dict, *names):
    for n in names:
        v = d.get(n)
        if isinstance(v, int) and not isinstance(v, bool):
            return v
        if isinstance(v, str) and v.isdigit():
            return int(v)
    return None


@router.post("/ingest")
async def ingest(request: Request):
    """EMQX HTTP Server entegrasyonu buraya POST eder.
    Gövde: {"topic": "...", "payload": "<json metin>" | {...}, "publish_received_at": <ms>}
    Tek mesaj ya da mesaj dizisi kabul edilir."""
    sv = request.app.state.services()
    if not _secret_ok(request.headers.get("x-ingest-secret"), sv.settings.ingest_secret):
        raise HTTPException(401, "Geçersiz ingest anahtarı")
    raw = await request.body()
    try:
        body = json.loads(raw)
    except ValueError:
        log.warning("ingest: gövde JSON değil: %r", raw[:300])
        raise HTTPException(400, "Gövde JSON değil")
    items = body if isinstance(body, list) else [body]
    results = []
    for it in items[:100]:
        if not isinstance(it, dict):
            results.append("invalid")
            continue
        results.append(sv.ingest.handle(
            it.get("topic"), it.get("payload"),
            broker_ts=_first_int(it, "publish_received_at", "broker_ts", "timestamp")))
    if any(r != "ok" for r in results):
        # Atlanan mesajların biçimi Vercel loglarında görünsün (EMQX ayar hatalarını bulmak için).
        log.warning("ingest: sonuç=%s gövde=%r", results, raw[:500])
    # Geçersiz mesajlar da 200 döner: EMQX aynı bozuk mesajı tekrar tekrar göndermesin.
    return {"results": results}


@router.get("/cron/maintenance")
def maintenance(request: Request):
    sv = request.app.state.services()
    header = request.headers.get("authorization", "")
    if not _secret_ok(header[7:] if header.lower().startswith("bearer ") else None, sv.settings.cron_secret):
        raise HTTPException(401, "Yetkisiz")
    return run_once(sv.store, sv.settings)


@router.get("/health")
def health(request: Request):
    s = request.app.state.settings
    return {"ok": True,
            "firebase_configured": bool(s.firebase_service_account and s.firebase_db_url),
            "emqx_configured": bool(s.emqx_api_url and s.emqx_app_id and s.emqx_app_secret),
            "ingest_configured": bool(s.ingest_secret)}
