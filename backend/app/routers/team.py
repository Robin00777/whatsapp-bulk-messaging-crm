"""Team members and keyword auto-replies for a business."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import TenantCtx, audit, owner_ctx, require_feature, tenant_ctx
from app.models import AutoReply, User
from app.security import hash_password

router = APIRouter(prefix="/api", tags=["team"])


class MemberIn(BaseModel):
    name: str = ""
    email: EmailStr
    password: str = Field(min_length=8)
    role: str = Field(default="agent", pattern="^(owner|agent)$")


class MemberPatch(BaseModel):
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=8)


def member_out(u: User) -> dict:
    return {"id": u.id, "name": u.name, "email": u.email, "role": u.role, "is_active": u.is_active,
            "last_login_at": u.last_login_at, "created_at": u.created_at}


@router.get("/team", dependencies=[Depends(require_feature("team"))])
def list_members(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    return [member_out(u) for u in db.scalars(select(User).where(User.tenant_id == ctx.id).order_by(User.id))]


@router.post("/team", dependencies=[Depends(require_feature("team"))], status_code=201)
def add_member(data: MemberIn, ctx: TenantCtx = Depends(owner_ctx), db: Session = Depends(get_db)):
    if db.scalar(select(User).where(func.lower(User.email) == data.email.lower())):
        raise HTTPException(409, "A user with this email already exists")
    u = User(tenant_id=ctx.id, name=data.name, email=data.email.lower(), role=data.role,
             password_hash=hash_password(data.password))
    db.add(u)
    audit(db, "team.add", ctx.user, ctx.id, email=u.email, role=u.role)
    db.commit()
    return member_out(u)


@router.patch("/team/{user_id}", dependencies=[Depends(require_feature("team"))])
def update_member(user_id: int, data: MemberPatch, ctx: TenantCtx = Depends(owner_ctx), db: Session = Depends(get_db)):
    u = db.scalar(select(User).where(User.id == user_id, User.tenant_id == ctx.id))
    if not u:
        raise HTTPException(404, "User not found")
    if u.id == ctx.user.id and data.is_active is False:
        raise HTTPException(400, "You can't disable yourself")
    if data.is_active is not None:
        u.is_active = data.is_active
    if data.password:
        u.password_hash = hash_password(data.password)
    audit(db, "team.update", ctx.user, ctx.id, user_id=u.id)
    db.commit()
    return member_out(u)


class AutoReplyIn(BaseModel):
    keyword: str = Field(min_length=1, max_length=100)
    reply_text: str = Field(min_length=1, max_length=4096)
    is_active: bool = True


def ar_out(r: AutoReply) -> dict:
    return {"id": r.id, "keyword": r.keyword, "reply_text": r.reply_text, "is_active": r.is_active}


@router.get("/auto-replies", dependencies=[Depends(require_feature("automation"))])
def list_auto_replies(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    return [ar_out(r) for r in db.scalars(select(AutoReply).where(AutoReply.tenant_id == ctx.id).order_by(AutoReply.id))]


@router.post("/auto-replies", dependencies=[Depends(require_feature("automation"))], status_code=201)
def add_auto_reply(data: AutoReplyIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    r = AutoReply(tenant_id=ctx.id, keyword=data.keyword.strip().lower(), reply_text=data.reply_text,
                  is_active=data.is_active)
    db.add(r)
    db.commit()
    return ar_out(r)


@router.delete("/auto-replies/{rule_id}", dependencies=[Depends(require_feature("automation"))])
def delete_auto_reply(rule_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    r = db.scalar(select(AutoReply).where(AutoReply.id == rule_id, AutoReply.tenant_id == ctx.id))
    if not r:
        raise HTTPException(404, "Rule not found")
    db.delete(r)
    db.commit()
    return {"ok": True}
