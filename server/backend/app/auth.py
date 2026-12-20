"""Firebase Authentication ID token'ı ile istek doğrulama. Roller: roles/{uid} = admin | painter | welder.
Boyacı yalnızca boya odasını, kaynakçı yalnızca kaynak odasını okuyabilir (database.rules.json)."""
from fastapi import HTTPException, Request

ROLES = ("admin", "painter", "welder")


def current_user(request: Request) -> dict:
    sv = request.app.state.services()
    header = request.headers.get("authorization", "")
    token = header[7:] if header.lower().startswith("bearer ") else ""
    who = sv.identity.verify(token) if token else None
    if not who:
        raise HTTPException(401, "Giriş gerekli")
    role = sv.store.get(f"roles/{who.uid}")
    if role not in ROLES and who.email and who.email in sv.settings.admin_emails:
        role = "admin"                       # ADMIN_EMAILS'teki hesap ilk girişte yönetici olur
        sv.store.set(f"roles/{who.uid}", role)
    if role == "viewer":                     # boyacı/kaynakçı ayrımından önce açılmış hesap
        raise HTTPException(403, "Hesabınıza görev atanmamış. Yöneticiniz Boyacı ya da Kaynakçı seçmeli.")
    if role not in ROLES:
        raise HTTPException(403, "Bu hesaba panel yetkisi verilmemiş. Yöneticinize başvurun.")
    return {"uid": who.uid, "email": who.email, "role": role}


def admin_user(request: Request) -> dict:
    user = current_user(request)
    if user["role"] != "admin":
        raise HTTPException(403, "Bu işlem için yönetici yetkisi gerekli")
    return user
