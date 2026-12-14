"""Template header images: stored by us, uploaded to Meta on demand.

Everywhere a header link can be given, "media:<id>" means one of our stored images.
"""
import copy
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import MediaFile, Template, TemplateMedia, WhatsAppAccount, utcnow
from app.services.meta import MetaClient

PREFIX = "media:"
MAX_BYTES = 4 * 1024 * 1024  # Meta allows 5 MB; Vercel stops requests above 4.5 MB
META_KEEPS = timedelta(days=25)  # Meta deletes uploads after 30 days


def image_type(data: bytes) -> str | None:
    """Real type from the file's first bytes (the name and browser type can lie)."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    return None


def find(db: Session, tenant_id: int, ref: str) -> MediaFile | None:
    raw = ref[len(PREFIX):] if ref.startswith(PREFIX) else ""
    if not (raw.isascii() and raw.isdigit() and len(raw) < 10):
        return None
    return db.scalar(select(MediaFile).where(MediaFile.id == int(raw), MediaFile.tenant_id == tenant_id))


def template_default(db: Session, template_id: int) -> str:
    mid = db.scalar(select(TemplateMedia.media_id).where(TemplateMedia.template_id == template_id))
    return f"{PREFIX}{mid}" if mid else ""


def header_for(db: Session, t: Template, given: str) -> str:
    """The header file to use: what the user chose, else the image the template was made with."""
    ref = given.strip() or template_default(db, t.id)
    if ref.startswith(PREFIX) and not find(db, t.tenant_id, ref):
        raise ValueError("Image not found. Upload it again.")
    return ref


def resolve(db: Session, client: MetaClient, acc: WhatsAppAccount, payload: dict) -> dict:
    """Replace "media:<id>" in a message payload with a Meta media id, uploading if needed. May commit."""
    out = payload
    for i, comp in enumerate(payload.get("components", [])):
        for j, p in enumerate(comp.get("parameters", [])):
            ref = (p.get("image") or {}).get("id", "")
            if not ref.startswith(PREFIX):
                continue
            f = find(db, acc.tenant_id, ref)
            if not f:
                raise ValueError("The template image was deleted")
            fresh = (f.meta_media_id and f.meta_phone_id == acc.phone_number_id and f.meta_uploaded_at
                     and utcnow() - f.meta_uploaded_at < META_KEEPS)
            if not fresh:
                f.meta_media_id = client.upload_media(f.data, f.mime, f.filename or "image")
                f.meta_phone_id, f.meta_uploaded_at = acc.phone_number_id, utcnow()
                db.commit()
            out = copy.deepcopy(out)
            out["components"][i]["parameters"][j]["image"]["id"] = f.meta_media_id
    return out
