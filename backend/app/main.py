import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from app.config import get_settings
from app.db import SessionLocal
from app.models import User
from app.routers import admin, auth, billing, campaigns, chatbot, contacts, cron, dashboard, inbox, media, team, wallet, webhook, whatsapp
from app.security import hash_password
from app.services.sender import worker_loop

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("app")


def ensure_super_admin() -> None:
    s = get_settings()
    if not (s.superadmin_email and s.superadmin_password):
        return
    db = SessionLocal()
    try:
        if not db.scalar(select(User).where(User.role == "super_admin")):
            db.add(User(email=s.superadmin_email.lower(), name="Super Admin", role="super_admin",
                        password_hash=hash_password(s.superadmin_password)))
            db.commit()
            log.info("created super admin %s", s.superadmin_email)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    s = get_settings()
    if s.environment == "production" and (s.secret_key.startswith("change-me") or not s.encryption_key):
        raise RuntimeError("Set SECRET_KEY and ENCRYPTION_KEY before running in production")
    ensure_super_admin()
    stop = threading.Event()
    if s.run_worker_in_api and not s.is_serverless:
        threading.Thread(target=worker_loop, args=(SessionLocal, stop), daemon=True, name="send-worker").start()
    yield
    stop.set()


app = FastAPI(title="WhatsApp SaaS API", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in get_settings().cors_origins.split(",") if o.strip()],
                   allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

for r in (auth, admin, contacts, whatsapp, campaigns, inbox, dashboard, team, webhook, cron, billing,
          chatbot, media, wallet):
    app.include_router(r.router)


@app.get("/api/health")
def health():
    return {"ok": True}
