"""WhatsApp spend for the logged-in business. Meta charges the business's own card directly."""
from collections import defaultdict
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import TenantCtx, audit, owner_ctx, require_feature, tenant_ctx
from app.models import BillingSettings, Message, utcnow
from app.routers.wallet import wallet_out
from app.services import wallet
from app.services.accounts import client_for, get_account
from app.services.billing import fetch_costs, month_start, remember_spend
from app.services.meta import MetaError

router = APIRouter(prefix="/api/billing", tags=["billing"], dependencies=[Depends(require_feature("billing"))])


class BudgetIn(BaseModel):
    monthly_budget: float | None = Field(default=None, gt=0, le=100_000_000)
    stop_at_budget: bool = True


def budget_out(b: BillingSettings | None, spent: float | None) -> dict:
    limit = b.monthly_budget if b else None
    return {"monthly_budget": limit, "stop_at_budget": b.stop_at_budget if b else True,
            "remaining": round(max(0.0, limit - spent), 2) if limit and spent is not None else None}


@router.get("")
def summary(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    w = wallet.active(db, ctx.id)
    if w:  # prepaid: show our prices and balance, never what Meta charges the platform
        return {"mode": "wallet", **wallet_out(db, w)}
    acc = get_account(db, ctx.id)
    settings = db.get(BillingSettings, ctx.id)
    if not acc:
        return {"mode": "meta", "connected": False, "budget": budget_out(settings, None)}
    client = client_for(acc)
    now = utcnow()
    first = month_start(now)
    start = min(first, now - timedelta(days=29)).replace(hour=0, minute=0, second=0, microsecond=0)
    try:
        rows = fetch_costs(client, start, now)
        status = client.waba_status()
    except MetaError as e:
        raise HTTPException(502, f"Could not read billing from Meta: {e.message}")

    month = [r for r in rows if r["date"] >= first.date().isoformat()]
    spent = sum(r["cost"] for r in month)
    cats: dict[str, dict] = defaultdict(lambda: {"volume": 0, "cost": 0.0})
    for r in month:
        cats[r["category"]]["volume"] += r["volume"]
        cats[r["category"]]["cost"] += r["cost"]
    by_day: dict[str, float] = defaultdict(float)
    paid: dict[str, list[float]] = defaultdict(lambda: [0.0, 0])
    for r in rows:
        by_day[r["date"]] += r["cost"]
        if r["cost"] > 0:
            paid[r["category"]][0] += r["cost"]
            paid[r["category"]][1] += r["volume"]
    days = [(start + timedelta(days=i)).date().isoformat() for i in range((now.date() - start.date()).days + 1)]
    settings = remember_spend(db, ctx.id, spent, now)
    issues = [f"{e.get('error_description', '')} {e.get('possible_solution', '')}".strip()
              for ent in status.get("health_status", {}).get("entities", []) for e in ent.get("errors", [])]
    return {
        "mode": "meta", "connected": True, "currency": status.get("currency") or "INR",
        "spent_this_month": round(spent, 2), "messages_this_month": sum(r["volume"] for r in month),
        "by_category": [{"category": k, "volume": v["volume"], "cost": round(v["cost"], 2)}
                        for k, v in sorted(cats.items(), key=lambda kv: -kv[1]["cost"])],
        "series": [{"date": d, "cost": round(by_day.get(d, 0), 2)} for d in days],
        # average price actually paid per message, used for campaign cost estimates
        "rates": {k: round(c / n, 4) for k, (c, n) in paid.items() if n},
        "can_send": status.get("health_status", {}).get("can_send_message", ""), "issues": issues,
        "budget": budget_out(settings, spent), "checked_at": now,
    }


@router.put("/budget")
def set_budget(data: BudgetIn, ctx: TenantCtx = Depends(owner_ctx), db: Session = Depends(get_db)):
    b = db.get(BillingSettings, ctx.id) or BillingSettings(tenant_id=ctx.id)
    b.monthly_budget, b.stop_at_budget = data.monthly_budget, data.stop_at_budget
    db.add(b)
    # messages that were waiting for the old budget get re-checked right away
    db.execute(update(Message).where(Message.tenant_id == ctx.id, Message.status == "queued",
                                     Message.error_code == "budget").values(next_attempt_at=None))
    audit(db, "billing.budget", ctx.user, ctx.id, **data.model_dump())
    db.commit()
    current = b.spend_amount if b.spend_month == utcnow().strftime("%Y-%m") else None
    return budget_out(b, current)
