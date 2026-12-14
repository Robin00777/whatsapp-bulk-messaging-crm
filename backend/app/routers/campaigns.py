import csv
import io
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import and_, bindparam, case, func, or_, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import TenantCtx, audit, require_feature, tenant_ctx
from app.models import Campaign, Contact, Message, Template, utcnow
from app.routers.contacts import filtered_contacts
from app.services import media
from app.services.accounts import daily_limit, get_account
from app.services.sender import cancel_campaign_messages, queue_campaign_messages, recipients_last_24h
from app.services.templating import TemplateError, build_components

router = APIRouter(prefix="/api/campaigns", tags=["campaigns"], dependencies=[Depends(require_feature("campaigns"))])

STATUSES = ("queued", "sending", "sent", "delivered", "read", "failed", "cancelled")


class Audience(BaseModel):
    mode: str = Field(default="all", pattern="^(all|filter|ids)$")
    tag: str = ""
    search: str = ""
    status: str = Field(default="", pattern="^(|opted_in|no_consent|opted_out)$")
    contact_ids: list[int] = Field(default=[], max_length=200_000)


class AudienceCheck(BaseModel):
    audience: Audience
    template_id: int | None = None


class PreviewIn(BaseModel):
    template_id: int
    audience: Audience
    variable_mapping: dict = {}
    header_media_url: str = ""


class CampaignIn(PreviewIn):
    name: str = Field(min_length=1, max_length=200)
    scheduled_at: datetime | None = None


def _template(db: Session, ctx: TenantCtx, template_id: int | None) -> Template | None:
    if template_id is None:
        return None
    t = db.scalar(select(Template).where(Template.id == template_id, Template.tenant_id == ctx.id))
    if not t:
        raise HTTPException(404, "Template not found")
    return t


def _header(db: Session, t: Template, given: str) -> str:
    try:
        return media.header_for(db, t, given)
    except ValueError as e:
        raise HTTPException(422, str(e))


def _audience_query(ctx: TenantCtx, a: Audience):
    if a.mode == "ids":
        return select(Contact).where(Contact.tenant_id == ctx.id, Contact.id.in_(
            # written into the SQL as numbers: Postgres allows only 65,535 parameters, lists can be bigger
            bindparam("contact_ids", sorted(set(a.contact_ids)) or [-1], expanding=True, literal_execute=True)))
    if a.mode == "filter":
        return filtered_contacts(ctx.id, a.search, a.tag, a.status)
    return select(Contact).where(Contact.tenant_id == ctx.id)


def _is_marketing(t: Template | None) -> bool:
    return t is None or (t.category or "").upper() == "MARKETING"


def audience_stats(db: Session, ctx: TenantCtx, a: Audience, t: Template | None) -> dict:
    sub = _audience_query(ctx, a).subquery()
    total, opted_out, opted_in = db.execute(select(
        func.count(),
        func.coalesce(func.sum(case((sub.c.opted_out.is_(True), 1), else_=0)), 0),
        func.coalesce(func.sum(case((and_(sub.c.opted_in.is_(True), sub.c.opted_out.is_(False)), 1), else_=0)), 0),
    )).one()
    marketing = _is_marketing(t)
    eligible = opted_in if marketing else total - opted_out
    acc = get_account(db, ctx.id)
    limit = daily_limit(acc) if acc else None
    used = recipients_last_24h(db, ctx.id, utcnow())
    return {
        "selected": total, "requested_ids": len(a.contact_ids) if a.mode == "ids" else None,
        "duplicates_removed": max(0, len(a.contact_ids) - len(set(a.contact_ids))) if a.mode == "ids" else 0,
        "suppressed_opted_out": opted_out, "opted_in": opted_in,
        "no_consent_excluded": (total - opted_out - opted_in) if marketing else 0,
        "eligible": eligible, "requires_opt_in": marketing,
        "daily_limit": limit, "sent_last_24h": used,
        "remaining_today": None if limit is None else max(0, limit - used),
    }


def eligible_contacts(db: Session, ctx: TenantCtx, a: Audience, t: Template) -> list[Contact]:
    q = _audience_query(ctx, a).where(Contact.opted_out.is_(False))
    if _is_marketing(t):
        q = q.where(Contact.opted_in.is_(True))
    return list(db.scalars(q.order_by(Contact.id)))


@router.post("/audience")
def check_audience(data: AudienceCheck, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    return audience_stats(db, ctx, data.audience, _template(db, ctx, data.template_id))


@router.post("/preview")
def preview(data: PreviewIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    t = _template(db, ctx, data.template_id)
    q = _audience_query(ctx, data.audience).where(Contact.opted_out.is_(False)).order_by(Contact.id).limit(3)
    header = _header(db, t, data.header_media_url)
    out = []
    for c in db.scalars(q):
        try:
            _, text = build_components(t, data.variable_mapping, c, header)
            out.append({"contact": {"name": c.name, "phone": c.phone}, "text": text, "error": None})
        except TemplateError as e:
            out.append({"contact": {"name": c.name, "phone": c.phone}, "text": "", "error": str(e)})
    return {"samples": out}


@router.post("", status_code=201)
def create_campaign(data: CampaignIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    t = _template(db, ctx, data.template_id)
    if t.status != "APPROVED":
        raise HTTPException(400, "Only templates approved by Meta can be sent")
    if not get_account(db, ctx.id):
        raise HTTPException(400, "Connect WhatsApp first")
    contacts = eligible_contacts(db, ctx, data.audience, t)
    if not contacts:
        raise HTTPException(400, "No eligible contacts (check opt-in / opt-out)")
    now = utcnow()
    scheduled = data.scheduled_at and data.scheduled_at.timestamp() > now.timestamp() + 30
    c = Campaign(tenant_id=ctx.id, name=data.name.strip(), template_id=t.id, variable_mapping=data.variable_mapping,
                 header_media_url=_header(db, t, data.header_media_url), audience=data.audience.model_dump(),
                 status="scheduled" if scheduled else "running", scheduled_at=data.scheduled_at if scheduled else None,
                 started_at=None if scheduled else now, created_by=ctx.user.id)
    db.add(c)
    db.flush()
    c.total_recipients = queue_campaign_messages(db, c, t, contacts)
    audit(db, "campaign.create", ctx.user, ctx.id, campaign_id=c.id, recipients=c.total_recipients)
    db.commit()
    return campaign_out(db, c)


def _counts(db: Session, campaign_ids: list[int]) -> dict[int, dict]:
    out: dict[int, dict] = {cid: {s: 0 for s in STATUSES} for cid in campaign_ids}
    if campaign_ids:
        for cid, status, n in db.execute(select(Message.campaign_id, Message.status, func.count())
                                         .where(Message.campaign_id.in_(campaign_ids))
                                         .group_by(Message.campaign_id, Message.status)):
            out[cid][status] = n
    return out


def _with_rates(counts: dict, total: int) -> dict:
    delivered = counts["delivered"] + counts["read"]
    submitted = counts["sent"] + delivered + counts["failed"]
    return {**counts, "total": total, "delivered_total": delivered, "pending": counts["queued"] + counts["sending"],
            "submitted": submitted,
            "delivery_rate": round(100 * delivered / submitted, 1) if submitted else 0,
            "read_rate": round(100 * counts["read"] / delivered, 1) if delivered else 0}


def campaign_out(db: Session, c: Campaign, counts: dict | None = None) -> dict:
    counts = counts or _counts(db, [c.id])[c.id]
    return {"id": c.id, "name": c.name, "status": c.status, "template": {"id": c.template.id, "name": c.template.name,
            "language": c.template.language, "category": c.template.category},
            "scheduled_at": c.scheduled_at, "started_at": c.started_at, "completed_at": c.completed_at,
            "created_at": c.created_at, "stats": _with_rates(counts, c.total_recipients)}


@router.get("")
def list_campaigns(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    rows = db.scalars(select(Campaign).where(Campaign.tenant_id == ctx.id).order_by(Campaign.id.desc())).all()
    counts = _counts(db, [c.id for c in rows])
    return [campaign_out(db, c, counts[c.id]) for c in rows]


def _get(db: Session, ctx: TenantCtx, campaign_id: int) -> Campaign:
    c = db.scalar(select(Campaign).where(Campaign.id == campaign_id, Campaign.tenant_id == ctx.id))
    if not c:
        raise HTTPException(404, "Campaign not found")
    return c


def _waiting_for(db: Session, c: Campaign) -> str | None:
    """Why a running campaign is on hold: tier_limit, balance, budget, or None when it is sending."""
    if c.status != "running":
        return None
    mine = select(Message.error_code).where(Message.campaign_id == c.id, Message.tenant_id == c.tenant_id,
                                            Message.status == "queued")
    if db.scalar(mine.where(or_(Message.next_attempt_at.is_(None), Message.next_attempt_at <= utcnow())).limit(1)) is not None:
        return None
    return db.scalar(mine.where(Message.error_code.in_(("tier_limit", "balance", "budget"))).limit(1))


@router.get("/{campaign_id}")
def get_campaign(campaign_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    return {**campaign_out(db, c), "variable_mapping": c.variable_mapping, "audience": c.audience,
            "header_media_url": c.header_media_url, "waiting_for": _waiting_for(db, c)}


@router.get("/{campaign_id}/messages")
def campaign_messages(campaign_id: int, status: str = "", page: int = Query(1, ge=1),
                      page_size: int = Query(50, ge=1, le=500), ctx: TenantCtx = Depends(tenant_ctx),
                      db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    q = select(Message, Contact).join(Contact, Contact.id == Message.contact_id).where(Message.campaign_id == c.id)
    if status:
        q = q.where(Message.status == status)
    total = db.scalar(select(func.count()).select_from(q.subquery()))
    rows = db.execute(q.order_by(Message.id).offset((page - 1) * page_size).limit(page_size)).all()
    return {"total": total, "items": [
        {"id": m.id, "contact": {"id": ct.id, "name": ct.name, "phone": ct.phone}, "status": m.status,
         "error_code": m.error_code, "error_message": m.error_message, "sent_at": m.sent_at,
         "delivered_at": m.delivered_at, "read_at": m.read_at, "failed_at": m.failed_at} for m, ct in rows]}


@router.get("/{campaign_id}/export")
def export_campaign(campaign_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    rows = db.execute(select(Message, Contact).join(Contact, Contact.id == Message.contact_id)
                      .where(Message.campaign_id == c.id).order_by(Message.id)).all()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["name", "phone", "status", "error_code", "error_message", "sent_at", "delivered_at", "read_at"])
    iso = lambda d: d.isoformat() if d else ""  # noqa: E731
    for m, ct in rows:
        w.writerow([ct.name, "+" + ct.phone, m.status, m.error_code, m.error_message, iso(m.sent_at),
                    iso(m.delivered_at), iso(m.read_at)])
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f"attachment; filename=campaign-{c.id}.csv"})


@router.post("/{campaign_id}/pause")
def pause(campaign_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    if c.status not in ("running", "scheduled"):
        raise HTTPException(400, f"Can't pause a {c.status} campaign")
    c.status = "paused"
    db.commit()
    return campaign_out(db, c)


@router.post("/{campaign_id}/resume")
def resume(campaign_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    if c.status != "paused":
        raise HTTPException(400, f"Can't resume a {c.status} campaign")
    if not get_account(db, ctx.id):
        raise HTTPException(400, "Connect WhatsApp first")
    now = utcnow()
    if c.scheduled_at and c.scheduled_at > now and not c.started_at:
        c.status = "scheduled"
    else:
        c.status, c.started_at = "running", c.started_at or now
    db.commit()
    return campaign_out(db, c)


@router.post("/{campaign_id}/cancel")
def cancel(campaign_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    if c.status in ("completed", "cancelled"):
        raise HTTPException(400, f"Campaign is already {c.status}")
    c.status, c.completed_at = "cancelled", utcnow()
    cancel_campaign_messages(db, c.id)
    audit(db, "campaign.cancel", ctx.user, ctx.id, campaign_id=c.id)
    db.commit()
    return campaign_out(db, c)
