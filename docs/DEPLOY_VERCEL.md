# Deploy on Vercel (frontend + Python API) with Supabase

Two Vercel projects from the same GitHub repo. Users only ever see the frontend URL: the frontend forwards
`/api/*` to the API project, so login cookies and the Meta webhook all use one domain.

```
https://app.yourdomain.com  (Vercel project 1: frontend/)
      └─ /api/*  ──►  https://<api-project>.vercel.app  (Vercel project 2: backend/, FastAPI)
                         └─ Supabase Postgres (transaction pooler, port 6543)
cron-job.org (every minute) ──► /api/cron/send   (sends queued campaign messages)
```

## 0. Database (once)
Tables must exist before deploying. Run migrations from your computer against Supabase:
```
cd backend
.venv/Scripts/alembic upgrade head
```

## 1. API project (backend)
Vercel → **Add New → Project** → import the repo → **Root Directory: `backend`** → Framework preset: **Other**.

Environment variables (copy values from your local `backend/.env`):

| Name | Value |
|---|---|
| `DATABASE_URL` | Supabase pooler URL with port **6543** (transaction pooler) instead of 5432 |
| `SECRET_KEY` | same as local |
| `ENCRYPTION_KEY` | **exactly the same as local** (stored WhatsApp tokens depend on it) |
| `ENVIRONMENT` | `production` |
| `COOKIE_SECURE` | `true` |
| `CORS_ORIGINS` | `https://app.yourdomain.com` |
| `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_GRAPH_VERSION` | same as local |
| `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` | same as local |
| `CRON_SECRET` | same as local `.env` |
| `OPENAI_API_KEY` | optional. Empty = each business adds its own key. Set = businesses with the chatbot feature use yours and **you** pay OpenAI |
| `OPENAI_MODEL` | optional, default `gpt-5.4-mini` |
| `CRON_RUN_SECONDS` | `45` |
| `WORKER_BATCH_SIZE` | `200` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | optional, for online balance top-up. Webhook: `https://<api-project>.vercel.app/api/webhooks/razorpay`, event `payment.captured` |
| `MAX_UPLOAD_MB` | `4` (Vercel accepts at most 4.5 MB per request) |

Deploy, then open `https://<api-project>.vercel.app/api/health`. It should return `{"ok":true}`.

## 2. Frontend project
Vercel → **Add New → Project** → same repo → **Root Directory: `frontend`** (Next.js is detected).
Environment variable: `BACKEND_URL = https://<api-project>.vercel.app` (no trailing slash). Deploy.
If you change `BACKEND_URL` later, **redeploy**: it is read at build time.

Settings → **Domains** → add `app.yourdomain.com` and create the DNS record Vercel shows.

## 3. Sending messages (cron)
Vercel can't run an always-on worker, so something must call the send endpoint every minute:

- **Free: cron-job.org** → Create cronjob → URL `https://app.yourdomain.com/api/cron/send` →
  every **1 minute** → Advanced → Headers: `Authorization: Bearer <CRON_SECRET>`.
- **Vercel Pro**: add to `backend/vercel.json`:
  `"crons": [{ "path": "/api/cron/send", "schedule": "* * * * *" }]`. Vercel sends the
  `Authorization: Bearer <CRON_SECRET>` header automatically. Vercel Hobby only allows daily crons.

Each call sends for ~45 s at the account's rate limit, so about 45 × rate-per-second messages per minute
(for example ~900/min at 20/s). Scheduled campaigns start on the next call after their time. Inbox replies
are sent immediately and don't wait for the cron.

## 4. Meta webhook
Meta app → WhatsApp → Configuration → Callback URL `https://app.yourdomain.com/api/webhooks/whatsapp`,
Verify token = `META_VERIFY_TOKEN`, subscribe to **messages**.

## Updating
When an update adds database tables, migrate **before** pushing the code, or logins fail until you do:
`cd backend`, then `.venv/Scripts/alembic upgrade head`, then `git push`.

## Limits on Vercel
- Upload files up to ~4 MB (about 50–100k rows as CSV or xlsx). Split bigger files.
- Campaigns progress once a minute instead of continuously.
- Cold starts: the first request after idle time takes 1–3 s.
