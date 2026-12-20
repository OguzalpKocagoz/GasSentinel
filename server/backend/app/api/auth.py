"""Hesap: oturumdaki kullanıcı ve panel kullanıcılarının yönetimi (Firebase Authentication)."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..auth import ROLES, admin_user, current_user

router = APIRouter(prefix="/api", tags=["hesap"])


class UserIn(BaseModel):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str | None = Field(None, min_length=8, max_length=128)
    role: str


@router.get("/me")
def me(user=Depends(current_user)):
    return user


@router.get("/users")
def list_users(request: Request, _=Depends(admin_user)):
    sv = request.app.state.services()
    roles = sv.store.get("roles") or {}
    users = [{"uid": uid, "email": sv.identity.email_of(uid), "role": role} for uid, role in roles.items()]
    return sorted(users, key=lambda u: (u["email"] or ""))


@router.post("/users")
def upsert_user(body: UserIn, request: Request, user=Depends(admin_user)):
    """Var olan e-posta: rolü (ve verildiyse parolası) güncellenir. Yoksa hesap oluşturulur."""
    if body.role not in ROLES:
        raise HTTPException(400, "Rol admin, painter ya da welder olmalı")
    sv = request.app.state.services()
    email = body.email.strip().lower()
    uid = sv.identity.find_uid(email)
    if uid:
        if uid == user["uid"] and body.role != "admin":
            raise HTTPException(400, "Kendi yönetici yetkinizi kaldıramazsınız")
        if body.password:
            sv.identity.update_password(uid, body.password)
    else:
        if not body.password:
            raise HTTPException(400, "Yeni kullanıcı için parola gerekli (en az 8 karakter)")
        uid = sv.identity.create_user(email, body.password)
    sv.store.set(f"roles/{uid}", body.role)
    return {"uid": uid, "email": email, "role": body.role}


@router.delete("/users/{uid}")
def delete_user(uid: str, request: Request, user=Depends(admin_user)):
    if uid == user["uid"]:
        raise HTTPException(400, "Kendi hesabınızı silemezsiniz")
    sv = request.app.state.services()
    sv.identity.delete_user(uid)
    sv.store.set(f"roles/{uid}", None)
    return {"ok": True}
