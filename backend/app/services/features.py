"""Which modules a business can use. The super admin turns them on/off per business."""
from sqlalchemy.orm import Session

from app.models import TenantFeatures

# key -> (label, default). Dashboard, contacts, templates and settings are always available.
FEATURES: dict[str, tuple[str, bool]] = {
    "inbox": ("Inbox", True),
    "campaigns": ("Campaigns", True),
    "import": ("Contact import", True),
    "export": ("Contact export", True),
    "automation": ("Keyword auto-replies", True),
    "billing": ("Billing & spend", True),
    "team": ("Team members", True),
    "chatbot": ("AI chatbot", False),  # costs money per reply, so it is opt-in
}


def resolve(overrides: dict | None) -> dict[str, bool]:
    o = overrides or {}
    return {k: bool(o.get(k, default)) for k, (_, default) in FEATURES.items()}


def tenant_features(db: Session, tenant_id: int) -> dict[str, bool]:
    row = db.get(TenantFeatures, tenant_id)
    return resolve(row.overrides if row else None)
