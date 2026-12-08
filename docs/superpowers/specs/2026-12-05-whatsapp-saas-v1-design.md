# WhatsApp SaaS v1 — Design (approved 2026-12-05)

## Intent
A multi-tenant WhatsApp marketing platform the owner can hand to many business clients.
Each client gets an isolated workspace with their own WhatsApp Business number and data.

## v1 scope (goals)
1. Dashboard — sent / delivered / read / failed counts, recent campaigns.
2. Contact import — CSV / Excel (20k+ rows), phone normalisation, duplicate skip, opt-in flag.
3. Send template — select contacts (all / filtered / manual), pick an APPROVED template,
   map `{{n}}` variables to contact fields, start a campaign (background, rate-limited).
4. Inbox — conversation per contact, incoming replies + outgoing messages, reply with text
   (24h window) or template.
5. Multi-tenant — Super Admin creates tenants + their owner login; tenant users see only their data.
6. WhatsApp settings — tenant pastes Phone Number ID, WABA ID, access token (encrypted at rest,
   never returned to frontend). Template sync from Meta.

## Non-goals (later)
Billing/subscriptions, Embedded Signup (needs Tech Provider approval), automation rules,
email verification, team invites UI, advanced reports/exports.

## Anti-goals
- One tenant seeing another tenant's data or token.
- Sending to opted-out / suppressed numbers. Messages sent in one bulk API call.
- Fake statistics.

## Approach (chosen)
- Backend: Python FastAPI + SQLAlchemy 2 + PostgreSQL, Alembic migrations.
- Queue (builder's call, changed during build): Postgres-backed queue — `messages` rows with
  status `queued`, claimed by an atomic conditional UPDATE (queued->sending) so a row is sent at most
  once. Chosen over Redis+RQ because RQ does not run on Windows dev machines and pause/resume/schedule
  become simple status checks. Worker runs in-process (dev) or as `python -m app.worker` (prod).
  Token-bucket rate limit per tenant, 24h tier cap, retry with backoff on 429/5xx, permanent failures
  recorded. Unique (campaign_id, contact_id) prevents duplicate rows.
- Webhook: single platform endpoint `/api/webhooks/whatsapp`, verify token on GET, HMAC
  `X-Hub-Signature-256` with app secret on POST; tenant resolved by `phone_number_id`.
  Status updates + incoming messages; "STOP"/"UNSUBSCRIBE" opts contact out.
- Auth: email/password (bcrypt), JWT in httpOnly cookie, roles: super_admin, owner, agent.
- Tenant isolation: every tenant-scoped query goes through a dependency that injects
  `tenant_id` from the authenticated user.
- Frontend: Next.js (App Router) + TypeScript + Tailwind; calls backend via `/api` rewrite.
- Docker compose: postgres, backend, worker, frontend, caddy (HTTPS).

Alternatives considered: Celery (heavier than needed), Next.js-only backend (user asked for Python).
