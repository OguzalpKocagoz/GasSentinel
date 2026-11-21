"""Ortam değişkenlerinden okunan ayarlar. Liste ve açıklamalar: server/.env.example"""
import os
from dataclasses import dataclass, field


def _int(name: str, default: int) -> int:
    v = os.getenv(name)
    return int(v) if v not in (None, "") else default


@dataclass
class Settings:
    # Firebase (Realtime Database + Authentication)
    firebase_service_account: str = ""      # servis hesabı JSON'unun tamamı (tek satır)
    firebase_db_url: str = ""               # https://<proje>-default-rtdb.<bölge>.firebasedatabase.app
    admin_emails: list[str] = field(default_factory=list)

    # EMQX Cloud
    ingest_secret: str = ""                 # EMQX webhook'unun X-Ingest-Secret başlığı
    emqx_api_url: str = ""                  # konsoldaki REST API adresi (sonunda /publish OLMADAN)
    emqx_app_id: str = ""
    emqx_app_secret: str = ""

    # Vercel Cron
    cron_secret: str = ""

    # İş kuralları
    raw_retention_days: int = 7
    presence_stale_hours: int = 8
    cmd_ttl_s: int = 30

    @classmethod
    def from_env(cls) -> "Settings":
        sa = os.getenv("FIREBASE_SERVICE_ACCOUNT", "")
        sa_file = os.getenv("FIREBASE_SERVICE_ACCOUNT_FILE", "")
        if not sa and sa_file and os.path.isfile(sa_file):
            # Yerel geliştirme: anahtar proje dışındaki dosyada durur, .env'de sadece yolu yazar.
            with open(sa_file, encoding="utf-8") as f:
                sa = f.read()
        return cls(
            firebase_service_account=sa,
            firebase_db_url=os.getenv("FIREBASE_DB_URL", ""),
            admin_emails=[e.strip().lower() for e in os.getenv("ADMIN_EMAILS", "").split(",") if e.strip()],
            ingest_secret=os.getenv("INGEST_SECRET", ""),
            emqx_api_url=os.getenv("EMQX_API_URL", "").rstrip("/"),
            emqx_app_id=os.getenv("EMQX_APP_ID", ""),
            emqx_app_secret=os.getenv("EMQX_APP_SECRET", ""),
            cron_secret=os.getenv("CRON_SECRET", ""),
            raw_retention_days=_int("RAW_RETENTION_DAYS", 7),
            presence_stale_hours=_int("PRESENCE_STALE_HOURS", 8),
            cmd_ttl_s=_int("CMD_TTL_S", 30),
        )
