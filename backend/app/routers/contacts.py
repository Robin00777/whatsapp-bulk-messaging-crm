import csv
import io
import json
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.deps import TenantCtx, audit, owner_ctx, require_feature, tenant_ctx
from app.models import Contact, ImportJob, Message, utcnow
from app.services.importer import (
    ImportFileError, guess_mapping, import_contacts, parse_tags, read_table, tags_from_db, tags_to_db,
)
from app.services.phone import normalize_phone

router = APIRouter(prefix="/api/contacts", tags=["contacts"])


def contact_out(c: Contact) -> dict:
    return {
        "id": c.id, "name": c.name, "phone": c.phone, "email": c.email, "tags": tags_from_db(c.tags),
        "custom_fields": c.custom_fields or {}, "opted_in": c.opted_in, "opted_out": c.opted_out,
        "consent_source": c.consent_source, "consent_at": c.consent_at, "created_at": c.created_at,
        "last_message_at": c.last_message_at,
    }


def filtered_contacts(tenant_id: int, search: str = "", tag: str = "", status: str = ""):
    q = select(Contact).where(Contact.tenant_id == tenant_id)
    if search:
        like = f"%{search.strip().lower()}%"
        q = q.where(or_(func.lower(Contact.name).like(like), Contact.phone.like(f"%{search.strip().lstrip('+')}%"),
                        func.lower(Contact.email).like(like)))
    if tag:
        q = q.where(Contact.tags.like(f"%,{tag.strip().lower()},%"))
    if status == "opted_in":
        q = q.where(Contact.opted_in.is_(True), Contact.opted_out.is_(False))
    elif status == "opted_out":
        q = q.where(Contact.opted_out.is_(True))
    elif status == "no_consent":
        q = q.where(Contact.opted_in.is_(False), Contact.opted_out.is_(False))
    return q


class ContactIn(BaseModel):
    name: str = ""
    phone: str
    email: EmailStr | None = None
    tags: list[str] = []
    custom_fields: dict[str, str] = {}
    opted_in: bool = False
    consent_source: str = ""


class ContactPatch(BaseModel):
    name: str | None = None
    email: EmailStr | Literal[""] | None = None  # "" clears it
    tags: list[str] | None = None
    custom_fields: dict[str, str] | None = None
    opted_in: bool | None = None
    opted_out: bool | None = None
    consent_source: str | None = None


class BulkAction(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200_000)
    action: str = Field(pattern="^(delete|add_tag|remove_tag|opt_out|opt_in)$")
    tag: str = ""


@router.get("")
def list_contacts(search: str = "", tag: str = "", status: str = "", page: int = Query(1, ge=1),
                  page_size: int = Query(50, ge=1, le=500), ctx: TenantCtx = Depends(tenant_ctx),
                  db: Session = Depends(get_db)):
    q = filtered_contacts(ctx.id, search, tag, status)
    total = db.scalar(select(func.count()).select_from(q.subquery()))
    rows = db.scalars(q.order_by(Contact.id.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return {"total": total, "page": page, "page_size": page_size, "items": [contact_out(c) for c in rows]}


@router.get("/ids")
def list_contact_ids(search: str = "", tag: str = "", status: str = "", ctx: TenantCtx = Depends(tenant_ctx),
                     db: Session = Depends(get_db)):
    """All ids matching a filter (for 'select all' in the UI)."""
    q = filtered_contacts(ctx.id, search, tag, status).with_only_columns(Contact.id)
    return {"ids": list(db.scalars(q))}


@router.get("/tags")
def list_tags(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    counts: dict[str, int] = {}
    for t in db.scalars(select(Contact.tags).where(Contact.tenant_id == ctx.id, Contact.tags != "")):
        for tag in tags_from_db(t):
            counts[tag] = counts.get(tag, 0) + 1
    return [{"tag": k, "count": v} for k, v in sorted(counts.items())]


@router.get("/fields")
def list_custom_fields(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    keys: set[str] = set()
    for cf in db.scalars(select(Contact.custom_fields).where(Contact.tenant_id == ctx.id).limit(2000)):
        keys.update((cf or {}).keys())
    return sorted(keys)


@router.post("", status_code=201)
def create_contact(data: ContactIn, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    phone = normalize_phone(data.phone, ctx.tenant.default_country_code)
    if not phone:
        raise HTTPException(422, "Invalid phone number")
    c = Contact(tenant_id=ctx.id, name=data.name.strip(), phone=phone, email=data.email or "",
                tags=tags_to_db(parse_tags(data.tags)), custom_fields=data.custom_fields, opted_in=data.opted_in,
                consent_source=data.consent_source if data.opted_in else "",
                consent_at=utcnow() if data.opted_in else None)
    db.add(c)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A contact with this phone number already exists")
    return contact_out(c)


def _get(db: Session, ctx: TenantCtx, contact_id: int) -> Contact:
    c = db.scalar(select(Contact).where(Contact.id == contact_id, Contact.tenant_id == ctx.id))
    if not c:
        raise HTTPException(404, "Contact not found")
    return c


@router.get("/{contact_id}")
def get_contact(contact_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    return contact_out(_get(db, ctx, contact_id))


@router.patch("/{contact_id}")
def update_contact(contact_id: int, data: ContactPatch, ctx: TenantCtx = Depends(tenant_ctx),
                   db: Session = Depends(get_db)):
    c = _get(db, ctx, contact_id)
    now = utcnow()
    if data.name is not None:
        c.name = data.name.strip()
    if data.email is not None:
        c.email = data.email
    if data.tags is not None:
        c.tags = tags_to_db(parse_tags(data.tags))
    if data.custom_fields is not None:
        c.custom_fields = data.custom_fields
    if data.opted_out is not None:
        c.opted_out = data.opted_out
        c.opted_out_at = now if data.opted_out else None
        if data.opted_out:
            c.opted_in = False
    if data.opted_in is not None and not c.opted_out:
        if data.opted_in and not c.opted_in:
            c.consent_at = now
            c.consent_source = data.consent_source or "manual"
        c.opted_in = data.opted_in
    db.commit()
    return contact_out(c)


@router.delete("/{contact_id}")
def delete_contact(contact_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    c = _get(db, ctx, contact_id)
    db.execute(delete(Message).where(Message.contact_id == c.id, Message.tenant_id == ctx.id))
    db.delete(c)
    audit(db, "contact.delete", ctx.user, ctx.id, phone=c.phone)
    db.commit()
    return {"ok": True}


@router.post("/bulk")
def bulk_action(data: BulkAction, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    affected = 0
    now = utcnow()
    tag = data.tag.strip().lower()
    for i in range(0, len(data.ids), 1000):
        chunk = data.ids[i:i + 1000]
        rows = db.scalars(select(Contact).where(Contact.tenant_id == ctx.id, Contact.id.in_(chunk))).all()
        for c in rows:
            if data.action == "delete":
                db.execute(delete(Message).where(Message.contact_id == c.id))
                db.delete(c)
            elif data.action == "add_tag" and tag:
                c.tags = tags_to_db(parse_tags(tags_from_db(c.tags) + [tag]))
            elif data.action == "remove_tag":
                c.tags = tags_to_db([t for t in tags_from_db(c.tags) if t != tag])
            elif data.action == "opt_out":
                c.opted_out, c.opted_in, c.opted_out_at = True, False, now
            elif data.action == "opt_in" and not c.opted_out and not c.opted_in:
                c.opted_in, c.consent_at, c.consent_source = True, now, "manual (bulk)"
            affected += 1
    if data.action == "delete":
        audit(db, "contact.bulk_delete", ctx.user, ctx.id, count=affected)
    db.commit()
    return {"affected": affected}


@router.get("/export/csv", dependencies=[Depends(require_feature("export"))])
def export_contacts(search: str = "", tag: str = "", status: str = "", ctx: TenantCtx = Depends(owner_ctx),
                    db: Session = Depends(get_db)):
    rows = db.scalars(filtered_contacts(ctx.id, search, tag, status).order_by(Contact.id)).all()
    keys = sorted({k for c in rows for k in (c.custom_fields or {})})
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["name", "phone", "email", "tags", "opted_in", "opted_out", "consent_source", "consent_at", *keys])
    for c in rows:
        w.writerow([c.name, "+" + c.phone, c.email, ";".join(tags_from_db(c.tags)), c.opted_in, c.opted_out,
                    c.consent_source, c.consent_at.isoformat() if c.consent_at else "",
                    *[(c.custom_fields or {}).get(k, "") for k in keys]])
    audit(db, "contact.export", ctx.user, ctx.id, count=len(rows))
    db.commit()
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=contacts.csv"})


# ---------------------------------------------------------------- import
async def _read_upload(file: UploadFile) -> bytes:
    limit = get_settings().max_upload_mb * 1024 * 1024
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(413, f"File too large (max {get_settings().max_upload_mb} MB)")
    return content


@router.post("/import/preview", dependencies=[Depends(require_feature("import"))])
async def import_preview(file: UploadFile = File(...), ctx: TenantCtx = Depends(tenant_ctx)):
    try:
        headers, rows = read_table(file.filename or "", await _read_upload(file))
    except ImportFileError as e:
        raise HTTPException(422, str(e))
    cc = ctx.tenant.default_country_code
    mapping = guess_mapping(headers)
    sample = rows[:10]
    return {"headers": headers, "total_rows": len(rows), "sample": sample, "suggested_mapping": mapping,
            "sample_phones": [normalize_phone(r[headers.index(mapping["phone"])], cc) if mapping["phone"] else None
                              for r in sample]}


@router.post("/import", dependencies=[Depends(require_feature("import"))])
async def import_file(file: UploadFile = File(...), mapping: str = Form(...), tags: str = Form(""),
                      mark_opted_in: bool = Form(False), consent_source: str = Form(""),
                      update_existing: bool = Form(True), ctx: TenantCtx = Depends(tenant_ctx),
                      db: Session = Depends(get_db)):
    try:
        mapping_d = json.loads(mapping)
        if not isinstance(mapping_d, dict):
            raise ValueError
    except ValueError:
        raise HTTPException(422, "mapping must be a JSON object")
    if mark_opted_in and not consent_source.strip():
        raise HTTPException(422, "Tell us where these customers gave consent (consent source)")
    try:
        headers, rows = read_table(file.filename or "", await _read_upload(file))
        stats = import_contacts(db, ctx.id, ctx.tenant.default_country_code, headers, rows, mapping_d,
                                parse_tags(tags), mark_opted_in, consent_source.strip(), update_existing)
    except ImportFileError as e:
        db.rollback()
        raise HTTPException(422, str(e))
    job = ImportJob(tenant_id=ctx.id, user_id=ctx.user.id, filename=(file.filename or "")[:255], **stats)
    db.add(job)
    db.commit()
    return {"id": job.id, **stats}


@router.get("/import/history", dependencies=[Depends(require_feature("import"))])
def import_history(ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    jobs = db.scalars(select(ImportJob).where(ImportJob.tenant_id == ctx.id).order_by(ImportJob.id.desc()).limit(100))
    return [{"id": j.id, "filename": j.filename, "total_rows": j.total_rows, "imported": j.imported,
             "updated": j.updated, "duplicates": j.duplicates, "invalid": j.invalid, "created_at": j.created_at}
            for j in jobs]
