from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import WhatsAppAccount
from app.security import decrypt_secret
from app.services.meta import MetaClient

# Unique-recipient caps per rolling 24h for Meta messaging limit tiers.
TIER_LIMITS = {
    "TIER_50": 50,
    "TIER_250": 250,
    "TIER_1K": 1_000,
    "TIER_2K": 2_000,
    "TIER_10K": 10_000,
    "TIER_100K": 100_000,
    "TIER_UNLIMITED": None,
}


def daily_limit(account: WhatsAppAccount) -> int | None:
    """None = unknown/unlimited. Unknown tiers default to the safe 250."""
    tier = (account.messaging_limit_tier or "").upper()
    if not tier:
        return 250
    return TIER_LIMITS.get(tier, 250)


def get_account(db: Session, tenant_id: int) -> WhatsAppAccount | None:
    return db.scalar(select(WhatsAppAccount).where(WhatsAppAccount.tenant_id == tenant_id))


def client_for(account: WhatsAppAccount) -> MetaClient:
    return MetaClient(access_token=decrypt_secret(account.access_token_enc),
                      phone_number_id=account.phone_number_id, waba_id=account.waba_id)
