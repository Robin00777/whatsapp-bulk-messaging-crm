from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import connect_whatsapp


def tid(client) -> int:
    return client.get("/api/auth/me").json()["tenant"]["id"]


def test_login_wrong_password():
    with TestClient(app) as c:
        r = c.post("/api/auth/login", json={"email": "admin@platform.example.com", "password": "nope-nope"})
        assert r.status_code == 401


def test_unauthenticated_blocked():
    with TestClient(app) as c:
        assert c.get("/api/contacts").status_code == 401


def test_super_admin_creates_tenant_and_owner_logs_in(admin, tenant_a):
    me = tenant_a.get("/api/auth/me").json()
    assert me["role"] == "owner" and me["tenant"]["name"] == "Alpha Shop"
    assert len(admin.get("/api/admin/tenants").json()) == 1


def test_tenant_cannot_see_other_tenants_contacts(tenant_a, tenant_b):
    r = tenant_a.post("/api/contacts", json={"name": "Ravi", "phone": "9876543210"})
    assert r.status_code == 201
    cid = r.json()["id"]
    assert tenant_b.get(f"/api/contacts/{cid}").status_code == 404
    assert tenant_b.patch(f"/api/contacts/{cid}", json={"name": "x"}).status_code == 404
    assert tenant_b.delete(f"/api/contacts/{cid}").status_code == 404
    assert tenant_b.get("/api/contacts").json()["total"] == 0
    assert tenant_b.get(f"/api/inbox/{cid}/messages").status_code == 404
    # same phone can exist in both tenants independently
    assert tenant_b.post("/api/contacts", json={"name": "Ravi B", "phone": "9876543210"}).status_code == 201


def test_tenant_cannot_use_admin_routes(tenant_a):
    assert tenant_a.get("/api/admin/tenants").status_code == 403


def test_token_never_returned(tenant_a, db):
    connect_whatsapp(db, tid(tenant_a))
    body = tenant_a.get("/api/whatsapp/account").text
    assert "EAAtoken" not in body and "access_token" not in body
    assert tenant_a.get("/api/whatsapp/account").json()["has_token"] is True


def test_connect_via_api_encrypts(tenant_a, fake_meta, db):
    r = tenant_a.put("/api/whatsapp/account", json={"phone_number_id": "1234567", "waba_id": "7654321",
                                                    "access_token": "EAA" + "x" * 40})
    assert r.status_code == 200, r.text
    assert r.json()["verified_name"] == "Test Biz"
    from app.models import WhatsAppAccount
    acc = db.query(WhatsAppAccount).one()
    assert "EAAx" not in acc.access_token_enc


def test_suspended_tenant_blocked(admin, tenant_a):
    t = tid(tenant_a)
    assert admin.patch(f"/api/admin/tenants/{t}", json={"status": "suspended"}).status_code == 200
    assert tenant_a.get("/api/contacts").status_code == 403


def test_contact_email_can_be_cleared(tenant_a):
    cid = tenant_a.post("/api/contacts", json={"phone": "9876543210", "email": "r@example.com"}).json()["id"]
    r = tenant_a.patch(f"/api/contacts/{cid}", json={"email": ""})
    assert r.status_code == 200 and r.json()["email"] == ""
