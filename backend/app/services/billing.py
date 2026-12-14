"""WhatsApp spend, read from Meta (the business pays Meta directly; we never hold the money)."""
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.models import BillingSettings, WhatsAppAccount, utcnow
from app.services.meta import MetaClient, MetaError

log = logging.getLogger("billing")
SPEND_CACHE = timedelta(minutes=10)


def month_start(now: datetime) -> datetime:
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def fetch_costs(client: MetaClient, start: datetime, end: datetime) -> list[dict]:
    """Daily rows: {date, category, type, volume, cost}."""
    rows = []
    for p in client.pricing_analytics(int(start.timestamp()), int(end.timestamp())):
        day = datetime.fromtimestamp(p["start"], tz=timezone.utc).date()
        if day < start.date():
            continue
        rows.append({"date": day.isoformat(), "category": p.get("pricing_category", "OTHER"),
                     "type": p.get("pricing_type", ""), "volume": int(p.get("volume") or 0),
                     "cost": float(p.get("cost") or 0)})
    return rows


def remember_spend(db: Session, tenant_id: int, amount: float, now: datetime) -> BillingSettings:
    b = db.get(BillingSettings, tenant_id)
    if not b:
        b = BillingSettings(tenant_id=tenant_id, stop_at_budget=True)
        db.add(b)
    b.spend_month, b.spend_amount, b.spend_checked_at = now.strftime("%Y-%m"), round(amount, 4), now
    db.commit()
    return b


def over_budget(db: Session, account: WhatsAppAccount, client: MetaClient) -> bool:
    """True if campaigns must wait because this month's budget is used up.

    If Meta can't be read, the last known spend for this month is used.
    """
    b = db.get(BillingSettings, account.tenant_id)
    if not b or not b.monthly_budget or not b.stop_at_budget:
        return False
    now = utcnow()
    fresh = b.spend_checked_at and now - b.spend_checked_at < SPEND_CACHE and b.spend_month == now.strftime("%Y-%m")
    if not fresh:
        try:
            spend = sum(r["cost"] for r in fetch_costs(client, month_start(now), now))
            b = remember_spend(db, account.tenant_id, spend, now)
        except MetaError as e:
            log.warning("tenant %s: could not read spend: %s", account.tenant_id, e.message)
    return b.spend_month == now.strftime("%Y-%m") and b.spend_amount >= b.monthly_budget

