"""
FastAPI uygulaması. Vercel'de server/api/index.py üzerinden çalışır.

Yerel çalıştırma (server/backend klasöründen):
    uvicorn app.main:create_app --factory --port 8000
"""
import logging
import os
import threading
from dataclasses import dataclass

from fastapi import FastAPI, HTTPException

from .api import admin, auth as account, system
from .config import Settings
from .ingest import Ingest

log = logging.getLogger("app")


@dataclass
class Services:
    settings: Settings
    store: object
    identity: object
    publisher: object
    ingest: Ingest


def _default_publisher(settings: Settings):
    # Yerel geliştirme: EMQX yerine doğrudan bir MQTT broker'a yayın (tools/bridge.py ile birlikte)
    local = os.getenv("LOCAL_MQTT_PUBLISH")          # ör. 127.0.0.1:1883
    if local:
        from .publisher import LocalMqttPublisher
        host, _, port = local.partition(":")
        return LocalMqttPublisher(host, int(port or 1883))
    from .publisher import EmqxPublisher
    return EmqxPublisher(settings.emqx_api_url, settings.emqx_app_id, settings.emqx_app_secret)


def create_app(settings: Settings | None = None, store=None, identity=None, publisher=None) -> FastAPI:
    settings = settings or Settings.from_env()
    logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"),
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    lock = threading.Lock()
    cache: dict[str, Services] = {}

    def services() -> Services:
        """Firebase bağlantısı ilk istekte kurulur; ayarlar eksikse anlaşılır bir hata döner."""
        if "sv" in cache:
            return cache["sv"]
        with lock:
            if "sv" not in cache:
                st, idt = store, identity
                if st is None or idt is None:
                    if not (settings.firebase_service_account and settings.firebase_db_url):
                        raise HTTPException(503, "Sunucu ayarları eksik: FIREBASE_SERVICE_ACCOUNT ve FIREBASE_DB_URL")
                    from .identity import FirebaseIdentity
                    from .store import FirebaseStore
                    st = st or FirebaseStore(settings.firebase_service_account, settings.firebase_db_url)
                    idt = idt or FirebaseIdentity()
                pub = publisher or _default_publisher(settings)
                cache["sv"] = Services(settings, st, idt, pub, Ingest(st))
        return cache["sv"]

    app = FastAPI(title="Akıllı Fabrika", docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.state.settings = settings
    app.state.services = services
    for r in (system.router, account.router, admin.router):
        app.include_router(r)
    return app
