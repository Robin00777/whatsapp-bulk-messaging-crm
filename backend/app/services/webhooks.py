"""Process Meta WhatsApp webhook payloads (statuses + incoming messages)."""
import hashlib
import hmac
import logging
import time
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import AutoReply, Contact, Message, WhatsAppAccount, utcnow
from app.services import chatbot, wallet
from app.services.accounts import client_for
from app.services.features import tenant_features
from app.services.meta import MetaError

log = logging.getLogger("webhooks")

STATUS_RANK = {"queued": 0, "sending": 1, "sent": 2, "delivered": 3, "read": 4}
OPT_OUT_WORDS = {"stop", "unsubscribe", "stop all", "opt out", "optout", "cancel", "band karo"}
OPT_IN_WORDS = {"start", "subscribe", "unstop"}


def verify_signature(app_secret: str, body: bytes, header: str | None) -> bool:
    if not app_secret or not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header[7:])


def _ts(value) -> datetime:
    try:
        return datetime.fromtimestamp(int(value), tz=timezone.utc)
    except (TypeError, ValueError):
        return utcnow()


def _message_text(m: dict) -> tuple[str, str]:
    """Return (type, display text) for an incoming message."""
    t = m.get("type", "unknown")
    if t == "text":
        return t, m.get("text", {}).get("body", "")
    if t == "button":
        return t, m.get("button", {}).get("text", "")
    if t == "interactive":
        i = m.get("interactive", {})
        reply = i.get("button_reply") or i.get("list_reply") or {}
        return t, reply.get("title", "")
    if t in ("image", "video", "document", "audio", "sticker"):
        media = m.get(t, {})
        caption = media.get("caption") or media.get("filename") or ""
        return t, f"[{t}] {caption}".strip()
    if t == "location":
        loc = m.get("location", {})
        return t, f"[location] {loc.get('name', '')} {loc.get('latitude', '')},{loc.get('longitude', '')}".strip()
    if t == "reaction":
        return t, f"[reaction] {m.get('reaction', {}).get('emoji', '')}"
    if t == "contacts":
        return t, "[contact card]"
    return t, f"[{t}]"


def handle_status(db: Session, account: WhatsAppAccount, st: dict) -> None:
    find = select(Message).where(Message.wa_message_id == st.get("id"), Message.tenant_id == account.tenant_id)
    msg = db.scalar(find)
    if not msg and db.scalar(select(Message.id).where(Message.tenant_id == account.tenant_id,
                                                      Message.status == "sending").limit(1)):
        # a campaign is being sent right now: the sender may not have saved this id yet
        db.commit()
        time.sleep(1.5)
        msg = db.scalar(find)
    if not msg:
        return
    new, when = st.get("status", ""), _ts(st.get("timestamp"))
    wallet.apply_meta_pricing(db, msg, new, st.get("pricing"))
    if new == "failed":
        wallet.refund(db, msg.id)
        err = (st.get("errors") or [{}])[0]
        msg.status, msg.failed_at = "failed", when
        msg.error_code = str(err.get("code", ""))
        msg.error_message = (err.get("error_data", {}).get("details") or err.get("title") or err.get("message") or "")[:1000]
        return
    if new not in STATUS_RANK:
        return
    # never downgrade (webhooks can arrive out of order); timestamps are still filled
    if msg.status != "failed" and STATUS_RANK.get(msg.status, 0) < STATUS_RANK[new]:
        msg.status = new
    if new == "sent" and not msg.sent_at:
        msg.sent_at = when
    if new in ("delivered", "read") and not msg.delivered_at:
        msg.delivered_at = when
    if new == "read" and not msg.read_at:
        msg.read_at = when


def handle_incoming(db: Session, account: WhatsAppAccount, m: dict, profiles: dict[str, str]) -> Message | None:
    wa_id = m.get("id")
    if wa_id and db.scalar(select(Message.id).where(Message.wa_message_id == wa_id)):
        return None  # Meta retried a webhook we already stored
    phone = m.get("from", "")
    tenant_id = account.tenant_id
    contact = db.scalar(select(Contact).where(Contact.tenant_id == tenant_id, Contact.phone == phone))
    if not contact:
        contact = Contact(tenant_id=tenant_id, phone=phone, name=profiles.get(phone, ""), tags=",inbound,")
        db.add(contact)
        db.flush()
    elif not contact.name and profiles.get(phone):
        contact.name = profiles[phone]
    mtype, text = _message_text(m)
    when = _ts(m.get("timestamp"))
    msg = Message(tenant_id=tenant_id, contact_id=contact.id, direction="in", type=mtype, body=text,
                  payload=m, wa_message_id=wa_id, status="received", created_at=when)
    db.add(msg)
    contact.last_inbound_at = contact.last_message_at = when
    contact.unread_count = (contact.unread_count or 0) + 1

    word = text.strip().lower()
    if word in OPT_OUT_WORDS:
        contact.opted_out, contact.opted_in, contact.opted_out_at = True, False, when
    elif word in OPT_IN_WORDS and contact.opted_out:
        contact.opted_out, contact.opted_out_at = False, None
    return msg


def auto_reply(db: Session, account: WhatsAppAccount, msg: Message) -> None:
    if msg.type not in ("text", "button", "interactive"):
        return
    word = msg.body.strip().lower()
    contact = db.get(Contact, msg.contact_id)
    reply_text = None
    if word in OPT_OUT_WORDS:
        reply_text = "You have been unsubscribed and will not receive marketing messages. Reply START to subscribe again."
    elif tenant_features(db, account.tenant_id)["automation"]:
        rule = db.scalar(select(AutoReply).where(AutoReply.tenant_id == account.tenant_id, AutoReply.is_active.is_(True),
                                                 AutoReply.keyword == word))
        if rule:
            reply_text = rule.reply_text
    if word not in OPT_OUT_WORDS and not wallet.can_reply(db, account.tenant_id):
        return
    if not reply_text and word not in OPT_IN_WORDS:
        reply_text = chatbot.answer_for(db, account, msg)
    if not reply_text:
        return
    out = Message(tenant_id=account.tenant_id, contact_id=contact.id, direction="out", type="text",
                  body=reply_text, status="sending", next_attempt_at=utcnow())
    db.add(out)
    db.flush()
    try:
        out.wa_message_id = client_for(account).send_text(contact.phone, reply_text)
        out.status, out.sent_at = "sent", utcnow()
    except (MetaError, RuntimeError) as e:
        out.status, out.failed_at, out.error_message = "failed", utcnow(), str(e)[:1000]


def process_payload(db: Session, payload: dict, send_auto_replies: bool = True) -> None:
    if payload.get("object") != "whatsapp_business_account":
        return
    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {})
            pnid = value.get("metadata", {}).get("phone_number_id")
            account = db.scalar(select(WhatsAppAccount).where(WhatsAppAccount.phone_number_id == pnid)) if pnid else None
            if not account:
                log.warning("webhook for unknown phone_number_id %s", pnid)
                continue
            for st in value.get("statuses", []):
                handle_status(db, account, st)
            profiles = {c.get("wa_id", ""): c.get("profile", {}).get("name", "") for c in value.get("contacts", [])}
            for m in value.get("messages", []):
                try:
                    with db.begin_nested():
                        msg = handle_incoming(db, account, m, profiles)
                except IntegrityError:
                    continue
                # Save first: the AI reply can take seconds, and if Meta re-sends the webhook
                # meanwhile it must already find this message (no double replies).
                db.commit()
                if msg and send_auto_replies:
                    auto_reply(db, account, msg)
                    db.commit()
            db.commit()
