"""Wallet: the super admin sets prices and adds balance; the business sees it and can pay online."""
import json
import logging
from collections import defaultdict
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.deps import TenantCtx, audit, owner_ctx, require_feature, require_super_admin
from app.models import Tenant, User, Wallet, WalletOrder, utcnow
from app.services import razorpay, wallet
from app.services.billing import month_start

log = logging.getLogger("wallet")
router = APIRouter(tags=["wallet"])


def wallet_out(db: Session, w: Wallet) -> dict:
    now = utcnow()
    month, start = month_start(now), now - timedelta(days=29)
    cats: dict[str, dict] = defaultdict(lambda: {"volume": 0, "cost_m": 0})
    days: dict[str, int] = defaultdict(int)
    for day, cat, n, amount in wallet.usage(db, w.tenant_id, min(month, start.replace(hour=0, minute=0, second=0, microsecond=0))):
        days[str(day)] += int(amount)
        if str(day) >= month.date().isoformat():
            cats[cat]["volume"] += n
            cats[cat]["cost_m"] += int(amount)
    first = min(month.date(), start.date())
    series = [(first + timedelta(days=i)).isoformat() for i in range((now.date() - first).days + 1)]
    return {
        "enabled": w.enabled, "currency": "INR", "balance": wallet.rupees(w.balance_m), "rates": wallet.rates(w),
        "spent_this_month": wallet.rupees(sum(c["cost_m"] for c in cats.values())),
        "messages_this_month": sum(c["volume"] for c in cats.values()),
        "by_category": [{"category": k.upper(), "volume": v["volume"], "cost": wallet.rupees(v["cost_m"])}
                        for k, v in sorted(cats.items(), key=lambda kv: -kv[1]["cost_m"])],
        "series": [{"date": d, "cost": wallet.rupees(days.get(d, 0))} for d in series],
        "entries": wallet.entries(db, w.tenant_id), "online_payment": razorpay.configured(),
    }


# ------------------------------------------------------------ super admin
class WalletIn(BaseModel):
    enabled: bool
    marketing: float = Field(ge=0, le=100)
    utility: float = Field(ge=0, le=100)
    authentication: float = Field(ge=0, le=100)
    service: float = Field(ge=0, le=100)


class AdjustIn(BaseModel):
    amount: float = Field(ge=-10_000_000, le=10_000_000)
    note: str = Field(default="", max_length=300)


def _tenant_wallet(db: Session, tenant_id: int) -> Wallet:
    if not db.get(Tenant, tenant_id):
        raise HTTPException(404, "Business not found")
    w = db.get(Wallet, tenant_id)
    if not w:
        w = Wallet(tenant_id=tenant_id, enabled=False, balance_m=0, marketing_m=0, utility_m=0, authentication_m=0,
                   service_m=0)
    return w


@router.get("/api/admin/tenants/{tenant_id}/wallet")
def admin_get(tenant_id: int, db: Session = Depends(get_db), _=Depends(require_super_admin)):
    return wallet_out(db, _tenant_wallet(db, tenant_id))


@router.put("/api/admin/tenants/{tenant_id}/wallet")
def admin_set(tenant_id: int, data: WalletIn, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)):
    w = _tenant_wallet(db, tenant_id)
    if data.enabled and not (data.marketing and data.utility and data.authentication):
        raise HTTPException(422, "Set a price above 0 for marketing, utility and authentication")
    w.enabled = data.enabled
    for c in wallet.CATEGORIES:
        setattr(w, f"{c}_m", wallet.to_m(getattr(data, c)))
    db.add(w)
    audit(db, "wallet.settings", admin, tenant_id, **data.model_dump())
    db.commit()
    return wallet_out(db, w)


@router.post("/api/admin/tenants/{tenant_id}/wallet/adjust")
def admin_adjust(tenant_id: int, data: AdjustIn, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)):
    amount = wallet.to_m(data.amount)
    if not amount:
        raise HTTPException(422, "Enter an amount")
    db.add(_tenant_wallet(db, tenant_id))
    db.flush()
    if not wallet.add_money(db, tenant_id, amount, "manual", data.note.strip(), admin.id):
        raise HTTPException(400, "The balance is lower than this amount")
    audit(db, "wallet.adjust", admin, tenant_id, amount=data.amount, note=data.note)
    db.commit()
    return wallet_out(db, db.get(Wallet, tenant_id, populate_existing=True))


# ------------------------------------------------------------ online payment
class OrderIn(BaseModel):
    amount: int = Field(ge=100, le=500_000)  # rupees


class VerifyIn(BaseModel):
    order_id: str = Field(pattern=r"^order_\w{1,50}$")
    payment_id: str = Field(pattern=r"^pay_\w{1,50}$")
    signature: str = Field(max_length=200)


@router.post("/api/billing/wallet/order", dependencies=[Depends(require_feature("billing"))])
def create_order(data: OrderIn, ctx: TenantCtx = Depends(owner_ctx), db: Session = Depends(get_db)):
    if not wallet.active(db, ctx.id) or not razorpay.configured():
        raise HTTPException(400, "Online payment is not available. Ask your service provider to add balance.")
    try:
        order_id = razorpay.create_order(data.amount * 100, f"t{ctx.id}-{int(utcnow().timestamp())}")
    except razorpay.PaymentError as e:
        raise HTTPException(502, str(e))
    db.add(WalletOrder(tenant_id=ctx.id, order_id=order_id, amount_m=data.amount * 1000, user_id=ctx.user.id))
    db.commit()
    return {"order_id": order_id, "key_id": get_settings().razorpay_key_id, "amount_paise": data.amount * 100,
            "business": ctx.tenant.name}


@router.post("/api/billing/wallet/verify", dependencies=[Depends(require_feature("billing"))])
def verify_payment(data: VerifyIn, ctx: TenantCtx = Depends(owner_ctx), db: Session = Depends(get_db)):
    """Called by the browser after paying. The signature proves Razorpay confirmed this order."""
    if not razorpay.checkout_signature_ok(data.order_id, data.payment_id, data.signature):
        raise HTTPException(400, "Payment could not be verified")
    try:
        p = razorpay.get_payment(data.payment_id)
    except razorpay.PaymentError as e:
        raise HTTPException(502, str(e))
    if p.get("status") != "captured" or p.get("order_id") != data.order_id:
        return {"credited": False}  # the webhook credits it when the bank confirms
    return {"credited": wallet.credit_order(db, data.order_id, data.payment_id, int(p.get("amount") or 0))}


@router.post("/api/webhooks/razorpay")
async def razorpay_webhook(request: Request, db: Session = Depends(get_db)):
    body = await request.body()
    if not razorpay.webhook_signature_ok(body, request.headers.get("x-razorpay-signature", "")):
        raise HTTPException(403, "Invalid signature")
    event = json.loads(body)
    if event.get("event") == "payment.captured":
        p = event.get("payload", {}).get("payment", {}).get("entity", {})
        ok = await run_in_threadpool(wallet.credit_order, db, p.get("order_id") or "", p.get("id") or "",
                                     int(p.get("amount") or 0))
        if not ok:
            log.warning("razorpay payment %s does not match an order of ours", p.get("id"))
    return {"ok": True}
