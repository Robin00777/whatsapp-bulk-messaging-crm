"""Super Admin: manage businesses (tenants). Never returns WhatsApp tokens."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import audit, require_super_admin
from app.models import AuditLog, Campaign, Contact, Message, Tenant, TenantFeatures, User, Wallet, WhatsAppAccount, utcnow
from app.security import hash_password
from app.services.features import FEATURES, resolve

router = APIRouter(prefix="/api/admin", tags=["admin"])


class TenantCreate(BaseModel):
    business_name: str = Field(min_length=2, max_length=200)
    owner_name: str = ""
    owner_email: EmailStr
    owner_password: str = Field(min_length=8)
    default_country_code: str = Field(default="91", pattern=r"^\d{1,4}$")


class TenantUpdate(BaseModel):
    name: str | None = None
    status: str | None = Field(default=None, pattern="^(active|suspended)$")
    default_country_code: str | None = Field(default=None, pattern=r"^\d{1,4}$")


class ResetPassword(BaseModel):
    new_password: str = Field(min_length=8)


@router.get("/stats")
def stats(db: Session = Depends(get_db), _=Depends(require_super_admin)):
    t = db.execute(select(func.count(), func.sum(case((Tenant.status == "active", 1), else_=0)))).one()
    m = db.execute(select(
        func.sum(case((Message.direction == "out", 1), else_=0)),
        func.sum(case((Message.status.in_(("delivered", "read")), 1), else_=0)),
        func.sum(case((Message.status == "read", 1), else_=0)),
        func.sum(case((Message.status == "failed", 1), else_=0)),
        func.sum(case((Message.direction == "in", 1), else_=0)),
    )).one()
    return {
        "tenants_total": t[0] or 0, "tenants_active": t[1] or 0, "tenants_inactive": (t[0] or 0) - (t[1] or 0),
        "whatsapp_connected": db.scalar(select(func.count()).select_from(WhatsAppAccount)) or 0,
        "campaigns_total": db.scalar(select(func.count()).select_from(Campaign)) or 0,
        "contacts_total": db.scalar(select(func.count()).select_from(Contact)) or 0,
        "messages_out": m[0] or 0, "delivered": m[1] or 0, "read": m[2] or 0, "failed": m[3] or 0,
        "messages_in": m[4] or 0,
    }


@router.get("/tenants")
def list_tenants(db: Session = Depends(get_db), _=Depends(require_super_admin)):
    tenants = db.scalars(select(Tenant).order_by(Tenant.created_at.desc())).all()
    contacts = dict(db.execute(select(Contact.tenant_id, func.count()).group_by(Contact.tenant_id)).all())
    msgs = dict(db.execute(select(Message.tenant_id, func.count()).where(Message.direction == "out")
                           .group_by(Message.tenant_id)).all())
    accs = {a.tenant_id: a for a in db.scalars(select(WhatsAppAccount)).all()}
    owners = {}
    for u in db.scalars(select(User).where(User.role == "owner")).all():
        owners.setdefault(u.tenant_id, u)
    feats = {f.tenant_id: f.overrides for f in db.scalars(select(TenantFeatures))}
    wallets = {w.tenant_id: w for w in db.scalars(select(Wallet).where(Wallet.enabled.is_(True)))}
    out = []
    for t in tenants:
        a, o = accs.get(t.id), owners.get(t.id)
        out.append({
            "id": t.id, "name": t.name, "status": t.status, "created_at": t.created_at,
            "default_country_code": t.default_country_code,
            "owner": {"id": o.id, "email": o.email, "name": o.name} if o else None,
            "whatsapp": {"display_phone_number": a.display_phone_number, "verified_name": a.verified_name,
                         "quality_rating": a.quality_rating, "messaging_limit_tier": a.messaging_limit_tier}
            if a else None,
            "balance": wallets[t.id].balance_m / 1000 if t.id in wallets else None,
            "features": resolve(feats.get(t.id)),
            "contacts": contacts.get(t.id, 0), "messages_sent": msgs.get(t.id, 0),
        })
    return out


@router.post("/tenants", status_code=201)
def create_tenant(data: TenantCreate, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)):
    if db.scalar(select(User).where(func.lower(User.email) == data.owner_email.lower())):
        raise HTTPException(409, "A user with this email already exists")
    t = Tenant(name=data.business_name.strip(), default_country_code=data.default_country_code)
    db.add(t)
    db.flush()
    db.add(User(tenant_id=t.id, email=data.owner_email.lower(), name=data.owner_name,
                password_hash=hash_password(data.owner_password), role="owner"))
    audit(db, "tenant.create", admin, t.id, name=t.name, owner=data.owner_email)
    db.commit()
    return {"id": t.id, "name": t.name}


@router.patch("/tenants/{tenant_id}")
def update_tenant(tenant_id: int, data: TenantUpdate, db: Session = Depends(get_db),
                  admin: User = Depends(require_super_admin)):
    t = db.get(Tenant, tenant_id)
    if not t:
        raise HTTPException(404, "Business not found")
    changes = data.model_dump(exclude_none=True)
    for k, v in changes.items():
        setattr(t, k, v)
    if data.status == "suspended":
        # stop anything queued for a suspended business
        for c in db.scalars(select(Campaign).where(Campaign.tenant_id == t.id, Campaign.status.in_(("running", "scheduled")))):
            c.status = "paused"
    audit(db, "tenant.update", admin, t.id, **changes)
    db.commit()
    return {"ok": True}


@router.get("/features")
def feature_catalog(_=Depends(require_super_admin)):
    return [{"key": k, "label": label, "default": default} for k, (label, default) in FEATURES.items()]


@router.put("/tenants/{tenant_id}/features")
def set_features(tenant_id: int, data: dict[str, bool], db: Session = Depends(get_db),
                 admin: User = Depends(require_super_admin)):
    if not db.get(Tenant, tenant_id):
        raise HTTPException(404, "Business not found")
    unknown = set(data) - set(FEATURES)
    if unknown:
        raise HTTPException(422, f"Unknown feature: {', '.join(sorted(unknown))}")
    row = db.get(TenantFeatures, tenant_id) or TenantFeatures(tenant_id=tenant_id, overrides={})
    row.overrides = {**(row.overrides or {}), **data}
    row.updated_at = utcnow()
    db.add(row)
    features = resolve(row.overrides)
    if not features["campaigns"]:
        for c in db.scalars(select(Campaign).where(Campaign.tenant_id == tenant_id,
                                                   Campaign.status.in_(("running", "scheduled")))):
            c.status = "paused"
    audit(db, "tenant.features", admin, tenant_id, **data)
    db.commit()
    return features


@router.post("/tenants/{tenant_id}/reset-owner-password")
def reset_owner_password(tenant_id: int, data: ResetPassword, db: Session = Depends(get_db),
                         admin: User = Depends(require_super_admin)):
    owner = db.scalar(select(User).where(User.tenant_id == tenant_id, User.role == "owner").order_by(User.id))
    if not owner:
        raise HTTPException(404, "Owner not found")
    owner.password_hash = hash_password(data.new_password)
    audit(db, "tenant.reset_owner_password", admin, tenant_id)
    db.commit()
    return {"ok": True}


@router.get("/audit-logs")
def audit_logs(limit: int = 200, db: Session = Depends(get_db), _=Depends(require_super_admin)):
    rows = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(min(limit, 1000))).all()
    return [{"id": r.id, "tenant_id": r.tenant_id, "user_id": r.user_id, "action": r.action,
             "detail": r.detail, "created_at": r.created_at} for r in rows]
