# Vercel FastAPI servisi ("app", vercel.json → services). /api/* istekleri buraya gelir.
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "backend"))

from app.main import create_app  # noqa: E402

_app = create_app()


async def app(scope, receive, send):
    """Vercel isteği /api önekiyle ya da öneki silinmiş olarak iletebilir; ikisini de kabul et."""
    if scope["type"] in ("http", "websocket"):
        path = scope.get("path", "")
        if not path.startswith("/api"):
            scope = dict(scope, path="/api" + (path if path.startswith("/") else "/" + path))
    await _app(scope, receive, send)
