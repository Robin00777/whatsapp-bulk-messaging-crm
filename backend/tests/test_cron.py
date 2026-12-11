from app.config import get_settings
from app.models import Contact
from tests.conftest import add_template, connect_whatsapp

MAPPING = {"body.1": {"type": "text", "value": "A"}, "body.2": {"type": "text", "value": "B"}}


def test_cron_requires_secret(tenant_a, monkeypatch):
    monkeypatch.setattr(get_settings(), "cron_secret", "")
    assert tenant_a.get("/api/cron/send").status_code == 403  # no secret configured -> always closed
    monkeypatch.setattr(get_settings(), "cron_secret", "s3cret")
    assert tenant_a.get("/api/cron/send", headers={"authorization": "Bearer wrong"}).status_code == 403


def test_cron_sends_queued_campaign(tenant_a, db, fake_meta, monkeypatch):
    monkeypatch.setattr(get_settings(), "cron_secret", "s3cret")
    monkeypatch.setattr(get_settings(), "cron_run_seconds", 10)
    tid = tenant_a.get("/api/auth/me").json()["tenant"]["id"]
    connect_whatsapp(db, tid)
    t = add_template(db, tid)
    db.add_all([Contact(tenant_id=tid, phone=f"91987654321{i}", opted_in=True) for i in range(3)])
    db.commit()
    tenant_a.post("/api/campaigns", json={"name": "C", "template_id": t.id, "audience": {"mode": "all"},
                                          "variable_mapping": MAPPING})
    r = tenant_a.get("/api/cron/send", headers={"authorization": "Bearer s3cret"})
    assert r.status_code == 200 and r.json()["attempted"] == 3
    assert len(fake_meta.sent) == 3
