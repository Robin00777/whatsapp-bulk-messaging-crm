"""Auth + tenant isolation dependencies.

Tenant-scoped routes must take `tenant: TenantCtx = Depends(tenant_ctx)` and filter every
query by `tenant.id`. The tenant id always comes from the logged-in user, never the request.
"""
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import AuditLog, Tenant, User
from app.security import SESSION_COOKIE, decode_session_token
from app.services.features import tenant_features


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = request.cookies.get(SESSION_COOKIE)
    auth = request.headers.get("authorization", "")
    if not token and auth.lower().startswith("bearer "):
        token = auth[7:]
    user_id = decode_session_token(token) if token else None
    user = db.get(User, user_id) if user_id else None
    if not user or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    return user


def require_super_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "super_admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Super admin only")
    return user


@dataclass
class TenantCtx:
    id: int
    tenant: Tenant
    user: User

    @property
    def is_owner(self) -> bool:
        return self.user.role == "owner"


def tenant_ctx(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> TenantCtx:
    if user.tenant_id is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This area is for business accounts")
    tenant = db.get(Tenant, user.tenant_id)
    if not tenant:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Business not found")
    if tenant.status != "active":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This business account is suspended")
    return TenantCtx(id=tenant.id, tenant=tenant, user=user)


def owner_ctx(ctx: TenantCtx = Depends(tenant_ctx)) -> TenantCtx:
    if not ctx.is_owner:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the business owner can do this")
    return ctx


def require_feature(key: str):
    """Route dependency: 403 unless the super admin has this module on for the business."""
    def check(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)) -> None:
        if not tenant_features(db, ctx.id)[key]:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "This feature is not included in your plan")
    return check


def audit(db: Session, action: str, user: User | None, tenant_id: int | None, **detail) -> None:
    db.add(AuditLog(action=action, user_id=user.id if user else None, tenant_id=tenant_id, detail=detail))
