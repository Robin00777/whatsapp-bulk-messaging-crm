"""AI chatbot settings, knowledge base and test chat for the logged-in business."""
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.deps import TenantCtx, audit, owner_ctx, require_feature, tenant_ctx
from app.models import BotLog, ChatbotConfig, KnowledgeChunk, KnowledgeSource, utcnow
from app.security import encrypt_secret
from app.services.chatbot import (
    DEFAULT_HANDOFF, MAX_CHUNKS, effective_key, effective_model, generate, index_source, used_since,
)
from app.services.openai_client import AIError, list_chat_models
from app.services.webreader import ReadError, read_site

router = APIRouter(prefix="/api/chatbot", tags=["chatbot"], dependencies=[Depends(require_feature("chatbot"))])

MIN_TEXT = 200


class ConfigIn(BaseModel):
    enabled: bool | None = None
    instructions: str | None = Field(default=None, max_length=4000)
    handoff_message: str | None = Field(default=None, max_length=1000)
    openai_api_key: str | None = Field(default=None, max_length=300)  # "" removes it
    model: str | None = Field(default=None, max_length=100)
    daily_limit: int | None = Field(default=None, ge=1, le=10_000)
    pause_hours: int | None = Field(default=None, ge=1, le=72)


class WebsiteIn(BaseModel):
    url: str = Field(min_length=4, max_length=1000)


class TextIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=20, max_length=100_000)


class Turn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(min_length=1, max_length=4096)


class TestIn(BaseModel):
    messages: list[Turn] = Field(min_length=1, max_length=20)


def default_config(tenant_id: int) -> ChatbotConfig:
    return ChatbotConfig(tenant_id=tenant_id, enabled=False, instructions="", handoff_message="",
                         openai_key_enc="", model="", daily_limit=200, pause_hours=4)


def source_out(s: KnowledgeSource) -> dict:
    return {"id": s.id, "kind": s.kind, "title": s.title, "url": s.url, "content": s.content, "pages": s.pages,
            "chunks": s.chunks, "updated_at": s.updated_at}


def chunk_count(db: Session, tenant_id: int) -> int:
    return db.scalar(select(func.count()).select_from(KnowledgeChunk).where(KnowledgeChunk.tenant_id == tenant_id)) or 0


def config_out(db: Session, cfg: ChatbotConfig) -> dict:
    tid, since = cfg.tenant_id, utcnow() - timedelta(days=30)
    counts = dict(db.execute(select(BotLog.outcome, func.count()).where(
        BotLog.tenant_id == tid, BotLog.created_at >= since).group_by(BotLog.outcome)).all())
    tokens = db.scalar(select(func.coalesce(func.sum(BotLog.tokens_in + BotLog.tokens_out), 0)).where(
        BotLog.tenant_id == tid, BotLog.created_at >= since))
    last = db.scalar(select(BotLog).where(BotLog.tenant_id == tid).order_by(BotLog.id.desc()).limit(1))
    return {
        "enabled": cfg.enabled, "instructions": cfg.instructions,
        "handoff_message": cfg.handoff_message or DEFAULT_HANDOFF,
        "has_own_key": bool(cfg.openai_key_enc), "platform_key": bool(get_settings().openai_api_key),
        "model": effective_model(cfg), "daily_limit": cfg.daily_limit, "pause_hours": cfg.pause_hours,
        "used_today": used_since(db, tid, utcnow() - timedelta(hours=24)),
        "knowledge": {"used": chunk_count(db, tid), "max": MAX_CHUNKS},
        "stats": {"answered": counts.get("answered", 0), "handoff": counts.get("handoff", 0),
                  "error": counts.get("error", 0), "tokens": int(tokens or 0)},
        "last_error": last.detail if last and last.outcome == "error" else "",
    }


def _key(db: Session, tenant_id: int) -> str:
    key = effective_key(db.get(ChatbotConfig, tenant_id))
    if not key:
        raise HTTPException(400, "Add an OpenAI API key first")
    return key


@router.get("")
def get_config(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    return config_out(db, db.get(ChatbotConfig, ctx.id) or default_config(ctx.id))


@router.put("")
def save_config(data: ConfigIn, ctx: TenantCtx = Depends(owner_ctx), db: Session = Depends(get_db)):
    cfg = db.get(ChatbotConfig, ctx.id) or default_config(ctx.id)
    if data.openai_api_key is not None:
        new = data.openai_api_key.strip()
        if new:
            try:
                list_chat_models(new)  # proves the key works before we store it
            except AIError as e:
                raise HTTPException(400, e.message)
        cfg.openai_key_enc = encrypt_secret(new) if new else ""
    for f in ("instructions", "handoff_message", "model", "daily_limit", "pause_hours"):
        v = getattr(data, f)
        if v is not None:
            setattr(cfg, f, v.strip() if isinstance(v, str) else v)
    if data.enabled is not None:
        cfg.enabled = data.enabled
    if cfg.enabled:
        problem = ""
        if not effective_key(cfg):
            problem = "Add an OpenAI API key first"
        elif not chunk_count(db, ctx.id):
            problem = "Add your website or some information first, so the bot knows what to answer"
        if problem and data.enabled:
            raise HTTPException(400, problem)
        if problem:
            cfg.enabled = False  # e.g. the key was removed
    db.add(cfg)
    audit(db, "chatbot.update", ctx.user, ctx.id, enabled=cfg.enabled, key_changed=data.openai_api_key is not None)
    db.commit()
    return config_out(db, cfg)


@router.get("/models")
def models(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    try:
        return list_chat_models(_key(db, ctx.id))
    except AIError as e:
        raise HTTPException(400, e.message)


@router.get("/sources")
def list_sources(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    return [source_out(s) for s in db.scalars(
        select(KnowledgeSource).where(KnowledgeSource.tenant_id == ctx.id).order_by(KnowledgeSource.id))]


def _read_and_index(db: Session, src: KnowledgeSource, key: str) -> dict:
    try:
        if src.kind == "website":
            pages = read_site(src.url)
            if sum(len(p.text) for p in pages) < MIN_TEXT:
                raise ReadError("Very little text was found. The site probably loads its content with JavaScript, "
                                "which can't be read here. Add the information as text instead.")
            src.url, src.title = pages[0].url[:1000], (pages[0].title or pages[0].url)[:200]
            docs = [(p.url, p.title, p.text) for p in pages]
        else:
            docs = [("", src.title, src.content)]
        index_source(db, src, docs, key)
    except (ReadError, AIError) as e:
        db.rollback()
        raise HTTPException(400, str(e))
    return source_out(src)


@router.post("/sources/website", status_code=201)
def add_website(data: WebsiteIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    src = KnowledgeSource(tenant_id=ctx.id, kind="website", title="", url=data.url.strip(), content="")
    return _read_and_index(db, src, _key(db, ctx.id))


@router.post("/sources/text", status_code=201)
def add_text(data: TextIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    src = KnowledgeSource(tenant_id=ctx.id, kind="text", title=data.title.strip(), url="", content=data.content.strip())
    return _read_and_index(db, src, _key(db, ctx.id))


def _source(db: Session, ctx: TenantCtx, source_id: int) -> KnowledgeSource:
    s = db.scalar(select(KnowledgeSource).where(KnowledgeSource.id == source_id, KnowledgeSource.tenant_id == ctx.id))
    if not s:
        raise HTTPException(404, "Source not found")
    return s


@router.put("/sources/{source_id}")
def update_text(source_id: int, data: TextIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    s = _source(db, ctx, source_id)
    if s.kind != "text":
        raise HTTPException(400, "Only text sources can be edited")
    key = _key(db, ctx.id)
    s.title, s.content = data.title.strip(), data.content.strip()
    return _read_and_index(db, s, key)


@router.post("/sources/{source_id}/refresh")
def refresh_source(source_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    return _read_and_index(db, _source(db, ctx, source_id), _key(db, ctx.id))


@router.delete("/sources/{source_id}")
def delete_source(source_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    s = _source(db, ctx, source_id)
    db.execute(delete(KnowledgeChunk).where(KnowledgeChunk.source_id == s.id))
    db.delete(s)
    db.flush()
    cfg = db.get(ChatbotConfig, ctx.id)
    if cfg and cfg.enabled and not chunk_count(db, ctx.id):
        cfg.enabled = False  # nothing left to answer from
    db.commit()
    return {"ok": True}


@router.post("/test")
def test_chat(data: TestIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    """Try the bot without sending anything on WhatsApp."""
    if data.messages[-1].role != "user":
        raise HTTPException(422, "The last message must be from the customer")
    cfg = db.get(ChatbotConfig, ctx.id) or default_config(ctx.id)
    if used_since(db, ctx.id, utcnow() - timedelta(hours=24)) >= cfg.daily_limit:
        raise HTTPException(429, "Today's AI reply limit is used up. Increase it in the bot settings.")
    try:
        a = generate(db, ctx.tenant, cfg, [m.model_dump() for m in data.messages[-10:]])
    except AIError as e:
        raise HTTPException(400, e.message)
    db.add(BotLog(tenant_id=ctx.id, outcome="test", tokens_in=a.tokens_in, tokens_out=a.tokens_out))
    db.commit()
    return {"reply": a.reply, "needs_human": a.needs_human, "sources": a.sources}
