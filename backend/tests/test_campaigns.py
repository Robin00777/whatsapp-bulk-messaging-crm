from app.models import Contact, Message
from app.services import sender
from app.services.meta import MetaError
from tests.conftest import add_template, connect_whatsapp

MAPPING = {"body.1": {"type": "field", "value": "name", "fallback": "Customer"},
           "body.2": {"type": "text", "value": "20%"}}


def setup(tenant, db, category="MARKETING"):
    tenant_id = tenant.get("/api/auth/me").json()["tenant"]["id"]
    connect_whatsapp(db, tenant_id)
    t = add_template(db, tenant_id, category=category)
    db.add_all([
        Contact(tenant_id=tenant_id, name="Ravi", phone="919876543210", opted_in=True),
        Contact(tenant_id=tenant_id, name="", phone="919876543211", opted_in=True),
        Contact(tenant_id=tenant_id, name="NoConsent", phone="919876543212", opted_in=False),
        Contact(tenant_id=tenant_id, name="Gone", phone="919876543213", opted_in=True, opted_out=True),
    ])
    db.commit()
    return tenant_id, t


def test_audience_stats_and_eligibility(tenant_a, db):
    _, t = setup(tenant_a, db)
    s = tenant_a.post("/api/campaigns/audience", json={"audience": {"mode": "all"}, "template_id": t.id}).json()
    assert (s["selected"], s["suppressed_opted_out"], s["no_consent_excluded"], s["eligible"]) == (4, 1, 1, 2)
    # utility templates don't need marketing opt-in, but still respect opt-out
    t2 = add_template(db, t.tenant_id, category="UTILITY", name="receipt")
    s2 = tenant_a.post("/api/campaigns/audience", json={"audience": {"mode": "all"}, "template_id": t2.id}).json()
    assert s2["eligible"] == 3


def test_campaign_sends_one_per_contact_and_is_idempotent(tenant_a, db, fake_meta):
    _, t = setup(tenant_a, db)
    r = tenant_a.post("/api/campaigns", json={"name": "Diwali", "template_id": t.id, "audience": {"mode": "all"},
                                              "variable_mapping": MAPPING})
    assert r.status_code == 201, r.text
    assert r.json()["stats"]["total"] == 2
    assert sender.run_once(db) == 2
    assert sender.run_once(db) == 0  # nothing re-sent
    assert len(fake_meta.sent) == 2
    bodies = sorted(c[3][0]["parameters"][0]["text"] for c in fake_meta.sent)
    assert bodies == ["Customer", "Ravi"]  # fallback used for empty name
    camp = tenant_a.get(f"/api/campaigns/{r.json()['id']}").json()
    assert camp["status"] == "completed" and camp["stats"]["sent"] == 2


def test_unapproved_template_rejected(tenant_a, db):
    tenant_id, _ = setup(tenant_a, db)
    t = add_template(db, tenant_id, status="PENDING", name="pending_one")
    r = tenant_a.post("/api/campaigns", json={"name": "x", "template_id": t.id, "audience": {"mode": "all"},
                                              "variable_mapping": MAPPING})
    assert r.status_code == 400


def test_pause_resume(tenant_a, db, fake_meta):
    _, t = setup(tenant_a, db)
    cid = tenant_a.post("/api/campaigns", json={"name": "P", "template_id": t.id, "audience": {"mode": "all"},
                                                "variable_mapping": MAPPING}).json()["id"]
    assert tenant_a.post(f"/api/campaigns/{cid}/pause").json()["status"] == "paused"
    assert sender.run_once(db) == 0
    tenant_a.post(f"/api/campaigns/{cid}/resume")
    assert sender.run_once(db) == 2


def test_cancel_marks_queued_cancelled(tenant_a, db, fake_meta):
    _, t = setup(tenant_a, db)
    cid = tenant_a.post("/api/campaigns", json={"name": "C", "template_id": t.id, "audience": {"mode": "all"},
                                                "variable_mapping": MAPPING}).json()["id"]
    tenant_a.post(f"/api/campaigns/{cid}/cancel")
    assert sender.run_once(db) == 0
    assert db.query(Message).filter_by(status="cancelled").count() == 2


def test_retryable_error_backs_off_permanent_fails(tenant_a, db, fake_meta):
    _, t = setup(tenant_a, db)
    tenant_a.post("/api/campaigns", json={"name": "R", "template_id": t.id, "audience": {"mode": "all"},
                                          "variable_mapping": MAPPING})
    fake_meta.fail_with = MetaError("Too many", code=130429, http_status=429)
    sender.run_once(db)
    msgs = db.query(Message).all()
    assert all(m.status == "queued" and m.attempts == 1 and m.next_attempt_at is not None for m in msgs)
    assert sender.run_once(db) == 0  # backoff: not due yet

    fake_meta.fail_with = MetaError("Recipient not on WhatsApp", code=131026, http_status=400)
    for m in msgs:
        m.next_attempt_at = None
    db.commit()
    sender.run_once(db)
    db.expire_all()
    assert all(m.status == "failed" and m.error_code == "131026" for m in db.query(Message).all())


def test_tier_limit_defers(tenant_a, db, fake_meta):
    _, t = setup(tenant_a, db)
    from app.models import WhatsAppAccount
    db.query(WhatsAppAccount).one().messaging_limit_tier = "TIER_50"
    db.commit()
    for i in range(60):
        db.add(Contact(tenant_id=t.tenant_id, name=f"c{i}", phone=f"9198000000{i:02d}", opted_in=True))
    db.commit()
    tenant_a.post("/api/campaigns", json={"name": "Big", "template_id": t.id, "audience": {"mode": "all"},
                                          "variable_mapping": MAPPING})
    for _ in range(3):
        sender.run_once(db)
    assert len(fake_meta.sent) == 50
    assert db.query(Message).filter_by(error_code="tier_limit", status="queued").count() == 12


def test_other_tenant_cannot_touch_campaign(tenant_a, tenant_b, db):
    _, t = setup(tenant_a, db)
    cid = tenant_a.post("/api/campaigns", json={"name": "Mine", "template_id": t.id, "audience": {"mode": "all"},
                                                "variable_mapping": MAPPING}).json()["id"]
    assert tenant_b.get(f"/api/campaigns/{cid}").status_code == 404
    assert tenant_b.post(f"/api/campaigns/{cid}/cancel").status_code == 404
    # and can't use tenant A's template id
    r = tenant_b.post("/api/campaigns", json={"name": "Steal", "template_id": t.id, "audience": {"mode": "all"},
                                              "variable_mapping": MAPPING})
    assert r.status_code == 404
