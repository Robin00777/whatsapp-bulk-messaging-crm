"""WhatsApp connection settings + template management for the logged-in business."""
import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import TenantCtx, audit, owner_ctx, tenant_ctx
from app.models import Campaign, Template, TemplateMedia, WhatsAppAccount, utcnow
from app.security import encrypt_secret
from app.services import media
from app.services.accounts import apply_phone_info, client_for, daily_limit, get_account
from app.services.meta import MetaClient, MetaError
from app.services.templating import template_slots

router = APIRouter(prefix="/api/whatsapp", tags=["whatsapp"])


class ConnectIn(BaseModel):
    phone_number_id: str = Field(pattern=r"^\d{5,30}$")
    waba_id: str = Field(pattern=r"^\d{5,30}$")
    access_token: str = Field(min_length=20)
    rate_per_second: int = Field(default=20, ge=1, le=80)


class RateIn(BaseModel):
    rate_per_second: int = Field(ge=1, le=80)


def account_out(a: WhatsAppAccount | None) -> dict:
    if not a:
        return {"connected": False}
    return {
        "connected": True, "status": a.status, "phone_number_id": a.phone_number_id, "waba_id": a.waba_id,
        "display_phone_number": a.display_phone_number, "verified_name": a.verified_name,
        "quality_rating": a.quality_rating, "messaging_limit_tier": a.messaging_limit_tier,
        "daily_limit": daily_limit(a), "rate_per_second": a.rate_per_second, "has_token": bool(a.access_token_enc),
        "connected_at": a.connected_at, "last_checked_at": a.last_checked_at,
    }


@router.get("/account")
def get_whatsapp(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    return account_out(get_account(db, ctx.id))


@router.put("/account")
def connect(data: ConnectIn, ctx: TenantCtx = Depends(owner_ctx), db: Session = Depends(get_db)):
    other = db.scalar(select(WhatsAppAccount).where(WhatsAppAccount.phone_number_id == data.phone_number_id,
                                                    WhatsAppAccount.tenant_id != ctx.id))
    if other:
        raise HTTPException(409, "This phone number is already connected to another business")
    client = MetaClient(access_token=data.access_token.strip(), phone_number_id=data.phone_number_id,
                        waba_id=data.waba_id)
    try:
        info = client.phone_info()
    except MetaError as e:
        raise HTTPException(400, f"Meta rejected these details: {e.message}")
    warning = ""
    try:
        client.subscribe_app()
    except MetaError as e:
        warning = f"Connected, but webhook subscription failed ({e.message}). Replies/status may not arrive."
    a = get_account(db, ctx.id) or WhatsAppAccount(tenant_id=ctx.id)
    a.phone_number_id, a.waba_id = data.phone_number_id, data.waba_id
    a.access_token_enc = encrypt_secret(data.access_token.strip())
    a.rate_per_second, a.status, a.connected_at = data.rate_per_second, "connected", utcnow()
    apply_phone_info(a, info)
    db.add(a)
    audit(db, "whatsapp.connect", ctx.user, ctx.id, phone_number_id=a.phone_number_id, waba_id=a.waba_id)
    db.commit()
    return {**account_out(a), "warning": warning}


@router.post("/account/refresh")
def refresh(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    a = get_account(db, ctx.id)
    if not a:
        raise HTTPException(404, "WhatsApp is not connected")
    try:
        apply_phone_info(a, client_for(a).phone_info())
        a.status = "connected"
    except MetaError as e:
        a.status = "error"
        db.commit()
        raise HTTPException(400, f"Meta error: {e.message}")
    db.commit()
    return account_out(a)


@router.patch("/account/rate")
def set_rate(data: RateIn, ctx: TenantCtx = Depends(owner_ctx), db: Session = Depends(get_db)):
    a = get_account(db, ctx.id)
    if not a:
        raise HTTPException(404, "WhatsApp is not connected")
    a.rate_per_second = data.rate_per_second
    db.commit()
    return account_out(a)


@router.delete("/account")
def disconnect(ctx: TenantCtx = Depends(owner_ctx), db: Session = Depends(get_db)):
    a = get_account(db, ctx.id)
    if a:
        for c in db.scalars(select(Campaign).where(Campaign.tenant_id == ctx.id,
                                                   Campaign.status.in_(("running", "scheduled")))):
            c.status = "paused"
        db.delete(a)
        audit(db, "whatsapp.disconnect", ctx.user, ctx.id)
        db.commit()
    return {"connected": False}


# ---------------------------------------------------------------- templates
def template_out(t: Template, media_id: int | None = None) -> dict:
    """header_ref/header_image: the image the template was made with here, or Meta's sample of it."""
    sample = next((u for c in t.components or [] if c.get("type", "").upper() == "HEADER" and c.get("format") == "IMAGE"
                   for u in (c.get("example") or {}).get("header_handle", []) if str(u).startswith("https://")), "")
    return {"header_ref": f"{media.PREFIX}{media_id}" if media_id else "",
            "header_image": f"/api/media/{media_id}" if media_id else sample,
            "id": t.id, "name": t.name, "language": t.language, "category": t.category, "status": t.status,
            "components": t.components, "parameter_format": t.parameter_format,
            "rejected_reason": t.rejected_reason, "synced_at": t.synced_at, **template_slots(t)}


@router.get("/templates")
def list_templates(status: str = "", ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    q = select(Template).where(Template.tenant_id == ctx.id)
    if status:
        q = q.where(Template.status == status.upper())
    q = q.outerjoin(TemplateMedia, TemplateMedia.template_id == Template.id).add_columns(TemplateMedia.media_id)
    return [template_out(t, mid) for t, mid in db.execute(q.order_by(Template.name))]


@router.get("/templates/{template_id}")
def get_template(template_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    t = db.scalar(select(Template).where(Template.id == template_id, Template.tenant_id == ctx.id))
    if not t:
        raise HTTPException(404, "Template not found")
    link = db.get(TemplateMedia, t.id)
    return template_out(t, link.media_id if link else None)


@router.post("/templates/sync")
def sync_templates(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    a = get_account(db, ctx.id)
    if not a:
        raise HTTPException(400, "Connect WhatsApp first")
    try:
        remote = client_for(a).list_templates()
    except MetaError as e:
        raise HTTPException(400, f"Meta error: {e.message}")
    existing = {(t.name, t.language): t for t in db.scalars(select(Template).where(Template.tenant_id == ctx.id))}
    seen = set()
    now = utcnow()
    for r in remote:
        key = (r["name"], r.get("language", ""))
        seen.add(key)
        t = existing.get(key) or Template(tenant_id=ctx.id, name=r["name"], language=r.get("language", ""))
        t.meta_template_id = str(r.get("id", ""))
        t.category = r.get("category", "")
        t.status = r.get("status", "")
        t.components = r.get("components", [])
        t.parameter_format = r.get("parameter_format", "POSITIONAL") or "POSITIONAL"
        t.rejected_reason = r.get("rejected_reason", "") or ""
        t.synced_at = now
        db.add(t)
    # Templates deleted on Meta: mark them, keep rows so old campaigns still reference them.
    for key, t in existing.items():
        if key not in seen:
            t.status = "DELETED"
    db.commit()
    return {"synced": len(remote)}


class ButtonIn(BaseModel):
    type: str = Field(pattern="^(QUICK_REPLY|URL|PHONE_NUMBER)$")
    text: str = Field(min_length=1, max_length=25)
    url: str = ""
    phone_number: str = ""
    example: str = ""


class TemplateCreate(BaseModel):
    name: str = Field(pattern=r"^[a-z0-9_]{1,512}$")
    language: str = "en"
    category: str = Field(pattern="^(MARKETING|UTILITY)$")
    header_text: str = Field(default="", max_length=60)
    header_media: str = Field(default="", max_length=50)  # "media:<id>" from POST /api/media
    body_text: str = Field(min_length=1, max_length=1024)
    body_examples: list[str] = []
    footer_text: str = Field(default="", max_length=60)
    buttons: list[ButtonIn] = Field(default=[], max_length=10)


@router.post("/templates", status_code=201)
def create_template(data: TemplateCreate, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    a = get_account(db, ctx.id)
    if not a:
        raise HTTPException(400, "Connect WhatsApp first")
    comps: list[dict] = []
    image = None
    if data.header_media:
        if data.header_text:
            raise HTTPException(422, "Use either a header text or an image, not both")
        image = media.find(db, ctx.id, data.header_media)
        if not image:
            raise HTTPException(422, "Image not found. Upload it again.")
        # the review sample is added below, once everything else is valid
        comps.append({"type": "HEADER", "format": "IMAGE"})
    elif data.header_text:
        comps.append({"type": "HEADER", "format": "TEXT", "text": data.header_text})
    body: dict = {"type": "BODY", "text": data.body_text}
    nvars = len(set(re.findall(r"\{\{\s*(\d+)\s*\}\}", data.body_text)))
    if nvars:
        if len(data.body_examples) < nvars:
            raise HTTPException(422, f"Give an example value for each of the {nvars} variables")
        body["example"] = {"body_text": [data.body_examples[:nvars]]}
    comps.append(body)
    if data.footer_text:
        comps.append({"type": "FOOTER", "text": data.footer_text})
    if data.buttons:
        btns = []
        for b in data.buttons:
            item: dict = {"type": b.type, "text": b.text}
            if b.type == "URL":
                item["url"] = b.url
                if "{{" in b.url:
                    item["example"] = [b.example or "example"]
            elif b.type == "PHONE_NUMBER":
                item["phone_number"] = b.phone_number
            btns.append(item)
        comps.append({"type": "BUTTONS", "buttons": btns})
    try:
        if image:
            handle = client_for(a).upload_header_example(image.data, image.mime, image.filename or "image")
            comps[0]["example"] = {"header_handle": [handle]}
        res = client_for(a).create_template({"name": data.name, "language": data.language,
                                             "category": data.category, "components": comps})
    except MetaError as e:
        raise HTTPException(400, f"Meta rejected the template: {e.message}")
    t = db.scalar(select(Template).where(Template.tenant_id == ctx.id, Template.name == data.name,
                                         Template.language == data.language)) or \
        Template(tenant_id=ctx.id, name=data.name, language=data.language)
    t.meta_template_id = str(res.get("id", ""))
    t.status = res.get("status", "PENDING")
    t.category = res.get("category", data.category)
    t.components = comps
    db.add(t)
    db.flush()
    link = db.get(TemplateMedia, t.id)
    if image:
        link = link or TemplateMedia(template_id=t.id)
        link.media_id = image.id
        db.add(link)
    elif link:
        db.delete(link)
    db.commit()
    return template_out(t, image.id if image else None)


@router.delete("/templates/local-deleted")
def purge_deleted(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    used = select(Campaign.template_id).where(Campaign.tenant_id == ctx.id)
    db.execute(delete(Template).where(Template.tenant_id == ctx.id, Template.status == "DELETED",
                                      Template.id.not_in(used)))
    db.commit()
    return {"ok": True}
