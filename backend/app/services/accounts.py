import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import WhatsAppAccount, utcnow
from app.security import decrypt_secret
from app.services.meta import MetaClient

def daily_limit(account: WhatsAppAccount) -> int | None:
    """New customers Meta lets this business message per rolling 24h (TIER_250, TIER_2K, ...).

    None = unlimited. Anything unknown counts as the safe 250.
    """
    tier = (account.messaging_limit_tier or "").upper()
    if "UNLIMITED" in tier:
        return None
    m = re.fullmatch(r"TIER_(\d+)(K?)", tier)
    return int(m.group(1)) * (1000 if m.group(2) else 1) if m else 250


def apply_phone_info(account: WhatsAppAccount, info: dict) -> None:
    account.display_phone_number = info.get("display_phone_number", "") or ""
    account.verified_name = info.get("verified_name", "") or ""
    account.quality_rating = info.get("quality_rating", "") or ""
    account.messaging_limit_tier = (info.get("whatsapp_business_manager_messaging_limit")
                                    or info.get("messaging_limit_tier") or "")
    account.last_checked_at = utcnow()


def get_account(db: Session, tenant_id: int) -> WhatsAppAccount | None:
    return db.scalar(select(WhatsAppAccount).where(WhatsAppAccount.tenant_id == tenant_id))


def client_for(account: WhatsAppAccount) -> MetaClient:
    return MetaClient(access_token=decrypt_secret(account.access_token_enc),
                      phone_number_id=account.phone_number_id, waba_id=account.waba_id)
