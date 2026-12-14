"""Images for template headers."""
from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import TenantCtx, tenant_ctx
from app.models import MediaFile
from app.services import media

router = APIRouter(prefix="/api/media", tags=["media"])


@router.post("", status_code=201)
def upload(file: UploadFile = File(...), ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    data = file.file.read(media.MAX_BYTES + 1)
    if len(data) > media.MAX_BYTES:
        raise HTTPException(413, "Image is too large (max 4 MB)")
    mime = media.image_type(data)
    if not mime:
        raise HTTPException(422, "Use a JPG or PNG image")
    f = MediaFile(tenant_id=ctx.id, filename=(file.filename or "image")[-255:], mime=mime, data=data)
    db.add(f)
    db.commit()
    return {"id": f.id, "ref": f"{media.PREFIX}{f.id}", "url": f"/api/media/{f.id}"}


@router.get("/{media_id}")
def view(media_id: int, ctx: TenantCtx = Depends(tenant_ctx), db: Session = Depends(get_db)):
    f = media.find(db, ctx.id, f"{media.PREFIX}{media_id}")
    if not f:
        raise HTTPException(404, "Image not found")
    return Response(f.data, media_type=f.mime, headers={"Cache-Control": "private, max-age=86400",
                                                        "X-Content-Type-Options": "nosniff"})
