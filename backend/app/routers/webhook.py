"""Single platform webhook for all businesses. The business is found by phone_number_id."""
import json
import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.services.webhooks import process_payload, verify_signature

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])
log = logging.getLogger("webhooks")


@router.get("/whatsapp", response_class=PlainTextResponse)
def verify(mode: str = Query("", alias="hub.mode"), token: str = Query("", alias="hub.verify_token"),
           challenge: str = Query("", alias="hub.challenge")):
    s = get_settings()
    if mode == "subscribe" and s.meta_verify_token and token == s.meta_verify_token:
        return challenge
    raise HTTPException(403, "Verification failed")


@router.post("/whatsapp")
async def receive(request: Request, db: Session = Depends(get_db)):
    body = await request.body()
    if not verify_signature(get_settings().meta_app_secret, body, request.headers.get("x-hub-signature-256")):
        raise HTTPException(403, "Invalid signature")
    try:
        payload = json.loads(body)
    except ValueError:
        raise HTTPException(400, "Invalid JSON")
    try:
        # off the event loop: this does database, Meta and OpenAI calls
        await run_in_threadpool(process_payload, db, payload)
    except Exception:  # Always 200 after a valid signature, or Meta keeps retrying the batch
        log.exception("webhook processing failed")
        db.rollback()
    return {"ok": True}
