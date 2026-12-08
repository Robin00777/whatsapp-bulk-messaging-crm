# WhatsApp SaaS v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Multi-tenant WhatsApp platform: dashboard, contact import, template campaigns, inbox.

**Architecture:** FastAPI backend (`backend/app`) with SQLAlchemy models, tenant-scoped deps, RQ worker for sends, Meta webhook endpoint. Next.js frontend (`frontend/`) proxies `/api/*` to backend.

**Tech Stack:** Python 3.12, FastAPI, SQLAlchemy 2, Alembic, PostgreSQL 16, Redis 7, RQ, httpx, pandas/openpyxl, cryptography (Fernet), PyJWT, bcrypt; Next.js 15, TypeScript, Tailwind.

**Spec:** docs/superpowers/specs/2026-12-05-whatsapp-saas-v1-design.md

## Global Constraints
- Every tenant table has `tenant_id`; tenant routes get tenant from `current_user`, never from request body.
- WhatsApp access token stored Fernet-encrypted; API responses expose only `has_token: bool`.
- Graph API version configurable via `META_GRAPH_VERSION` (default `v21.0`).
- One message per Graph API call. Only `APPROVED` templates are sendable.
- Contacts with `opted_out=True` are never sent marketing templates.

## Review Focus
- Tenant A user requests tenant B's contact/campaign id → 404.
- Webhook POST with bad signature → 403, nothing stored.
- Import file with duplicate phones / bad phones / `+91` vs `91` vs 10-digit → normalised, dupes skipped, invalid counted.
- Re-running a campaign job for an already-sent message → no second send (idempotent on status).
- Meta 429 / 5xx → retried with backoff; 4xx (e.g. 131026) → marked failed, no retry.

---

### Task 1: Backend core (config, db, models, security, auth, tenants/admin)
Files: `backend/app/{config,db,models,security,deps,main}.py`, `backend/app/routers/{auth,admin}.py`, `backend/alembic/*`, `backend/tests/test_auth_tenancy.py`.
Produces: `get_current_user`, `require_role(*roles)`, `tenant_id` dependency; models Tenant, User, WhatsAppAccount, Contact, Template, Campaign, Message, Conversation-less (messages keyed by contact).
Tests: login sets cookie; super admin creates tenant+owner; owner of tenant A cannot read tenant B contact (404).

### Task 2: Contacts + import
Files: `backend/app/services/phone.py`, `backend/app/routers/contacts.py`, tests `test_contacts.py`.
`normalize_phone(raw: str, default_cc: str) -> str | None` (digits only, E.164 w/o '+').
Import: POST file + mapping → counts {total, imported, duplicates, invalid}. Bulk insert with ON CONFLICT DO NOTHING on (tenant_id, phone).

### Task 3: WhatsApp settings + templates + Meta client
Files: `backend/app/services/meta.py`, `backend/app/routers/whatsapp.py`.
`MetaClient(token, phone_number_id, waba_id)`: `send_template`, `send_text`, `list_templates`, `phone_info`. `MetaError(code, status, retryable)`.

### Task 4: Campaigns + worker
Files: `backend/app/routers/campaigns.py`, `backend/app/worker/tasks.py`, `backend/app/services/ratelimit.py`.
Create campaign → Message rows (status `queued`) for eligible contacts → enqueue `send_message(message_id)`; pause/resume/cancel. Worker skips non-queued messages (idempotent).
Tests: eligibility excludes opted-out & duplicates; send task with mocked Meta updates status; retryable error reschedules.

### Task 5: Webhook + inbox
Files: `backend/app/routers/{webhook,inbox}.py`. Signature verify, statuses update Message, incoming creates inbound Message, STOP opts out. Inbox: conversation list, thread, reply.
Tests: signature reject; status update; inbound + STOP.

### Task 6: Dashboard stats + frontend
Files: `backend/app/routers/dashboard.py`; `frontend/` pages: login, dashboard, contacts, import, campaigns/new, campaigns, inbox, settings, admin.

### Task 7: Docker + docs
`docker-compose.yml`, Dockerfiles, `.env.example`, `README.md` (install, Meta setup, deploy).
