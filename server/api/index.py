# Vercel Python fonksiyonu: /api/* istekleri buraya yönlendirilir (vercel.json → rewrites).
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "backend"))

from app.main import create_app  # noqa: E402

app = create_app()
