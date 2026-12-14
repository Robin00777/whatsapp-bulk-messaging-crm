"""Campaign send engine.

Queue = rows in `messages` with status 'queued'. A worker loop calls `run_once()`:
  1. Starts scheduled campaigns whose time has come.
  2. Claims due queued messages (conditional UPDATE queued->sending, so two workers
     can never send the same row) and charges prepaid businesses for them.
  3. Sends one message per API call, several calls at a time, respecting the per-tenant
     per-second rate and the Meta 24h unique-recipient limit.
  4. Retries temporary failures with exponential backoff; permanent failures stop.
  5. Marks campaigns completed when nothing is left.
"""
import logging
import time
from collections import defaultdict
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from datetime import datetime, timedelta

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Campaign, Contact, Message, Template, WhatsAppAccount, utcnow
from app.services import media, wallet
from app.services.accounts import apply_phone_info, client_for, daily_limit
from app.services.billing import over_budget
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
LIMIT_RECHECK = timedelta(hours=6)
MAX_PARALLEL = 30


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
    ids = db.scalars(update(Message).where(Message.status == "sending", Message.next_attempt_at < now - STALE_SENDING_AFTER)
                     .values(status="failed", error_code="interrupted", failed_at=now,
                             error_message="Worker stopped while sending; not retried to avoid duplicates")
                     .returning(Message.id), execution_options={"synchronize_session": False}).all()
    for i in ids:
        wallet.refund(db, i)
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


class LowBalance(Exception):
    """The prepaid balance can't pay for this message."""


Outcome = tuple[str, Exception | None]  # (WhatsApp message id, error)


def _call(client: MetaClient, to: str, mtype: str, body: str, payload: dict) -> Outcome:
    """The network part of sending. Runs in threads: must not touch the database."""
    try:
        if mtype == "template":
            return client.send_template(to, payload["name"], payload["language"], payload.get("components", [])), None
        return client.send_text(to, body), None
    except Exception as e:  # noqa: BLE001 - recorded on the message
        return "", e


def _problem(msg: Message, contact: Contact | None) -> TemplateError | None:
    if contact is None:
        return TemplateError("Contact was deleted")
    if msg.type == "template" and contact.opted_out:
        return TemplateError("Contact opted out")
    return None


def _record(db: Session, msg: Message, contact: Contact | None, outcome: Outcome) -> None:
    """Store the result of a send attempt. No commit."""
    wa_id, err = outcome
    now = utcnow()
    if err is None:
        msg.status, msg.wa_message_id, msg.sent_at = "sent", wa_id, now
        msg.error_code = msg.error_message = ""
        contact.last_message_at = now
        return
    wallet.refund(db, msg.id)  # charged again if it is retried
    if isinstance(err, MetaError):
        msg.attempts += 1
        msg.error_code, msg.error_message = str(err.code or err.http_status or "network"), err.message[:1000]
        if err.retryable and msg.attempts < get_settings().max_send_attempts:
            msg.status, msg.next_attempt_at = "queued", now + backoff(msg.attempts)
            return
    else:
        if not isinstance(err, ValueError):
            log.error("message %s: unexpected error", msg.id, exc_info=err)
        msg.error_code, msg.error_message = "invalid", str(err)[:1000]
    msg.status, msg.failed_at = "failed", now


def _wait(db: Session, tenant_id: int, now: datetime, code: str, text: str, campaigns_only: bool = False) -> None:
    """Put all of a business's due template messages on hold for an hour (not counted as an attempt)."""
    q = update(Message).where(
        Message.tenant_id == tenant_id, Message.status == "queued", Message.direction == "out",
        Message.type == "template", or_(Message.next_attempt_at.is_(None), Message.next_attempt_at <= now))
    if campaigns_only:
        q = q.where(Message.campaign_id.is_not(None))
    db.execute(q.values(next_attempt_at=now + timedelta(hours=1), error_code=code, error_message=text),
               execution_options={"synchronize_session": False})
    db.commit()


def _refresh_limit(db: Session, acc: WhatsAppAccount, client: MetaClient, now: datetime) -> None:
    """Meta raises limits on its own; re-read it now and then so campaigns speed up without anyone pressing Refresh."""
    if acc.last_checked_at and now - acc.last_checked_at > LIMIT_RECHECK:
        try:
            apply_phone_info(acc, client.phone_info())
        except MetaError as e:
            acc.last_checked_at = now
            log.warning("tenant %s: could not refresh limit: %s", acc.tenant_id, e.message)
        db.commit()


def _send_group(db: Session, tenant_id: int, rows: list, now: datetime) -> int:
    """Send one business's share of the batch. Returns the number of messages attempted."""
    acc = db.scalar(select(WhatsAppAccount).where(WhatsAppAccount.tenant_id == tenant_id))
    try:
        client = client_for(acc) if acc else None
    except RuntimeError as e:
        log.error("tenant %s: %s", tenant_id, e)
        client = None
    if client is None:
        db.execute(update(Message).where(Message.id.in_([r.id for r in rows]), Message.status == "queued").values(
            status="failed", failed_at=now, error_code="no_account",
            error_message="WhatsApp is not connected for this business"), execution_options={"synchronize_session": False})
        db.commit()
        return 0
    _refresh_limit(db, acc, client, now)
    prepaid = wallet.active(db, tenant_id)

    if not prepaid and any(r.campaign_id for r in rows) and over_budget(db, acc, client):
        _wait(db, tenant_id, now, "budget", "Waiting: monthly WhatsApp budget reached", campaigns_only=True)
        rows = [r for r in rows if r.campaign_id is None]

    templates = [r for r in rows if r.type == "template"]
    limit = daily_limit(acc)
    room = None if limit is None else max(0, limit - recipients_last_24h(db, tenant_id, now))
    allowed = {r.id for r in (templates if room is None else templates[:room])}
    ids = [r.id for r in rows if r.type != "template" or r.id in allowed]
    ids = ids[:max(10, acc.rate_per_second * 10)]  # about 10 s of sending, so serverless runs are never cut off

    claimed = set(db.scalars(update(Message).where(Message.id.in_(ids or [-1]), Message.status == "queued")
                             .values(status="sending", next_attempt_at=now).returning(Message.id),
                             execution_options={"synchronize_session": False}))
    pairs = db.execute(select(Message, Contact).outerjoin(Contact, Contact.id == Message.contact_id)
                       .where(Message.id.in_(claimed or {-1})).order_by(Message.id),
                       execution_options={"populate_existing": True}).all()
    ready, unpaid = [], set()
    for msg, contact in pairs:
        bad = _problem(msg, contact)
        if bad:
            _record(db, msg, contact, ("", bad))
        else:
            ready.append((msg, contact))
    if prepaid:
        paying = [(m.id, (m.payload or {}).get("category", "")) for m, _ in ready if m.type == "template"]
        unpaid = {i for i, _ in paying} - wallet.charge(db, prepaid, paying)
        for m, _ in ready:
            if m.id in unpaid:
                m.status, m.next_attempt_at = "queued", None
        ready = [(m, c) for m, c in ready if m.id not in unpaid]
    db.commit()  # claimed and paid before anything leaves
    if unpaid:
        _wait(db, tenant_id, now, "balance", "Waiting: not enough balance")
    if room is not None and len(templates) > room:
        _wait(db, tenant_id, now, "tier_limit", "Waiting: daily WhatsApp messaging limit reached")

    jobs = {}
    saved = time.monotonic()

    def save(futures) -> None:
        nonlocal saved
        for f in futures:
            _record(db, *jobs.pop(f), f.result())
        db.commit()
        saved = time.monotonic()

    with ThreadPoolExecutor(max_workers=MAX_PARALLEL) as pool:
        for msg, contact in ready:
            try:
                payload = media.resolve(db, client, acc, msg.payload or {}) if msg.type == "template" else {}
            except (MetaError, ValueError) as e:
                _record(db, msg, contact, ("", e))
                continue
            _limiter.wait(tenant_id, acc.rate_per_second)
            jobs[pool.submit(_call, client, contact.phone, msg.type, msg.body, payload)] = (msg, contact)
            if time.monotonic() - saved > 0.3:  # save quickly: delivery webhooks look messages up by their new id
                save([f for f in jobs if f.done()])
        while jobs:
            save(wait(jobs, return_when=FIRST_COMPLETED).done)
    db.commit()
    return len(pairs)


def run_once(db: Session) -> int:
    """Process one batch. Returns number of messages attempted."""
    now = utcnow()
    start_due_campaigns(db, now)
    recover_stale(db, now)

    rows = db.execute(
        select(Message.id, Message.tenant_id, Message.type, Message.campaign_id)
        .outerjoin(Campaign, Campaign.id == Message.campaign_id)
        .where(Message.status == "queued", Message.direction == "out",
               or_(Message.next_attempt_at.is_(None), Message.next_attempt_at <= now),
               or_(Message.campaign_id.is_(None), Campaign.status == "running"))
        .order_by(Message.next_attempt_at.is_(None).desc(), Message.id)
        .limit(get_settings().worker_batch_size)
    ).all()
    groups: dict[int, list] = defaultdict(list)
    for r in rows:
        groups[r.tenant_id].append(r)
    attempted = sum(_send_group(db, tenant_id, group, now) for tenant_id, group in groups.items())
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
            payload={"name": template.name, "language": template.language, "components": comps,
                     "category": template.category},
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
    db.flush()
    prepaid = wallet.active(db, msg.tenant_id) if msg.type == "template" else None
    if prepaid and not wallet.charge(db, prepaid, [(msg.id, msg.payload.get("category", ""))]):
        db.rollback()
        raise LowBalance()
    db.commit()
    contact, client = db.get(Contact, msg.contact_id), client_for(account)
    bad = _problem(msg, contact)
    if bad:
        outcome: Outcome = ("", bad)
    else:
        try:
            payload = media.resolve(db, client, account, msg.payload) if msg.type == "template" else {}
            outcome = _call(client, contact.phone, msg.type, msg.body, payload)
        except (MetaError, ValueError) as e:
            outcome = ("", e)
    _record(db, msg, contact, outcome)  # a retryable failure stays queued for the worker
    db.commit()
    return msg
