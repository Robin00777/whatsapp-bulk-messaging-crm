from datetime import timedelta

from app.models import BillingSettings, Message, utcnow
from app.services.meta import MetaClient
from app.services.sender import run_once
from tests.conftest import connect_whatsapp
from tests.test_auth_tenancy import tid
from tests.test_campaigns import MAPPING, setup


def fake_billing(monkeypatch, cost=12.5):
    today = int(utcnow().replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
    monkeypatch.setattr(MetaClient, "pricing_analytics", lambda self, s, e: [
        {"start": today, "pricing_category": "MARKETING", "pricing_type": "REGULAR", "volume": 10, "cost": cost},
        {"start": today, "pricing_category": "SERVICE", "pricing_type": "FREE_CUSTOMER_SERVICE", "volume": 5, "cost": 0}])
    monkeypatch.setattr(MetaClient, "waba_status", lambda self: {"currency": "INR", "health_status": {
        "can_send_message": "BLOCKED", "entities": [{"errors": [
            {"error_description": "No payment method.", "possible_solution": "Add a card."}]}]}})


def test_super_admin_controls_features(admin, tenant_a, tenant_b):
    a = tid(tenant_a)
    assert tenant_a.get("/api/auth/me").json()["features"]["campaigns"] is True
    assert tenant_a.get("/api/auth/me").json()["features"]["chatbot"] is False
    assert tenant_a.get("/api/chatbot").status_code == 403
    r = admin.put(f"/api/admin/tenants/{a}/features", json={"campaigns": False, "inbox": False, "chatbot": True})
    assert r.status_code == 200, r.text
    assert tenant_a.get("/api/campaigns").status_code == 403
    assert tenant_a.get("/api/inbox/conversations").status_code == 403
    assert tenant_a.get("/api/chatbot").status_code == 200
    # the other business is unaffected
    assert tenant_b.get("/api/campaigns").status_code == 200
    assert tenant_b.get("/api/chatbot").status_code == 403
    assert admin.put(f"/api/admin/tenants/{a}/features", json={"nope": True}).status_code == 422


def test_tenant_cannot_change_own_features(tenant_a):
    assert tenant_a.put(f"/api/admin/tenants/{tid(tenant_a)}/features", json={"chatbot": True}).status_code == 403


def test_billing_summary_and_budget(tenant_a, tenant_b, db, monkeypatch):
    assert tenant_a.get("/api/billing").json()["connected"] is False
    connect_whatsapp(db, tid(tenant_a))
    fake_billing(monkeypatch)
    assert tenant_a.put("/api/billing/budget", json={"monthly_budget": 20, "stop_at_budget": True}).status_code == 200
    b = tenant_a.get("/api/billing").json()
    assert b["spent_this_month"] == 12.5 and b["messages_this_month"] == 15
    assert b["rates"] == {"MARKETING": 1.25}
    assert b["budget"]["remaining"] == 7.5
    assert b["can_send"] == "BLOCKED" and b["issues"] == ["No payment method. Add a card."]
    assert len(b["series"]) >= 30
    assert tenant_b.get("/api/billing").json()["budget"]["monthly_budget"] is None
    assert tenant_a.put("/api/billing/budget", json={"monthly_budget": -1}).status_code == 422


def _start(tenant, template):
    r = tenant.post("/api/campaigns", json={"name": "Sale", "template_id": template.id,
                                            "audience": {"mode": "all"}, "variable_mapping": MAPPING})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_campaign_waits_at_budget_and_resumes(tenant_a, db, fake_meta, monkeypatch):
    fake_billing(monkeypatch, cost=50)
    _, t = setup(tenant_a, db)
    tenant_a.put("/api/billing/budget", json={"monthly_budget": 20, "stop_at_budget": True})
    _start(tenant_a, t)
    run_once(db)
    assert fake_meta.sent == []
    db.expire_all()
    waiting = db.query(Message).filter_by(error_code="budget").all()
    assert waiting and all(m.status == "queued" for m in waiting)
    # raising the budget lets them go at once
    tenant_a.put("/api/billing/budget", json={"monthly_budget": 100, "stop_at_budget": True})
    run_once(db)
    assert len(fake_meta.sent) == len(waiting)


def test_last_month_spend_does_not_block(tenant_a, db, fake_meta, monkeypatch):
    fake_billing(monkeypatch, cost=0)
    _, t = setup(tenant_a, db)
    db.add(BillingSettings(tenant_id=tid(tenant_a), monthly_budget=20, stop_at_budget=True, spend_month="2020-01",
                           spend_amount=999, spend_checked_at=utcnow() - timedelta(minutes=1)))
    db.commit()
    _start(tenant_a, t)
    run_once(db)
    assert fake_meta.sent
