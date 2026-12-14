"""Prepaid wallet: the platform pays Meta, the business pays the platform per message.

Templates are charged when they are sent and refunded if WhatsApp fails them or Meta reports them as
free. Replies (service messages) are charged only when Meta reports a delivered, billable one, because
every number gets a monthly free amount that only Meta can count.

Amounts are integers in thousandths of a rupee. Balance changes are single UPDATE statements, so two
workers can't both spend the same money.
"""
from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Message, MessageCharge, Wallet, WalletEntry, WalletOrder, utcnow

CATEGORIES = ("marketing", "utility", "authentication", "service")


def to_m(rupees: float) -> int:
    return round(rupees * 1000)


def rupees(m: int) -> float:
    return round(m / 1000, 3)


def active(db: Session, tenant_id: int) -> Wallet | None:
    """The wallet if this business is prepaid, else None (it pays Meta with its own card)."""
    w = db.get(Wallet, tenant_id, populate_existing=True)
    return w if w and w.enabled else None


def price(w: Wallet, category: str) -> int:
    c = (category or "").lower()
    return getattr(w, f"{c if c in CATEGORIES else 'marketing'}_m")


def rates(w: Wallet) -> dict[str, float]:
    return {c.upper(): rupees(price(w, c)) for c in CATEGORIES}


def _add(db: Session, tenant_id: int, amount_m: int, floor: int | None = None) -> bool:
    q = update(Wallet).where(Wallet.tenant_id == tenant_id)
    if floor is not None:
        q = q.where(Wallet.balance_m + amount_m >= floor)
    return db.execute(q.values(balance_m=Wallet.balance_m + amount_m),
                      execution_options={"synchronize_session": False}).rowcount == 1


def charge(db: Session, w: Wallet, items: list[tuple[int, str]]) -> set[int]:
    """Charge as many (message id, category) as the balance allows; returns the paid ids. No commit."""
    for _ in range(5):
        left = db.scalar(select(Wallet.balance_m).where(Wallet.tenant_id == w.tenant_id)) or 0
        rows, total = [], 0
        for mid, cat in items:
            p = price(w, cat)
            if total + p <= left:
                total += p
                rows.append({"message_id": mid, "tenant_id": w.tenant_id, "category": (cat or "marketing").lower(),
                             "amount_m": p, "created_at": utcnow()})
        if not rows:
            return set()
        if _add(db, w.tenant_id, -total, floor=0):
            db.execute(insert(MessageCharge), rows)
            return {r["message_id"] for r in rows}
    return set()  # someone else keeps spending; try again next round


def refund(db: Session, message_id: int) -> None:
    """Give back a message's charge. Safe to call twice. No commit."""
    row = db.execute(select(MessageCharge.tenant_id, MessageCharge.amount_m)
                     .where(MessageCharge.message_id == message_id)).first()
    if row and db.execute(delete(MessageCharge).where(MessageCharge.message_id == message_id),
                          execution_options={"synchronize_session": False}).rowcount == 1:
        _add(db, row.tenant_id, row.amount_m)


def apply_meta_pricing(db: Session, msg: Message, status: str, pricing: dict | None) -> None:
    """React to the `pricing` part of a status webhook."""
    if not pricing:
        return
    if pricing.get("billable") is False:
        refund(db, msg.id)
    elif msg.type != "template" and status in ("delivered", "read") and pricing.get("billable"):
        w = active(db, msg.tenant_id)
        if w and w.service_m and not db.get(MessageCharge, msg.id):
            try:
                with db.begin_nested():  # "delivered" and "read" can arrive at the same moment
                    db.execute(insert(MessageCharge).values(message_id=msg.id, tenant_id=msg.tenant_id,
                                                            category="service", amount_m=w.service_m, created_at=utcnow()))
                    _add(db, msg.tenant_id, -w.service_m)  # already delivered, so this may go just below zero
            except IntegrityError:
                pass


def can_reply(db: Session, tenant_id: int) -> bool:
    """Replies keep working at zero (Meta's free ones cost nothing) but stop once a paid one is unpaid."""
    w = active(db, tenant_id)
    return not w or w.balance_m >= 0


def add_money(db: Session, tenant_id: int, amount_m: int, kind: str, note: str, user_id: int | None) -> bool:
    """Credit (or debit, if negative) the wallet. False if a debit would go below zero. No commit."""
    if not _add(db, tenant_id, amount_m, floor=0 if amount_m < 0 else None):
        return False
    db.add(WalletEntry(tenant_id=tenant_id, kind=kind, amount_m=amount_m, note=note[:300], user_id=user_id))
    if amount_m > 0:  # messages waiting for money go out now
        db.execute(update(Message).where(Message.tenant_id == tenant_id, Message.status == "queued",
                                         Message.error_code == "balance").values(next_attempt_at=None),
                   execution_options={"synchronize_session": False})
    return True


def credit_order(db: Session, order_id: str, payment_id: str, amount_paise: int) -> bool:
    """Credit a paid Razorpay order once, however many times we hear about it. Commits."""
    o = db.scalar(select(WalletOrder).where(WalletOrder.order_id == order_id))
    if not o or amount_paise * 10 != o.amount_m:
        return False
    won = db.execute(update(WalletOrder).where(WalletOrder.id == o.id, WalletOrder.status == "created")
                     .values(status="paid", payment_id=payment_id),
                     execution_options={"synchronize_session": False}).rowcount == 1
    if won:
        add_money(db, o.tenant_id, o.amount_m, "online", f"Online payment {payment_id}", o.user_id)
    db.commit()
    return True


def usage(db: Session, tenant_id: int, since) -> list:
    """(created_at, category, amount_m) rows since a date, grouped per day and category."""
    day = func.date(MessageCharge.created_at)
    return db.execute(select(day, MessageCharge.category, func.count(), func.sum(MessageCharge.amount_m)).where(
        MessageCharge.tenant_id == tenant_id, MessageCharge.created_at >= since).group_by(day, MessageCharge.category)).all()


def entries(db: Session, tenant_id: int, limit: int = 50) -> list[dict]:
    return [{"id": e.id, "kind": e.kind, "amount": rupees(e.amount_m), "note": e.note, "created_at": e.created_at}
            for e in db.scalars(select(WalletEntry).where(WalletEntry.tenant_id == tenant_id)
                                .order_by(WalletEntry.id.desc()).limit(limit))]

