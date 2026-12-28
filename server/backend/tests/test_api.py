import json

import pytest
from fastapi.testclient import TestClient

from app.main import create_app

ADMIN = {"Authorization": "Bearer tok-admin1"}


@pytest.fixture
def client(settings, store, identity, publisher):
    app = create_app(settings, store=store, identity=identity, publisher=publisher)
    with TestClient(app) as c:
        c.store, c.identity, c.pub = store, identity, publisher
        yield c


def test_auth(client):
    assert client.get("/api/me").status_code == 401
    assert client.get("/api/me", headers={"Authorization": "Bearer yanlis"}).status_code == 401
    r = client.get("/api/me", headers=ADMIN)                       # ADMIN_EMAILS → ilk girişte yönetici
    assert r.status_code == 200 and r.json()["role"] == "admin"
    assert client.store.get("roles/admin1") == "admin"
    client.identity.add("x9", "kimse@test.com")
    assert client.get("/api/me", headers={"Authorization": "Bearer tok-x9"}).status_code == 403


def test_users(client):
    r = client.post("/api/users", headers=ADMIN, json={"email": "Izleyici@Test.com", "password": "parola123",
                                                       "role": "painter"})
    assert r.status_code == 200
    uid = r.json()["uid"]
    viewer = {"Authorization": f"Bearer tok-{uid}"}
    assert client.get("/api/me", headers=viewer).json()["role"] == "painter"
    assert client.post("/api/cards", headers=viewer, json={"uid": "04A1B2C3", "name": "X"}).status_code == 403
    assert client.post("/api/users", headers=ADMIN, json={"email": "yeni@test.com", "role": "painter"}).status_code == 400
    emails = [u["email"] for u in client.get("/api/users", headers=ADMIN).json()]
    assert "izleyici@test.com" in emails
    assert client.delete("/api/users/admin1", headers=ADMIN).status_code == 400
    assert client.delete(f"/api/users/{uid}", headers=ADMIN).status_code == 200
    assert client.get("/api/me", headers=viewer).status_code == 401


def test_roles(client):
    assert client.post("/api/users", headers=ADMIN, json={"email": "a@test.com", "password": "parola123",
                                                          "role": "viewer"}).status_code == 400
    client.identity.add("eski", "eski@test.com")                   # ayrımdan önceki "viewer" hesabı
    client.store.set("roles/eski", "viewer")
    old = {"Authorization": "Bearer tok-eski"}
    assert client.get("/api/me", headers=old).status_code == 403
    assert client.post("/api/users", headers=ADMIN, json={"email": "eski@test.com", "role": "welder"}).status_code == 200
    assert client.get("/api/me", headers=old).json()["role"] == "welder"
    client.get("/api/me", headers=ADMIN)
    assert client.post("/api/users", headers=ADMIN, json={"email": "admin@test.com", "role": "painter"}).status_code == 400


def test_card_name_fills_past_records(client):
    for ms, action in ((1, "enter"), (2, "exit")):
        msg = {"v": 1, "dev": "central-01", "uid": "C0DB2332", "door": 1, "room": "paint-01", "action": action, "ms": ms}
        r = client.post("/api/ingest", json={"topic": "fab/v1/central-01/door", "payload": json.dumps(msg)},
                        headers={"X-Ingest-Secret": "ing-secret"})
        assert r.json() == {"results": ["ok"]}
    assert client.post("/api/cards", headers=ADMIN, json={"uid": "C0DB2332", "name": "Ali"}).status_code == 200
    assert [v["card_name"] for v in client.store.get("access_log").values()] == ["Ali", "Ali"]
    client.put("/api/cards/C0DB2332", headers=ADMIN, json={"name": "Ali Y."})
    p = list(client.store.get("presence").values())
    assert len(p) == 1 and p[0]["card_name"] == "Ali Y." and p[0]["in_ts"] and p[0]["out_ts"]


def test_cards_publish_config(client):
    r = client.post("/api/cards", headers=ADMIN, json={"uid": "04a1b2c3", "name": "Ayşe",
                                                       "rooms": ["paint-01", "weld-01"]})
    assert r.status_code == 200 and r.json()["published"]
    topic, payload, retain = client.pub.published[-1]
    assert topic == "fab/v1/central-01/config" and retain
    assert payload["cards"] == [{"uid": "04A1B2C3", "name": "Ayşe", "rooms": ["paint-01", "weld-01"]}]
    v1 = payload["ver"]
    assert client.post("/api/cards", headers=ADMIN, json={"uid": "04A1B2C3", "name": "T"}).status_code == 409
    assert client.post("/api/cards", headers=ADMIN, json={"uid": "04A1B2C4", "name": "X",
                                                          "rooms": ["mutfak"]}).status_code == 400
    client.put("/api/cards/04A1B2C3", headers=ADMIN, json={"rooms": ["weld-01"]})
    payload = client.pub.published[-1][1]
    assert payload["ver"] > v1 and payload["cards"][0]["rooms"] == ["weld-01"]
    client.put("/api/cards/04A1B2C3", headers=ADMIN, json={"active": False})
    assert client.pub.published[-1][1]["cards"] == []
    assert client.delete("/api/cards/04A1B2C3", headers=ADMIN).status_code == 200
    assert client.store.get("cards") is None
    assert client.store.get("config/central-01/ver") == client.pub.published[-1][1]["ver"]


def test_card_list_size_limit(client):
    status = None
    for i in range(60):
        status = client.post("/api/cards", headers=ADMIN, json={
            "uid": f"04{i:06X}", "name": "Çok Uzun İsimli Personel", "rooms": ["paint-01", "weld-01"]}).status_code
        if status != 200:
            break
    assert status == 400
    assert client.store.get("config/central-01/size") <= 1900


def test_broker_down(client):
    client.pub.ok = False
    r = client.post("/api/cards", headers=ADMIN, json={"uid": "04A1B2C3", "name": "A"})
    assert r.status_code == 200 and r.json()["published"] is False
    assert client.post("/api/commands", headers=ADMIN,
                       json={"dev": "central-01", "cmd": "resync", "args": {}}).status_code == 503
    assert next(iter(client.store.get("commands").values()))["reason"] == "publish_failed"
    client.pub.ok = True
    r = client.post("/api/config/republish", headers=ADMIN)
    assert r.json()["results"] == {"central-01": True}


def test_room_config(client):
    assert client.put("/api/config/paint-01", headers=ADMIN, json={"warn": 2000, "danger": 1500}).status_code == 400
    assert client.put("/api/config/paint-01", headers=ADMIN, json={"warn": 2000}).status_code == 400
    assert client.put("/api/config/mutfak", headers=ADMIN, json={}).status_code == 404
    assert client.put("/api/config/paint-01", headers=ADMIN, json={"warn": 1500, "danger": 2500}).status_code == 200
    topic, payload, _ = client.pub.published[-1]
    assert topic == "fab/v1/paint-01/config" and payload["thr"] == {"warn": 1500, "danger": 2500}
    client.put("/api/config/weld-01", headers=ADMIN, json={})       # boş eşik → firmware varsayılanı
    assert client.pub.published[-1][1]["thr"] == {"warn": 1500, "danger": 2500}
    assert client.pub.published[-1][1]["hum_warn"] == 60
    result = client.put("/api/config/weld-01", headers=ADMIN,
                        json={"hum_close": 48, "hum_warn": 65, "hum_danger": 85})
    assert result.status_code == 200
    assert client.pub.published[-1][1]["hum_danger"] == 85
    assert client.store.get("config/weld-01/hum_close") == 48
    assert client.put("/api/config/weld-01", headers=ADMIN,
                      json={"hum_close": 70, "hum_warn": 65, "hum_danger": 85}).status_code == 400


def test_commands(client):
    bad = [{"dev": "weld-01", "cmd": "set_fan", "args": {"on": True}},
           {"dev": "weld-01", "cmd": "set_window", "args": {"deg": 91}},
           {"dev": "paint-01", "cmd": "kapat", "args": {}}]
    for b in bad:
        assert client.post("/api/commands", headers=ADMIN, json=b).status_code == 400
    r = client.post("/api/commands", headers=ADMIN, json={"dev": "paint-01", "cmd": "set_fan", "args": {"on": True}})
    assert r.status_code == 200
    topic, payload, retain = client.pub.published[-1]
    assert topic == "fab/v1/paint-01/cmd" and not retain and payload["id"] == r.json()["id"]
    stored = client.store.get(f"commands/{payload['id']}")
    assert stored["status"] == "sent" and json.loads(stored["args"]) == {"on": True}


def test_ingest_endpoint(client):
    msg = {"v": 1, "dev": "weld-01", "via": "central-01", "boot": "b1", "seq": 1, "up_ms": 1,
           "ts": 1_763_712_000_000, "gas": {"raw": 500, "filt": 480.0}, "level": "normal"}
    body = {"topic": "fab/v1/weld-01/telemetry", "payload": json.dumps(msg), "publish_received_at": 1}
    assert client.post("/api/ingest", json=body).status_code == 401
    assert client.post("/api/ingest", json=body, headers={"X-Ingest-Secret": "yanlis"}).status_code == 401
    r = client.post("/api/ingest", json=body, headers={"X-Ingest-Secret": "ing-secret"})
    assert r.json() == {"results": ["ok"]}
    # payload nesne olarak ve dizi halinde de kabul edilir
    body2 = [dict(body, payload=dict(msg, seq=2)), {"topic": "x"}]
    assert client.post("/api/ingest", json=body2, headers={"X-Ingest-Secret": "ing-secret"}).json() == \
        {"results": ["ok", "ignored"]}


def test_ingest_records_rejected(client):
    """Tanınmayan cihaz adı reddedilir ve son örneği debug/rejected altında görülür."""
    body = {"topic": "$tenants/x/fab/v1/oda-3/telemetry", "payload": '{"room":"oda-3","gas":500}'}
    r = client.post("/api/ingest", json=body, headers={"X-Ingest-Secret": "ing-secret"})
    assert r.json() == {"results": ["ignored"]}
    rec = client.store.get("debug/rejected/$tenants_x_fab_v1_oda-3_telemetry".replace("$", "_"))
    assert rec["topic"] == body["topic"] and rec["payload"] == body["payload"] and rec["result"] == "ignored"


def test_cron(client):
    assert client.get("/api/cron/maintenance").status_code == 401
    assert client.get("/api/cron/maintenance", headers={"Authorization": "Bearer cron-secret"}).status_code == 200


def test_missing_settings():
    from app.config import Settings
    app = create_app(Settings())
    with TestClient(app) as c:
        assert c.get("/api/health").json()["firebase_configured"] is False
        r = c.get("/api/me", headers=ADMIN)
        assert r.status_code == 503 and "FIREBASE" in r.json()["detail"]
