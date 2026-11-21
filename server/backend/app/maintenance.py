"""Günlük bakım (Vercel Cron). Anlık durumlar (merkez sessiz mi, komut cevapsız mı, oturum
kapanmadı mı) panelde okuma anında hesaplanır; burada sadece kalıcı temizlik yapılır."""
import logging

from .ingest import ts_key
from .store import ROOMS, now_ms

log = logging.getLogger("maintenance")
CHUNK = 2000


def run_once(store, settings, now: int | None = None) -> dict:
    now = now or now_ms()
    stats = {"readings_deleted": 0, "presence_stale": 0, "commands_timeout": 0}

    cutoff = now - settings.raw_retention_days * 86400_000
    for dev in ROOMS:
        old = store.query(f"readings/{dev}", end=ts_key(cutoff))
        for i in range(0, len(old), CHUNK):
            store.update({f"readings/{dev}/{k}": None for k, _ in old[i:i + CHUNK]})
        stats["readings_deleted"] += len(old)

    stale_before = now - settings.presence_stale_hours * 3600_000
    updates = {}
    for k, v in store.query("presence", order_by="status", equal="open"):
        if (v.get("in_ts") or 0) < stale_before:
            updates[f"presence/{k}/status"] = "unclosed"
            updates[f"presence/{k}/closed_ms"] = now
            stats["presence_stale"] += 1
    for k, v in store.query("commands", order_by="status", equal="sent"):
        if (v.get("exp_ms") or 0) + 15000 < now:
            updates[f"commands/{k}/status"] = "timeout"
            stats["commands_timeout"] += 1
    if updates:
        store.update(updates)
    log.info("bakım: %s", stats)
    return stats
