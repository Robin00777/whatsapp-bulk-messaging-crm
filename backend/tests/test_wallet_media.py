import hashlib
import hmac
import json
import threading
import time

import pytest

from app.config import get_settings
from app.models import Contact, MediaFile, Message, MessageCharge, Template, Wallet
from app.services import razorpay, wallet
from app.services.accounts import daily_limit
from app.services.meta import MetaClient, MetaError
from app.services.sender import run_once
from tests.conftest import connect_whatsapp
from tests.test_auth_tenancy import tid
from tests.test_campaigns import MAPPING, setup
from tests.test_webhook_inbox import incoming, signed, wrap

PNG = b"\x89PNG\r\n\x1a\n" + b"x" * 50
PRICES = {"enabled": True, "marketing": 1.0, "utility": 0.2, "authentication": 0.2, "service": 0.1}


def prepaid(admin, t, amount):
    assert admin.put(f"/api/admin/tenants/{t}/wallet", json=PRICES).status_code == 200
    if amount:
        assert admin.post(f"/api/admin/tenants/{t}/wallet/adjust", json={"amount": amount, "note": "UPI"}).status_code == 200


def start(tenant, t, **kw):
    r = tenant.post("/api/campaigns", json={"name": "S", "template_id": t.id, "audience": {"mode": "all"},
                                            "variable_mapping": MAPPING, **kw})
    assert r.status_code == 201, r.text
    return r.json()


def balance(db, t):
    db.expire_all()
    return db.get(Wallet, t).balance_m


# ------------------------------------------------------------ wallet
def test_admin_sets_prices_and_balance(admin, tenant_a, tenant_b):
    a = tid(tenant_a)
    assert tenant_a.post(f"/api/admin/tenants/{a}/wallet/adjust", json={"amount": 500}).status_code == 403
    assert admin.put(f"/api/admin/tenants/{a}/wallet", json={**PRICES, "marketing": 0}).status_code == 422
    prepaid(admin, a, 500.5)
    b = tenant_a.get("/api/billing").json()
    assert b["mode"] == "wallet" and b["balance"] == 500.5 and b["rates"]["MARKETING"] == 1.0
    assert b["entries"][0]["amount"] == 500.5 and b["online_payment"] is False
    assert admin.post(f"/api/admin/tenants/{a}/wallet/adjust", json={"amount": -600}).status_code == 400
    assert admin.post(f"/api/admin/tenants/{a}/wallet/adjust", json={"amount": -100.5}).json()["balance"] == 400
    assert tenant_b.get("/api/billing").json()["mode"] == "meta"
    assert [t["balance"] for t in admin.get("/api/admin/tenants").json() if t["id"] == a] == [400]


def test_campaign_spends_waits_and_resumes_after_topup(admin, tenant_a, db, fake_meta):
    t_id, t = setup(tenant_a, db)  # 2 eligible contacts
    prepaid(admin, t_id, 1.5)
    start(tenant_a, t)
    cid = tenant_a.get("/api/campaigns").json()[0]["id"]
    assert tenant_a.get(f"/api/campaigns/{cid}").json()["waiting_for"] is None
    run_once(db)
    assert len(fake_meta.sent) == 1 and balance(db, t_id) == 500
    assert tenant_a.get(f"/api/campaigns/{cid}").json()["waiting_for"] == "balance"
    assert db.query(Message).filter_by(error_code="balance", status="queued").count() == 1
    assert run_once(db) == 0
    admin.post(f"/api/admin/tenants/{t_id}/wallet/adjust", json={"amount": 10})
    run_once(db)
    assert len(fake_meta.sent) == 2 and balance(db, t_id) == 9500
    b = tenant_a.get("/api/billing").json()
    assert b["spent_this_month"] == 2 and b["by_category"] == [{"category": "MARKETING", "volume": 2, "cost": 2.0}]


def test_failures_are_refunded_once(admin, tenant_a, db, fake_meta):
    t_id, t = setup(tenant_a, db)
    prepaid(admin, t_id, 10)
    fake_meta.fail_with = MetaError("bad number", code=131026, http_status=400)
    start(tenant_a, t)
    run_once(db)
    assert balance(db, t_id) == 10_000
    fake_meta.fail_with = None
    start(tenant_a, t)
    run_once(db)
    assert balance(db, t_id) == 8000
    wa = fake_meta_id(db)
    failed = wrap({"statuses": [{"id": wa, "status": "failed", "timestamp": "1764950000", "errors": [{"code": 1}]}]})
    signed(tenant_a, failed)
    signed(tenant_a, failed)
    assert balance(db, t_id) == 9000


def fake_meta_id(db):
    return db.query(Message).filter_by(status="sent").first().wa_message_id


def test_free_and_paid_replies(admin, tenant_a, db, fake_meta):
    a = tid(tenant_a)
    connect_whatsapp(db, a)
    prepaid(admin, a, 0)
    p = incoming("hi")
    p["entry"][0]["changes"][0]["value"]["messages"][0]["timestamp"] = str(int(time.time()))
    signed(tenant_a, p)
    c = db.query(Contact).one()

    def reply(billable):
        r = tenant_a.post(f"/api/inbox/{c.id}/reply", json={"text": "hello"})
        if r.status_code == 200:
            wa = db.query(Message).filter_by(id=r.json()["id"]).one().wa_message_id
            for s in ("sent", "delivered", "read"):
                signed(tenant_a, wrap({"statuses": [{"id": wa, "status": s, "timestamp": "1764950000", "pricing": {
                    "billable": billable, "category": "service", "type": "regular" if billable else "free_customer_service"}}]}))
        return r.status_code
    assert reply(False) == 200 and balance(db, a) == 0  # Meta's free monthly replies cost nothing
    assert reply(True) == 200 and balance(db, a) == -100  # charged once, not per status
    assert reply(True) == 402
    admin.post(f"/api/admin/tenants/{a}/wallet/adjust", json={"amount": 5})
    assert reply(True) == 200 and balance(db, a) == 4800


def test_inbox_template_needs_balance(admin, tenant_a, db, fake_meta):
    t_id, t = setup(tenant_a, db)
    prepaid(admin, t_id, 0)
    c = db.query(Contact).filter_by(name="Ravi").one()
    body = {"template_id": t.id, "variable_mapping": MAPPING}
    assert tenant_a.post(f"/api/inbox/{c.id}/template", json=body).status_code == 402
    assert db.query(Message).count() == 0
    admin.post(f"/api/admin/tenants/{t_id}/wallet/adjust", json={"amount": 5})
    assert tenant_a.post(f"/api/inbox/{c.id}/template", json=body).json()["status"] == "sent"
    assert balance(db, t_id) == 4000


@pytest.fixture
def rzp(monkeypatch):
    s = get_settings()
    for k, v in (("razorpay_key_id", "rzp_test"), ("razorpay_key_secret", "sec"), ("razorpay_webhook_secret", "hook")):
        monkeypatch.setattr(s, k, v)
    monkeypatch.setattr(razorpay, "create_order", lambda paise, receipt: "order_1")
    state = {"status": "captured", "order_id": "order_1", "amount": 50000}
    monkeypatch.setattr(razorpay, "get_payment", lambda pid: state)
    return state


def test_online_payment_credits_exactly_once(admin, tenant_a, tenant_b, db, rzp):
    a = tid(tenant_a)
    assert tenant_a.post("/api/billing/wallet/order", json={"amount": 500}).status_code == 400  # not prepaid
    prepaid(admin, a, 0)
    assert tenant_a.post("/api/billing/wallet/order", json={"amount": 500}).json()["amount_paise"] == 50000
    sig = hmac.new(b"sec", b"order_1|pay_1", hashlib.sha256).hexdigest()
    body = {"order_id": "order_1", "payment_id": "pay_1", "signature": sig}
    assert tenant_a.post("/api/billing/wallet/verify", json={**body, "signature": "0" * 64}).status_code == 400
    rzp["status"] = "authorized"
    assert tenant_a.post("/api/billing/wallet/verify", json=body).json() == {"credited": False}
    assert balance(db, a) == 0
    rzp["status"] = "captured"

    def hook(amount, secret=b"hook"):
        raw = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {
            "id": "pay_1", "order_id": "order_1", "amount": amount}}}}).encode()
        return tenant_a.post("/api/webhooks/razorpay", content=raw, headers={
            "x-razorpay-signature": hmac.new(secret, raw, hashlib.sha256).hexdigest()}).status_code
    assert hook(50000, b"wrong") == 403
    assert hook(100) == 200 and balance(db, a) == 0  # amount doesn't match the order
    assert hook(50000) == 200
    assert tenant_a.post("/api/billing/wallet/verify", json=body).json() == {"credited": True}
    assert hook(50000) == 200
    assert balance(db, a) == 500_000


def test_balance_never_overspent_by_parallel_workers(admin, tenant_a, db):
    from app.db import SessionLocal
    a = tid(tenant_a)
    prepaid(admin, a, 10)
    paid = []

    def work(n):
        with SessionLocal() as s:
            got = wallet.charge(s, wallet.active(s, a), [(n * 100 + i, "marketing") for i in range(6)])
            s.commit()
            paid.append(len(got))
    ts = [threading.Thread(target=work, args=(n,)) for n in range(1, 4)]
    [x.start() for x in ts]
    [x.join() for x in ts]
    assert sum(paid) <= 10 and balance(db, a) == 10_000 - 1000 * sum(paid)
    assert db.query(MessageCharge).count() == sum(paid)


# ------------------------------------------------------------ images
def upload(client, data=PNG):
    return client.post("/api/media", files={"file": ("a.png", data, "image/png")})


def test_image_upload_rules(tenant_a, tenant_b):
    m = upload(tenant_a).json()
    r = tenant_a.get(m["url"])
    assert r.content == PNG and r.headers["content-type"] == "image/png"
    assert tenant_b.get(m["url"]).status_code == 404
    assert upload(tenant_a, b"<svg onload=alert(1)>").status_code == 422
    assert upload(tenant_a, PNG + b"0" * (4 * 1024 * 1024)).status_code == 413


def test_image_template_created_and_sent(tenant_a, tenant_b, db, fake_meta, monkeypatch):
    t_id, _ = setup(tenant_a, db)
    seen = {}
    monkeypatch.setattr(MetaClient, "upload_header_example", lambda self, d, m, n: "HANDLE")
    monkeypatch.setattr(MetaClient, "create_template", lambda self, p: seen.update(p) or {"id": "9", "status": "PENDING"})
    ref = upload(tenant_a).json()["ref"]
    form = {"name": "pic", "category": "MARKETING", "body_text": "Sale!", "header_media": ref}
    assert tenant_a.post("/api/whatsapp/templates", json={**form, "header_text": "x"}).status_code == 422
    theirs = upload(tenant_b).json()["ref"]
    assert tenant_a.post("/api/whatsapp/templates", json={**form, "header_media": theirs}).status_code == 422
    r = tenant_a.post("/api/whatsapp/templates", json=form)
    assert r.status_code == 201, r.text
    assert seen["components"][0] == {"type": "HEADER", "format": "IMAGE", "example": {"header_handle": ["HANDLE"]}}
    assert r.json()["header_ref"] == ref and r.json()["header_media"] == "IMAGE"

    t = db.query(Template).filter_by(name="pic").one()
    t.status = "APPROVED"
    db.commit()
    start(tenant_a, t)  # no image given: uses the template's own
    run_once(db)
    heads = [s[3][0]["parameters"][0]["image"] for s in fake_meta.sent]
    assert heads == [{"id": "META1"}] * 2 and fake_meta.uploads == ["image/png"]  # uploaded once for everyone
    start(tenant_a, t, header_media_url="https://x.com/a.jpg")
    run_once(db)
    assert fake_meta.sent[-1][3][0]["parameters"][0]["image"] == {"link": "https://x.com/a.jpg"}
    r = tenant_a.post("/api/campaigns", json={"name": "S", "template_id": t.id, "audience": {"mode": "all"},
                                              "header_media_url": theirs})
    assert r.status_code == 422
    assert db.query(MediaFile).count() == 2


# ------------------------------------------------------------ sending to everyone
def test_select_everyone_and_parallel_send(tenant_a, db, fake_meta, monkeypatch):
    t_id, t = setup(tenant_a, db)
    acc = db.merge(__import__("app.models", fromlist=["x"]).WhatsAppAccount(id=1, messaging_limit_tier="TIER_100K"))
    db.add_all([Contact(tenant_id=t_id, name=f"c{i}", phone=f"91970000{i:04d}", opted_in=i % 2 == 0) for i in range(600)])
    db.commit()
    fast = MetaClient.send_template

    def slow(self, *a):
        time.sleep(0.2)
        return fast(self, *a)
    monkeypatch.setattr(MetaClient, "send_template", slow)
    ids = tenant_a.get("/api/contacts/ids").json()["ids"]
    r = tenant_a.post("/api/campaigns/audience", json={"audience": {"mode": "ids", "contact_ids": ids + list(range(10**6, 10**6 + 80_000))}})
    assert r.json()["selected"] == 604
    r = tenant_a.post("/api/campaigns/audience", json={"audience": {"mode": "filter", "status": "opted_in"}})
    assert r.json()["eligible"] == r.json()["selected"] == 302
    c = start(tenant_a, t)
    began = time.monotonic()
    while run_once(db):
        pass
    assert len(fake_meta.sent) == 302 == len({s[1] for s in fake_meta.sent})
    assert time.monotonic() - began < 20  # one at a time would take a minute
    assert tenant_a.get(f"/api/campaigns/{c['id']}").json()["status"] == "completed"


@pytest.mark.parametrize("tier,limit", [("TIER_250", 250), ("TIER_2K", 2000), ("TIER_100K", 100_000),
                                        ("TIER_UNLIMITED", None), ("", 250), ("???", 250)])
def test_daily_limit(tier, limit):
    from app.models import WhatsAppAccount
    assert daily_limit(WhatsAppAccount(messaging_limit_tier=tier)) == limit
