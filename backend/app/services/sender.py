"""Campaign send engine.

Queue = rows in `messages` with status 'queued'. A worker loop calls `run_once()`:
  1. Starts scheduled campaigns whose time has come.
  2. Claims due queued messages (conditional UPDATE queued->sending, so two workers
     can never send the same row; a row is sent at most once).
  3. Sends one message per API call, respecting per-tenant per-second rate and the
     Meta 24h unique-recipient tier limit.
  4. Retries temporary failures with exponential backoff; permanent failures stop.
  5. Marks campaigns completed when nothing is left.
"""
import logging
import time
from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Campaign, Contact, Message, Template, WhatsAppAccount, utcnow
from app.services.accounts import client_for, daily_limit
from app.services.meta import MetaClient, MetaError
from app.services.templating import TemplateError, build_components

log = logging.getLogger("sender")


class RateLimiter:
    """Simple per-key token bucket (per worker process)."""

    def __init__(self):
        self._tokens: dict[int, float] = defaultdict(float)
        self._last: dict[int, float] = {}

    def wait(self, key: int, rate: int) -> None:
        rate = max(1, rate)
        now = time.monotonic()
        last = self._last.get(key, now - 1)
        self._tokens[key] = min(rate, self._tokens[key] + (now - last) * rate)
        self._last[key] = now
        if self._tokens[key] < 1:
            time.sleep((1 - self._tokens[key]) / rate)
            self._tokens[key] = 1
            self._last[key] = time.monotonic()
        self._tokens[key] -= 1


_limiter = RateLimiter()
STALE_SENDING_AFTER = timedelta(minutes=10)


def backoff(attempt: int) -> timedelta:
    return timedelta(seconds=min(30 * (2 ** (attempt - 1)), 3600))


def start_due_campaigns(db: Session, now: datetime) -> None:
    due = db.scalars(select(Campaign).where(Campaign.status == "scheduled", Campaign.scheduled_at <= now)).all()
    for c in due:
        c.status = "running"
        c.started_at = now
    if due:
        db.commit()


def recover_stale(db: Session, now: datetime) -> None:
    """Rows stuck in 'sending' (worker crashed mid-call). We cannot know whether Meta
    accepted them, so mark failed instead of risking a duplicate send."""
    db.execute(update(Message).where(Message.status == "sending", Message.next_attempt_at < now - STALE_SENDING_AFTER)
               .values(status="failed", error_code="interrupted", failed_at=now,
                       error_message="Worker stopped while sending; not retried to avoid duplicates"))
    db.commit()


def finish_campaigns(db: Session, now: datetime) -> None:
    running = db.scalars(select(Campaign).where(Campaign.status == "running")).all()
    for c in running:
        left = db.scalar(select(func.count()).select_from(Message).where(
            Message.campaign_id == c.id, Message.status.in_(("queued", "sending"))))
        if not left:
            c.status = "completed"
            c.completed_at = now
    db.commit()


def recipients_last_24h(db: Session, tenant_id: int, now: datetime) -> int:
    """Unique contacts that got a business-initiated (template) message in the last 24h."""
    return db.scalar(select(func.count(func.distinct(Message.contact_id))).where(
        Message.tenant_id == tenant_id, Message.direction == "out", Message.type == "template",
        Message.sent_at >= now - timedelta(hours=24))) or 0


def deliver(db: Session, msg: Message, client: MetaClient) -> None:
    """Send one claimed message (status 'sending') and record the outcome."""
    s = get_settings()
    contact = db.get(Contact, msg.contact_id)
    now = utcnow()
    try:
        if contact is None:
            raise TemplateError("Contact was deleted")
        if msg.type == "template":
            if contact.opted_out:
                raise TemplateError("Contact opted out")
            p = msg.payload
            wa_id = client.send_template(contact.phone, p["name"], p["language"], p.get("components", []))
        else:
            wa_id = client.send_text(contact.phone, msg.body)
        msg.status, msg.wa_message_id, msg.sent_at = "sent", wa_id, now
        msg.error_code = msg.error_message = ""
        contact.last_message_at = now
    except TemplateError as e:
        msg.status, msg.error_code, msg.error_message, msg.failed_at = "failed", "invalid", str(e)[:1000], now
    except MetaError as e:
        msg.attempts += 1
        msg.error_code, msg.error_message = str(e.code or e.http_status or "network"), e.message[:1000]
        if e.retryable and msg.attempts < s.max_send_attempts:
            msg.status, msg.next_attempt_at = "queued", now + backoff(msg.attempts)
        else:
            msg.status, msg.failed_at = "failed", now
    db.commit()


def claim(db: Session, msg_id: int, now: datetime) -> bool:
    res = db.execute(update(Message).where(Message.id == msg_id, Message.status == "queued")
                     .values(status="sending", next_attempt_at=now))
    db.commit()
    return res.rowcount == 1


def run_once(db: Session) -> int:
    """Process one batch. Returns number of messages attempted."""
    s = get_settings()
    now = utcnow()
    start_due_campaigns(db, now)
    recover_stale(db, now)

    rows = db.execute(
        select(Message.id, Message.tenant_id, Message.type)
        .outerjoin(Campaign, Campaign.id == Message.campaign_id)
        .where(Message.status == "queued", Message.direction == "out",
               or_(Message.next_attempt_at.is_(None), Message.next_attempt_at <= now),
               or_(Message.campaign_id.is_(None), Campaign.status == "running"))
        .order_by(Message.next_attempt_at.is_(None).desc(), Message.id)
        .limit(s.worker_batch_size)
    ).all()

    accounts: dict[int, tuple[WhatsAppAccount | None, MetaClient | None]] = {}
    budget: dict[int, int | None] = {}
    attempted = 0
    for msg_id, tenant_id, mtype in rows:
        if tenant_id not in accounts:
            acc = db.scalar(select(WhatsAppAccount).where(WhatsAppAccount.tenant_id == tenant_id))
            try:
                accounts[tenant_id] = (acc, client_for(acc) if acc else None)
            except RuntimeError as e:
                log.error("tenant %s: %s", tenant_id, e)
                accounts[tenant_id] = (acc, None)
            limit = daily_limit(acc) if acc else 0
            budget[tenant_id] = None if limit is None else limit - recipients_last_24h(db, tenant_id, now)
        acc, client = accounts[tenant_id]
        if client is None:
            db.execute(update(Message).where(Message.id == msg_id, Message.status == "queued").values(
                status="failed", failed_at=now, error_code="no_account",
                error_message="WhatsApp is not connected for this business"))
            db.commit()
            continue
        if mtype == "template" and budget[tenant_id] is not None and budget[tenant_id] <= 0:
            # Tier limit reached: try again in an hour (does not count as an attempt).
            db.execute(update(Message).where(Message.id == msg_id, Message.status == "queued")
                       .values(next_attempt_at=now + timedelta(hours=1), error_code="tier_limit",
                               error_message="Waiting: daily WhatsApp messaging limit reached"))
            db.commit()
            continue
        if not claim(db, msg_id, now):
            continue
        _limiter.wait(tenant_id, acc.rate_per_second)
        msg = db.get(Message, msg_id)
        db.refresh(msg)
        deliver(db, msg, client)
        attempted += 1
        if mtype == "template" and budget[tenant_id] is not None and msg.status == "sent":
            budget[tenant_id] -= 1

    finish_campaigns(db, now)
    return attempted


def worker_loop(session_factory, stop_event=None) -> None:
    s = get_settings()
    log.info("send worker started")
    while not (stop_event and stop_event.is_set()):
        db = session_factory()
        try:
            n = run_once(db)
        except Exception:  # keep the worker alive
            log.exception("worker batch failed")
            db.rollback()
            n = 0
        finally:
            db.close()
        if n == 0:
            time.sleep(s.worker_poll_seconds)


def queue_campaign_messages(db: Session, campaign: Campaign, template: Template, contacts: list[Contact]) -> int:
    """Create one queued Message per contact with the fully-built payload."""
    now = utcnow()
    count = 0
    for c in contacts:
        try:
            comps, text = build_components(template, campaign.variable_mapping, c, campaign.header_media_url)
            status, err = "queued", ""
        except TemplateError as e:
            comps, text, status, err = [], "", "failed", str(e)
        db.add(Message(
            tenant_id=campaign.tenant_id, contact_id=c.id, campaign_id=campaign.id, direction="out",
            type="template", body=text, status=status, error_message=err,
            error_code="invalid" if err else "", failed_at=now if err else None,
            payload={"name": template.name, "language": template.language, "components": comps},
        ))
        count += 1
    return count


def cancel_campaign_messages(db: Session, campaign_id: int) -> None:
    db.execute(update(Message).where(and_(Message.campaign_id == campaign_id, Message.status == "queued"))
               .values(status="cancelled"))


def send_now(db: Session, msg: Message, account: WhatsAppAccount) -> Message:
    """Send an inbox message immediately (not via the queue)."""
    msg.status = "sending"
    msg.next_attempt_at = utcnow()
    db.add(msg)
    db.commit()
    deliver(db, msg, client_for(account))  # a retryable failure stays queued for the worker
    return msg
