import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.config import Settings  # noqa: E402
from app.identity import FakeIdentity  # noqa: E402
from app.ingest import Ingest  # noqa: E402
from app.publisher import FakePublisher  # noqa: E402
from app.store import MemoryStore  # noqa: E402


@pytest.fixture
def store():
    return MemoryStore()


@pytest.fixture
def ingest(store):
    return Ingest(store)


@pytest.fixture
def settings():
    return Settings(admin_emails=["admin@test.com"], ingest_secret="ing-secret", cron_secret="cron-secret")


@pytest.fixture
def identity():
    i = FakeIdentity()
    i.add("admin1", "admin@test.com")
    return i


@pytest.fixture
def publisher():
    return FakePublisher()
