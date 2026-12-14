from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.deps import get_current_user
from app.models import Tenant, User, utcnow
from app.security import SESSION_COOKIE, create_session_token, hash_password, verify_password
from app.services.features import tenant_features

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str


class PasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8)


def user_out(db: Session, user: User, tenant: Tenant | None) -> dict:
    return {
        "id": user.id, "email": user.email, "name": user.name, "role": user.role,
        "tenant": {"id": tenant.id, "name": tenant.name, "status": tenant.status,
                   "default_country_code": tenant.default_country_code} if tenant else None,
        "features": tenant_features(db, tenant.id) if tenant else {},
    }


@router.post("/login")
def login(data: LoginIn, response: Response, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(func.lower(User.email) == data.email.lower()))
    if not user or not verify_password(data.password, user.password_hash):
        raise HTTPException(401, "Wrong email or password")
    if not user.is_active:
        raise HTTPException(403, "This user is disabled")
    tenant = db.get(Tenant, user.tenant_id) if user.tenant_id else None
    if tenant and tenant.status != "active":
        raise HTTPException(403, "This business account is suspended. Contact support.")
    user.last_login_at = utcnow()
    db.commit()
    s = get_settings()
    response.set_cookie(SESSION_COOKIE, create_session_token(user.id), httponly=True, secure=s.cookie_secure,
                        samesite="lax", max_age=s.session_hours * 3600, path="/")
    return user_out(db, user, tenant)


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    tenant = db.get(Tenant, user.tenant_id) if user.tenant_id else None
    return user_out(db, user, tenant)


@router.post("/change-password")
def change_password(data: PasswordIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(400, "Current password is wrong")
    user.password_hash = hash_password(data.new_password)
    db.commit()
    return {"ok": True}
