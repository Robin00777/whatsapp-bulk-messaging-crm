"""Serverless replacement for the always-on worker.

A scheduler (Vercel Cron on Pro, or a free service like cron-job.org) calls
GET /api/cron/send every minute with header `Authorization: Bearer <CRON_SECRET>`.
Each call sends queued messages for up to CRON_RUN_SECONDS, then returns.
"""
import hmac
import time

from fastapi import APIRouter, HTTPException, Request

from app.config import get_settings
from app.db import SessionLocal
from app.services.sender import run_once

router = APIRouter(prefix="/api/cron", tags=["cron"])


def _authorized(request: Request) -> bool:
    secret = get_settings().cron_secret
    if not secret:
        return False
    auth = request.headers.get("authorization", "")
    given = auth[7:] if auth.lower().startswith("bearer ") else request.query_params.get("key", "")
    return hmac.compare_digest(given.encode(), secret.encode())


@router.api_route("/send", methods=["GET", "POST"])
def cron_send(request: Request):
    if not _authorized(request):
        raise HTTPException(403, "Forbidden")
    s = get_settings()
    deadline = time.monotonic() + s.cron_run_seconds
    sent = rounds = 0
    while time.monotonic() < deadline:
        db = SessionLocal()
        try:
            n = run_once(db)
        finally:
            db.close()
        sent += n
        rounds += 1
        if n == 0:
            if rounds > 1 or time.monotonic() + 5 > deadline:
                break
            time.sleep(2)  # nothing due right now; one more look, then stop
    return {"attempted": sent, "rounds": rounds}
