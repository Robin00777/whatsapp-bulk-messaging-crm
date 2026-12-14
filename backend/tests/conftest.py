import os
import tempfile

from cryptography.fernet import Fernet

_tmp = tempfile.mkdtemp()
os.environ.update({
    "DATABASE_URL": f"sqlite:///{_tmp}/test.db",
    "ENCRYPTION_KEY": Fernet.generate_key().decode(),
    "META_APP_SECRET": "test-secret",
    "META_VERIFY_TOKEN": "verify-me",
    "RUN_WORKER_IN_API": "false",
    "SUPERADMIN_EMAIL": "admin@platform.example.com",
    "SUPERADMIN_PASSWORD": "adminpass123",
})

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Template, WhatsAppAccount  # noqa: E402
from app.security import encrypt_secret  # noqa: E402
from app.services import meta  # noqa: E402


class FakeMeta:
    """Records calls instead of hitting graph.facebook.com."""

    def __init__(self):
        self.sent: list[tuple] = []
        self.fail_with: meta.MetaError | None = None
        self.counter = 0

    def install(self, monkeypatch):
        fake = self

        def send_template(self_, to, name, language, components):
            if fake.fail_with:
                raise fake.fail_with
            fake.counter += 1
            fake.sent.append(("template", to, name, components))
            return f"wamid.T{fake.counter}"

        def send_text(self_, to, text):
            if fake.fail_with:
                raise fake.fail_with
            fake.counter += 1
            fake.sent.append(("text", to, text))
            return f"wamid.X{fake.counter}"

        monkeypatch.setattr(meta.MetaClient, "send_template", send_template)
        monkeypatch.setattr(meta.MetaClient, "send_text", send_text)
        monkeypatch.setattr(meta.MetaClient, "phone_info", lambda self_: {
            "display_phone_number": "+91 99999 00000", "verified_name": "Test Biz",
            "quality_rating": "GREEN", "messaging_limit_tier": "TIER_1K"})
        self.uploads = []
        monkeypatch.setattr(meta.MetaClient, "upload_media",
                            lambda self_, data, mime, name: (fake.uploads.append(mime), f"META{len(fake.uploads)}")[1])
        monkeypatch.setattr(meta.MetaClient, "subscribe_app", lambda self_: None)


@pytest.fixture(autouse=True)
def fresh_db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield


@pytest.fixture
def fake_meta(monkeypatch):
    f = FakeMeta()
    f.install(monkeypatch)
    return f


@pytest.fixture
def db():
    s = SessionLocal()
    yield s
    s.close()


def login(client: TestClient, email: str, password: str) -> TestClient:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return client


@pytest.fixture
def admin():
    with TestClient(app) as c:  # runs lifespan -> creates super admin
        yield login(c, "admin@platform.example.com", "adminpass123")


def make_tenant(admin_client: TestClient, name: str, email: str) -> TestClient:
    r = admin_client.post("/api/admin/tenants", json={"business_name": name, "owner_email": email,
                                                      "owner_password": "ownerpass123"})
    assert r.status_code == 201, r.text
    c = TestClient(app)
    return login(c, email, "ownerpass123")


@pytest.fixture
def tenant_a(admin):
    return make_tenant(admin, "Alpha Shop", "a@alpha.example.com")


@pytest.fixture
def tenant_b(admin):
    return make_tenant(admin, "Beta Store", "b@beta.example.com")


def connect_whatsapp(db, tenant_id: int, pnid: str = "111111") -> WhatsAppAccount:
    acc = WhatsAppAccount(tenant_id=tenant_id, phone_number_id=pnid, waba_id="222222",
                          access_token_enc=encrypt_secret("EAAtoken"), messaging_limit_tier="TIER_1K",
                          rate_per_second=80)
    db.add(acc)
    db.commit()
    return acc


def add_template(db, tenant_id: int, category: str = "MARKETING", status: str = "APPROVED",
                 name: str = "offer") -> Template:
    t = Template(tenant_id=tenant_id, name=name, language="en", category=category, status=status,
                 components=[{"type": "BODY", "text": "Hi {{1}}, get {{2}} off!"}])
    db.add(t)
    db.commit()
    return t
