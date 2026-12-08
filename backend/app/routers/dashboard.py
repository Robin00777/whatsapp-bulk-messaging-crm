from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import TenantCtx, tenant_ctx
from app.models import Campaign, Contact, Message, utcnow
from app.services.accounts import get_account

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("")
def dashboard(days: int = 30, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    now = utcnow()
    since = now - timedelta(days=max(1, min(days, 365)))
    s = lambda cond: func.coalesce(func.sum(case((cond, 1), else_=0)), 0)  # noqa: E731
    out_q = select(
        func.count(), s(Message.status.in_(("sent", "delivered", "read"))), s(Message.status.in_(("delivered", "read"))),
        s(Message.status == "read"), s(Message.status == "failed"), s(Message.status.in_(("queued", "sending"))),
    ).where(Message.tenant_id == ctx.id, Message.direction == "out", Message.created_at >= since)
    total, sent, delivered, read, failed, pending = db.execute(out_q).one()
    submitted = sent + failed
    inbound = db.scalar(select(func.count()).where(Message.tenant_id == ctx.id, Message.direction == "in",
                                                    Message.created_at >= since)) or 0
    c_total, c_opted_in, c_opted_out = db.execute(select(
        func.count(), s((Contact.opted_in.is_(True)) & (Contact.opted_out.is_(False))), s(Contact.opted_out.is_(True)),
    ).where(Contact.tenant_id == ctx.id)).one()

    # per-day series (computed in Python so it works on SQLite and Postgres)
    series: dict[str, dict] = {}
    for i in range(min(days, 30) - 1, -1, -1):
        d = (now - timedelta(days=i)).date().isoformat()
        series[d] = {"date": d, "sent": 0, "delivered": 0, "read": 0, "failed": 0, "received": 0}
    rows = db.execute(select(Message.created_at, Message.direction, Message.status).where(
        Message.tenant_id == ctx.id, Message.created_at >= now - timedelta(days=min(days, 30)))).all()
    for created, direction, status in rows:
        d = series.get(created.date().isoformat())
        if not d:
            continue
        if direction == "in":
            d["received"] += 1
        elif status == "failed":
            d["failed"] += 1
        elif status in ("sent", "delivered", "read"):
            d["sent"] += 1
            if status in ("delivered", "read"):
                d["delivered"] += 1
            if status == "read":
                d["read"] += 1

    campaigns = db.scalars(select(Campaign).where(Campaign.tenant_id == ctx.id).order_by(Campaign.id.desc()).limit(5)).all()
    acc = get_account(db, ctx.id)
    return {
        "whatsapp_connected": acc is not None,
        "whatsapp": {"display_phone_number": acc.display_phone_number, "verified_name": acc.verified_name,
                     "quality_rating": acc.quality_rating, "messaging_limit_tier": acc.messaging_limit_tier} if acc else None,
        "contacts": {"total": c_total, "opted_in": c_opted_in, "opted_out": c_opted_out},
        "messages": {"total": total, "submitted": submitted, "sent": sent, "delivered": delivered, "read": read,
                     "failed": failed, "pending": pending, "received": inbound,
                     "delivery_rate": round(100 * delivered / submitted, 1) if submitted else 0,
                     "read_rate": round(100 * read / delivered, 1) if delivered else 0},
        "unread_conversations": db.scalar(select(func.count()).where(Contact.tenant_id == ctx.id,
                                                                    Contact.unread_count > 0)) or 0,
        "campaigns_total": db.scalar(select(func.count()).where(Campaign.tenant_id == ctx.id)) or 0,
        "campaigns_running": db.scalar(select(func.count()).where(Campaign.tenant_id == ctx.id,
                                                                 Campaign.status == "running")) or 0,
        "recent_campaigns": [{"id": c.id, "name": c.name, "status": c.status, "total": c.total_recipients,
                              "created_at": c.created_at} for c in campaigns],
        "series": list(series.values()),
        "days": days,
    }
