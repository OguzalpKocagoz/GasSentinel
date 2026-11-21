"""Firebase Authentication: token doğrulama ve kullanıcı yönetimi. Testlerde FakeIdentity."""
import logging
from dataclasses import dataclass

log = logging.getLogger("identity")


@dataclass
class IdUser:
    uid: str
    email: str | None


class FirebaseIdentity:
    def __init__(self):
        from firebase_admin import auth   # FirebaseStore uygulamayı başlatmış olmalı
        self.auth = auth

    def verify(self, token: str) -> IdUser | None:
        try:
            # Sunucu saati birkaç saniye geride olabilir ("Token used too early"); tolerans tanı.
            d = self.auth.verify_id_token(token, clock_skew_seconds=60)
        except Exception as e:  # noqa: BLE001
            log.warning("token doğrulanamadı: %s", e)
            return None
        return IdUser(d["uid"], (d.get("email") or "").lower() or None)

    def create_user(self, email: str, password: str) -> str:
        return self.auth.create_user(email=email, password=password).uid

    def update_password(self, uid: str, password: str) -> None:
        self.auth.update_user(uid, password=password)

    def find_uid(self, email: str) -> str | None:
        try:
            return self.auth.get_user_by_email(email).uid
        except self.auth.UserNotFoundError:
            return None

    def email_of(self, uid: str) -> str | None:
        try:
            return self.auth.get_user(uid).email
        except self.auth.UserNotFoundError:
            return None

    def delete_user(self, uid: str) -> None:
        try:
            self.auth.delete_user(uid)
        except self.auth.UserNotFoundError:
            pass


class FakeIdentity:
    """Testler için: token = 'tok-<uid>'."""

    def __init__(self):
        self.users: dict[str, dict] = {}

    def add(self, uid: str, email: str, password: str = "x"):
        self.users[uid] = {"email": email.lower(), "password": password}

    def verify(self, token: str) -> IdUser | None:
        uid = token[4:] if token.startswith("tok-") else None
        u = self.users.get(uid)
        return IdUser(uid, u["email"]) if u else None

    def create_user(self, email: str, password: str) -> str:
        if self.find_uid(email):
            raise ValueError("EMAIL_EXISTS")
        uid = f"u{len(self.users) + 1}"
        self.add(uid, email, password)
        return uid

    def update_password(self, uid: str, password: str) -> None:
        self.users[uid]["password"] = password

    def find_uid(self, email: str) -> str | None:
        return next((u for u, d in self.users.items() if d["email"] == email.lower()), None)

    def email_of(self, uid: str) -> str | None:
        return self.users.get(uid, {}).get("email")

    def delete_user(self, uid: str) -> None:
        self.users.pop(uid, None)
