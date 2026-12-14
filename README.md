# WhatsApp SaaS (multi-tenant)

A WhatsApp marketing platform you can give to many businesses. Each business gets its own login, its
own WhatsApp number (official Meta Cloud API) and its own private data.

**v1 features**
- **Super Admin panel**: create businesses and owner logins, suspend or activate, view platform stats and the audit log.
- **Dashboard**: messages sent, delivered, read, failed and replied, with a 30-day chart.
- **Contacts**: import CSV or Excel (20,000+ rows), map columns, fix phone formats, skip duplicates, add tags and custom fields, track opt-in and consent, export.
- **Templates**: sync from Meta, preview, create new ones (Meta must approve them).
- **Campaigns**: pick customers, pick an approved template, map `{{1}}`, `{{2}}` to columns, preview, then send now or schedule. Pause, resume and cancel. Per-campaign report and CSV export.
- **Inbox**: every conversation with replies, delivery ticks, text reply inside the 24-hour window and template send outside it.
- **Automation**: keyword auto-replies. STOP or UNSUBSCRIBE opts the customer out automatically.
- **AI chatbot** (OpenAI): answers customers from the business's own website and notes. Hands the chat to the team when it doesn't know, and stays quiet after a person replies.
- **Billing**: real WhatsApp spend read from Meta, monthly budget that holds campaigns, link to Meta's card page, cost estimate before sending.
- **Features per business**: the super admin switches modules on or off for each client (the AI chatbot is off by default).
- **Team members**: owners and agents.

Stack: **FastAPI (Python)** + SQLAlchemy + Alembic + PostgreSQL · **Next.js** + TypeScript + Tailwind ·
Docker Compose + Caddy (automatic HTTPS).

```
backend/   FastAPI app (app/), migrations (alembic/), tests (tests/)
frontend/  Next.js app
docs/      API.md, design spec, plan
```

---

## 1. Run locally (Windows / Mac / Linux, no Docker needed)

Needs Python 3.12+ and Node 20+. Local dev uses SQLite. Production uses Postgres.

```bash
# backend
cd backend
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt      # Mac/Linux: .venv/bin/pip
cp .env.example .env                               # then edit (see below)
.venv/Scripts/alembic upgrade head
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000

# frontend (new terminal)
cd frontend
npm install
npm run dev            # http://localhost:3000
```

For local `.env`, change these values from the example:
```
ENVIRONMENT=development
DATABASE_URL=sqlite:///./dev.db
COOKIE_SECURE=false
CORS_ORIGINS=http://localhost:3000
RUN_WORKER_IN_API=true
SECRET_KEY=<python -c "import secrets;print(secrets.token_urlsafe(48))">
ENCRYPTION_KEY=<python -c "from cryptography.fernet import Fernet;print(Fernet.generate_key().decode())">
SUPERADMIN_EMAIL=you@yourcompany.com
SUPERADMIN_PASSWORD=a-strong-password
```
Log in at http://localhost:3000 with the super admin account, then **Add business** to create a client.

Run tests: `cd backend && .venv/Scripts/python -m pytest -q`

---

## 2. Meta / WhatsApp setup (one-time, platform owner)

1. Create an app at https://developers.facebook.com (type **Business**). Add the **WhatsApp** product.
2. **Webhook**: WhatsApp → Configuration → Callback URL `https://YOUR_DOMAIN/api/webhooks/whatsapp`,
   Verify token = your `META_VERIFY_TOKEN`. Subscribe to the **messages** field.
3. Copy **App Secret** (App settings → Basic) into `META_APP_SECRET`. Webhooks with a bad signature are rejected.
4. To onboard other businesses' numbers in production, your app needs **Business Verification**, App Review for
   `whatsapp_business_messaging` + `whatsapp_business_management` (Advanced Access), and Tech Provider status.
   Embedded Signup ("Connect WhatsApp" button) is planned for the next version, once Tech Provider is approved.

### Each client connects their own number (Settings → WhatsApp)
The client (or you on their behalf) gets these from Meta Business Manager:
- **Phone Number ID** and **WABA ID**: WhatsApp Manager → phone number details, or the app's API Setup page.
- **Permanent access token**: Business Settings → System users → add a system user (Admin) → assign the
  WhatsApp account + app → Generate token with `whatsapp_business_messaging` and `whatsapp_business_management`.

The platform checks the details with Meta, stores the token **encrypted** and never shows it again. It also
subscribes your app to that WABA so its replies and delivery statuses reach your webhook.

---

## 3. Deploy to a VPS (Docker)

Any Ubuntu VPS with 2 GB+ RAM (Hostinger, DigitalOcean, AWS Lightsail, etc.).

```bash
# on the server
curl -fsSL https://get.docker.com | sh
git clone <your repo> wasaas && cd wasaas
cp .env.example .env                 # DOMAIN
cp backend/.env.example backend/.env # DATABASE_URL (Supabase pooler URL), SECRET_KEY, ENCRYPTION_KEY,
                                     # META_*, SUPERADMIN_*, CORS_ORIGINS=https://DOMAIN
docker compose up -d --build
docker compose logs -f backend
```
- Point your domain's DNS **A record** to the server IP **before** starting. Caddy then gets an HTTPS certificate automatically.
- Migrations run automatically when the backend container starts.
- Services: `backend` (API), `worker` (sends messages), `frontend` (Next.js), `caddy` (HTTPS). The database is
  `DATABASE_URL` (e.g. Supabase). To host Postgres on the same server instead: `docker compose --profile localdb up -d`.
- Run **one** `worker` container. Rate limits are tracked per worker process.
- **Backups**: Supabase backs up automatically (check your plan). With `localdb`: `docker compose exec db pg_dump -U wasaas wasaas > backup.sql`.
- **Never change `ENCRYPTION_KEY`** after businesses connect. Their stored tokens would no longer decrypt.

Update: `git pull && docker compose up -d --build`.

---

## 4. How sending works

- Starting a campaign creates one `messages` row per eligible contact (status `queued`). The worker sends
  **one message per API call**. Nothing is ever sent as a single bulk request.
- **Eligible** means not opted out. **Marketing** templates also need marketing opt-in (`opted_in`).
  Only **APPROVED** templates can be sent.
- **Rate limit**: per-business messages/second (default 20, settable 1–80).
- **Daily tier cap**: Meta's 24-hour unique-recipient limit (`TIER_1K`, `TIER_10K`, ...) is respected. Extra messages wait and continue automatically.
- **Retries**: temporary errors (429, 5xx, Meta throttling codes) retry with exponential backoff, up to 5 attempts. Permanent errors (for example, the number is not on WhatsApp) fail immediately with the reason saved.
- **Never sent twice**: a row is claimed atomically before sending. If the worker crashes mid-send, the message is marked failed rather than retried.
- Delivery statuses and replies arrive via the webhook and update reports and the inbox live.

### Who pays Meta
Set per business in **Super admin → Businesses → Balance**:

- **Own card (default)**: Meta charges the business directly, on the payment method in its WhatsApp account.
- **Prepaid balance**: the platform's card is on the WhatsApp account and the business spends a balance you add.
  Set a price per message above Meta's rate plus GST. Templates are charged when sent and refunded if they fail.
  Replies are charged only when Meta bills them. Campaigns wait at zero balance and continue after a top-up.
  Never use this while the business's own card is on the account: it would pay twice.
- **Online top-up** is optional: set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`.
  Razorpay webhook: `https://<api>/api/webhooks/razorpay`, event `payment.captured`.

### Template images
Templates can have a JPG or PNG header (up to 4 MB, stored in the database). The template's image is used by
default and can be changed per campaign.

## 5. Security
- Every business-scoped query filters by the logged-in user's `tenant_id`. Ids from another business return 404. Tests in `backend/tests/test_auth_tenancy.py` cover this.
- WhatsApp tokens are encrypted at rest (Fernet) and never sent to the browser. The super admin cannot see them either.
- httpOnly session cookie, bcrypt passwords, webhook HMAC verification, upload type and size limits, audit log.

## Roadmap (not in v1)
Meta Embedded Signup · SaaS subscriptions · forgot password and email verification · support
tickets · Excel report export · multi-step automation flows.

API reference: [docs/API.md](docs/API.md) (and `/docs` on the running backend).
