import hashlib
import hmac
import json

from app.models import Contact, Message
from tests.conftest import connect_whatsapp


def signed(client, payload: dict, secret: str = "test-secret"):
    body = json.dumps(payload).encode()
    sig = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return client.post("/api/webhooks/whatsapp", content=body,
                       headers={"x-hub-signature-256": sig, "content-type": "application/json"})


def wrap(value: dict, pnid="111111") -> dict:
    return {"object": "whatsapp_business_account", "entry": [{"id": "waba", "changes": [
        {"field": "messages", "value": {"messaging_product": "whatsapp",
                                        "metadata": {"phone_number_id": pnid}, **value}}]}]}


def incoming(text: str, wamid="wamid.IN1", phone="919876543210") -> dict:
    return wrap({"contacts": [{"wa_id": phone, "profile": {"name": "Ravi"}}],
                 "messages": [{"from": phone, "id": wamid, "timestamp": "1764950000", "type": "text",
                               "text": {"body": text}}]})


def test_verify_handshake(tenant_a):
    ok = tenant_a.get("/api/webhooks/whatsapp", params={"hub.mode": "subscribe", "hub.verify_token": "verify-me",
                                                        "hub.challenge": "42"})
    assert ok.status_code == 200 and ok.text == "42"
    bad = tenant_a.get("/api/webhooks/whatsapp", params={"hub.mode": "subscribe", "hub.verify_token": "x",
                                                         "hub.challenge": "42"})
    assert bad.status_code == 403


def test_bad_signature_rejected(tenant_a, db):
    connect_whatsapp(db, tenant_a.get("/api/auth/me").json()["tenant"]["id"])
    r = signed(tenant_a, incoming("hi"), secret="wrong")
    assert r.status_code == 403
    assert db.query(Message).count() == 0


def test_incoming_creates_conversation_and_reply(tenant_a, tenant_b, db, fake_meta):
    connect_whatsapp(db, tenant_a.get("/api/auth/me").json()["tenant"]["id"])
    assert signed(tenant_a, incoming("Hello, price?")).status_code == 200
    assert signed(tenant_a, incoming("Hello, price?")).status_code == 200  # Meta retry: deduped
    convs = tenant_a.get("/api/inbox/conversations").json()
    assert len(convs) == 1 and convs[0]["unread"] == 1 and convs[0]["contact"]["name"] == "Ravi"
    assert tenant_b.get("/api/inbox/conversations").json() == []
    cid = convs[0]["contact"]["id"]
    thread = tenant_a.get(f"/api/inbox/{cid}/messages").json()
    assert [m["body"] for m in thread["messages"]] == ["Hello, price?"]
    # force the 24h window open and reply
    c = db.get(Contact, cid)
    from app.models import utcnow
    c.last_inbound_at = utcnow()
    db.commit()
    r = tenant_a.post(f"/api/inbox/{cid}/reply", json={"text": "It's 499"})
    assert r.status_code == 200 and r.json()["status"] == "sent"
    assert fake_meta.sent[-1] == ("text", "919876543210", "It's 499")


def test_reply_blocked_when_window_closed(tenant_a, db, fake_meta):
    tenant_id = tenant_a.get("/api/auth/me").json()["tenant"]["id"]
    connect_whatsapp(db, tenant_id)
    c = Contact(tenant_id=tenant_id, phone="919876543210")
    db.add(c)
    db.commit()
    assert tenant_a.post(f"/api/inbox/{c.id}/reply", json={"text": "hi"}).status_code == 400


def test_status_updates_never_downgrade(tenant_a, db):
    tenant_id = tenant_a.get("/api/auth/me").json()["tenant"]["id"]
    connect_whatsapp(db, tenant_id)
    c = Contact(tenant_id=tenant_id, phone="919876543210")
    db.add(c)
    db.flush()
    m = Message(tenant_id=tenant_id, contact_id=c.id, direction="out", type="template", status="sent",
                wa_message_id="wamid.OUT1")
    db.add(m)
    db.commit()

    def st(s):
        return wrap({"statuses": [{"id": "wamid.OUT1", "status": s, "timestamp": "1764950100",
                                   "recipient_id": "919876543210"}]})
    signed(tenant_a, st("read"))
    signed(tenant_a, st("delivered"))  # arrives late
    db.expire_all()
    m = db.get(Message, m.id)
    assert m.status == "read" and m.read_at and m.delivered_at


def test_stop_opts_out(tenant_a, db, fake_meta):
    tenant_id = tenant_a.get("/api/auth/me").json()["tenant"]["id"]
    connect_whatsapp(db, tenant_id)
    db.add(Contact(tenant_id=tenant_id, phone="919876543210", opted_in=True))
    db.commit()
    signed(tenant_a, incoming("STOP"))
    db.expire_all()
    c = db.query(Contact).one()
    assert c.opted_out and not c.opted_in
    assert fake_meta.sent and "unsubscribed" in fake_meta.sent[-1][2]


def test_webhook_for_other_tenant_number_goes_to_that_tenant(tenant_a, tenant_b, db, fake_meta):
    connect_whatsapp(db, tenant_a.get("/api/auth/me").json()["tenant"]["id"], pnid="111111")
    connect_whatsapp(db, tenant_b.get("/api/auth/me").json()["tenant"]["id"], pnid="333333")
    signed(tenant_a, wrap({"messages": [{"from": "919000000001", "id": "w1", "timestamp": "1764950000",
                                         "type": "text", "text": {"body": "for B"}}]}, pnid="333333"))
    assert tenant_a.get("/api/inbox/conversations").json() == []
    assert len(tenant_b.get("/api/inbox/conversations").json()) == 1
