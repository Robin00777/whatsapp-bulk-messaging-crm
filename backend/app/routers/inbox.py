from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import TenantCtx, require_feature, tenant_ctx
from app.models import ChatbotConfig, Contact, Message, Template, utcnow
from app.services import chatbot, media, wallet
from app.services.accounts import get_account
from app.services.features import tenant_features
from app.services.sender import LowBalance, send_now
from app.services.templating import build_components

router = APIRouter(prefix="/api/inbox", tags=["inbox"], dependencies=[Depends(require_feature("inbox"))])


def message_out(m: Message) -> dict:
    return {"id": m.id, "direction": m.direction, "type": m.type, "body": m.body, "status": m.status,
            "error_message": m.error_message, "campaign_id": m.campaign_id, "created_at": m.created_at,
            "sent_at": m.sent_at, "delivered_at": m.delivered_at, "read_at": m.read_at}


def window_open(c: Contact) -> bool:
    return bool(c.last_inbound_at and utcnow() - c.last_inbound_at < timedelta(hours=24))


@router.get("/conversations")
def conversations(search: str = "", filter: str = Query("all", pattern="^(all|unread|replied)$"),
                  limit: int = Query(50, ge=1, le=200), before_id: int | None = None,
                  ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    q = select(Contact).where(Contact.tenant_id == ctx.id, Contact.last_message_at.is_not(None))
    if filter == "unread":
        q = q.where(Contact.unread_count > 0)
    elif filter == "replied":
        q = q.where(Contact.last_inbound_at.is_not(None))
    if search:
        like = f"%{search.strip().lower()}%"
        q = q.where(or_(func.lower(Contact.name).like(like), Contact.phone.like(f"%{search.strip().lstrip('+')}%")))
    contacts = db.scalars(q.order_by(Contact.last_message_at.desc(), Contact.id.desc()).limit(limit)).all()
    last: dict[int, Message] = {}
    if contacts:
        ids = [c.id for c in contacts]
        latest = (select(Message.contact_id, func.max(Message.id).label("mid"))
                  .where(Message.tenant_id == ctx.id, Message.contact_id.in_(ids)).group_by(Message.contact_id).subquery())
        for m in db.scalars(select(Message).join(latest, Message.id == latest.c.mid)):
            last[m.contact_id] = m
    return [{"contact": {"id": c.id, "name": c.name, "phone": c.phone, "opted_out": c.opted_out},
             "unread": c.unread_count, "last_message_at": c.last_message_at, "window_open": window_open(c),
             "last_message": message_out(last[c.id]) if c.id in last else None} for c in contacts]


@router.get("/unread-count")
def unread_count(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    return {"unread": db.scalar(select(func.count()).where(Contact.tenant_id == ctx.id, Contact.unread_count > 0)) or 0}


def _contact(db: Session, ctx: TenantCtx, contact_id: int) -> Contact:
    c = db.scalar(select(Contact).where(Contact.id == contact_id, Contact.tenant_id == ctx.id))
    if not c:
        raise HTTPException(404, "Conversation not found")
    return c


@router.get("/{contact_id}/messages")
def thread(contact_id: int, before_id: int | None = None, limit: int = Query(100, ge=1, le=500),
           ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _contact(db, ctx, contact_id)
    q = select(Message).where(Message.tenant_id == ctx.id, Message.contact_id == c.id)
    if before_id:
        q = q.where(Message.id < before_id)
    msgs = list(reversed(db.scalars(q.order_by(Message.id.desc()).limit(limit)).all()))
    return {"contact": {"id": c.id, "name": c.name, "phone": c.phone, "opted_in": c.opted_in,
                        "opted_out": c.opted_out, "last_inbound_at": c.last_inbound_at},
            "window_open": window_open(c), "bot": bot_state(db, ctx.id, c.id),
            "messages": [message_out(m) for m in msgs]}


def bot_state(db: Session, tenant_id: int, contact_id: int) -> str:
    """off = not used by this business, on = answers this chat, paused = a person is handling it."""
    cfg = db.get(ChatbotConfig, tenant_id)
    if not cfg or not cfg.enabled or not tenant_features(db, tenant_id)["chatbot"]:
        return "off"
    return "paused" if chatbot.is_paused(db, contact_id, utcnow()) else "on"


class BotIn(BaseModel):
    paused: bool


@router.post("/{contact_id}/bot")
def set_bot(contact_id: int, data: BotIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _contact(db, ctx, contact_id)
    chatbot.pause(db, ctx.id, c.id, 24 * 365 if data.paused else 0)
    db.commit()
    return {"bot": bot_state(db, ctx.id, c.id)}


@router.post("/{contact_id}/read")
def mark_read(contact_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _contact(db, ctx, contact_id)
    c.unread_count = 0
    db.commit()
    return {"ok": True}


class ReplyIn(BaseModel):
    text: str = Field(min_length=1, max_length=4096)


class TemplateReplyIn(BaseModel):
    template_id: int
    variable_mapping: dict = {}
    header_media_url: str = ""


@router.post("/{contact_id}/reply")
def reply(contact_id: int, data: ReplyIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _contact(db, ctx, contact_id)
    acc = get_account(db, ctx.id)
    if not acc:
        raise HTTPException(400, "Connect WhatsApp first")
    if not window_open(c):
        raise HTTPException(400, "24-hour window is closed. The customer must message first, or send a template.")
    if not wallet.can_reply(db, ctx.id):
        raise HTTPException(402, "Your balance is used up. Add balance on the Billing page to keep replying.")
    m = Message(tenant_id=ctx.id, contact_id=c.id, user_id=ctx.user.id, direction="out", type="text",
                body=data.text, status="sending")
    c.unread_count = 0
    chatbot.pause_for_human(db, ctx.id, c.id)
    m = send_now(db, m, acc)
    return message_out(m)


@router.post("/{contact_id}/template")
def send_template(contact_id: int, data: TemplateReplyIn, ctx: TenantCtx = Depends(tenant_ctx),
                  db: Session = Depends(get_db)):
    c = _contact(db, ctx, contact_id)
    acc = get_account(db, ctx.id)
    if not acc:
        raise HTTPException(400, "Connect WhatsApp first")
    t = db.scalar(select(Template).where(Template.id == data.template_id, Template.tenant_id == ctx.id))
    if not t or t.status != "APPROVED":
        raise HTTPException(400, "Choose an approved template")
    if c.opted_out:
        raise HTTPException(400, "This contact has opted out")
    if (t.category or "").upper() == "MARKETING" and not c.opted_in:
        raise HTTPException(400, "This contact has not opted in to marketing messages")
    try:
        comps, text = build_components(t, data.variable_mapping, c, media.header_for(db, t, data.header_media_url))
    except ValueError as e:
        raise HTTPException(422, str(e))
    m = Message(tenant_id=ctx.id, contact_id=c.id, user_id=ctx.user.id, direction="out", type="template",
                body=text, status="sending",
                payload={"name": t.name, "language": t.language, "components": comps, "category": t.category})
    try:
        m = send_now(db, m, acc)
    except LowBalance:
        raise HTTPException(402, "Not enough balance. Add balance on the Billing page.")
    return message_out(m)
