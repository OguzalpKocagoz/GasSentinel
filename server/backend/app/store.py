"""
Veri erişimi. Üretimde Firebase Realtime Database, testlerde bellekte çalışan bir taklit.
İkisi de aynı küçük arayüzü sunar:

    get(path) / set(path, value) / update({path: value, ...}) / transaction(path, fn) / query(...)

Yollar 'devices/paint-01/state' biçimindedir. set(path, None) siler.
transaction(fn): fn mevcut değeri alır, yeni değeri döndürür; iptal için istisna fırlatır.
"""
import copy
import json
import threading
import time
from typing import Any, Callable

DEVICES = {"paint-01": "room", "weld-01": "room", "central-01": "central"}
ROOMS = ("paint-01", "weld-01")
CENTRAL = "central-01"


def now_ms() -> int:
    return int(time.time() * 1000)


def _clean(v):
    """Firebase null değerleri ve boş düğümleri saklamaz."""
    if isinstance(v, dict):
        out = {k: _clean(x) for k, x in v.items()}
        out = {k: x for k, x in out.items() if x is not None}
        return out or None
    return v


def _parts(path: str) -> list[str]:
    return [p for p in path.strip("/").split("/") if p]


class MemoryStore:
    """Testler ve yerel deneme için. Firebase'in davranışını taklit eder (boş düğümler silinir)."""

    def __init__(self):
        self.root: dict = {}
        self.lock = threading.RLock()

    def _node(self, parts, create=False):
        cur = self.root
        for p in parts:
            if not isinstance(cur, dict) or p not in cur:
                if not create:
                    return None
                cur[p] = {}
            cur = cur[p]
        return cur

    def get(self, path: str) -> Any:
        with self.lock:
            parts = _parts(path)
            if not parts:
                return copy.deepcopy(self.root) or None
            parent = self._node(parts[:-1])
            if not isinstance(parent, dict):
                return None
            return copy.deepcopy(parent.get(parts[-1]))

    def _prune(self, parts):
        for i in range(len(parts), 0, -1):
            node = self._node(parts[:i])
            if isinstance(node, dict) and not node:
                parent = self._node(parts[:i - 1]) if i > 1 else self.root
                parent.pop(parts[i - 1], None)

    def set(self, path: str, value: Any) -> None:
        with self.lock:
            parts = _parts(path)
            value = _clean(json.loads(json.dumps(value))) if value is not None else None   # JSON uyumu
            parent = self._node(parts[:-1], create=value is not None)
            if parent is None:
                return
            if value is None:
                parent.pop(parts[-1], None)
                self._prune(parts[:-1])
            else:
                parent[parts[-1]] = value

    def update(self, updates: dict[str, Any]) -> None:
        with self.lock:
            for path, value in updates.items():
                self.set(path, value)

    def transaction(self, path: str, fn: Callable[[Any], Any]) -> Any:
        with self.lock:
            new = fn(self.get(path))
            self.set(path, new)
            return new

    def query(self, path: str, order_by: str = "$key", start=None, end=None, equal=None,
              limit_last: int | None = None) -> list[tuple[str, Any]]:
        with self.lock:
            node = self.get(path) or {}
        items = list(node.items())

        def key(kv):
            return kv[0] if order_by == "$key" else (kv[1] or {}).get(order_by) if isinstance(kv[1], dict) else None

        if equal is not None:
            items = [kv for kv in items if key(kv) == equal]
        if start is not None:
            items = [kv for kv in items if key(kv) is not None and key(kv) >= start]
        if end is not None:
            items = [kv for kv in items if key(kv) is not None and key(kv) <= end]
        items.sort(key=lambda kv: (key(kv) is None, key(kv) if key(kv) is not None else 0))
        if limit_last:
            items = items[-limit_last:]
        return items


class FirebaseStore:
    """Firebase Realtime Database (firebase-admin). Sunucu yetkisiyle yazar; güvenlik kuralları
    tarayıcı içindir (database.rules.json)."""

    def __init__(self, service_account_json: str, db_url: str):
        import firebase_admin
        from firebase_admin import credentials, db

        if not firebase_admin._apps:
            cred = credentials.Certificate(json.loads(service_account_json))
            firebase_admin.initialize_app(cred, {"databaseURL": db_url})
        self.db = db

    def get(self, path: str) -> Any:
        return self.db.reference(path).get()

    def set(self, path: str, value: Any) -> None:
        ref = self.db.reference(path)
        if value is None:
            ref.delete()
        else:
            ref.set(value)

    def update(self, updates: dict[str, Any]) -> None:
        if updates:
            self.db.reference("/").update(updates)

    def transaction(self, path: str, fn: Callable[[Any], Any]) -> Any:
        return self.db.reference(path).transaction(fn)

    def query(self, path: str, order_by: str = "$key", start=None, end=None, equal=None,
              limit_last: int | None = None) -> list[tuple[str, Any]]:
        ref = self.db.reference(path)
        q = ref.order_by_key() if order_by == "$key" else ref.order_by_child(order_by)
        if equal is not None:
            q = q.equal_to(equal)
        if start is not None:
            q = q.start_at(start)
        if end is not None:
            q = q.end_at(end)
        if limit_last:
            q = q.limit_to_last(limit_last)
        res = q.get() or {}
        return list(res.items())
