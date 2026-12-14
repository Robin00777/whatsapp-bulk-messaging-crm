# API Reference

Base URL: `/api`. Interactive docs (every field, try-it-out): **`http://localhost:8000/docs`**.

Auth: `POST /api/auth/login` sets an httpOnly `session` cookie. API clients may instead send
`Authorization: Bearer <token>` (same JWT). Errors are `{"detail": "..."}`.

Every route marked **T** is tenant-scoped: data always belongs to the logged-in user's business; ids from
another business return `404`. **O** = business owner only. **SA** = super admin only.

## Auth
| Method | Path | Notes |
|---|---|---|
| POST | /auth/login | `{email, password}` → user + tenant |
| POST | /auth/logout | clears cookie |
| GET | /auth/me | current user |
| POST | /auth/change-password | `{current_password, new_password}` |

## Super admin (SA)
| Method | Path | Notes |
|---|---|---|
| GET | /admin/stats | businesses, messages, deliveries, failures |
| GET | /admin/tenants | businesses + owner + WhatsApp summary (no tokens) |
| POST | /admin/tenants | `{business_name, owner_name, owner_email, owner_password, default_country_code}` |
| PATCH | /admin/tenants/{id} | `{name?, status: active\|suspended, default_country_code?}` — suspend pauses campaigns |
| POST | /admin/tenants/{id}/reset-owner-password | `{new_password}` |
| GET | /admin/audit-logs | latest audit events |

- `GET /api/admin/features`: list of modules `[{key,label,default}]`
- `PUT /api/admin/tenants/{id}/features` `{"chatbot": true, "export": false}`: switch modules for one business. Routes of a module that is off return 403. `GET /api/auth/me` returns `features`.
- `GET /api/admin/tenants/{id}/wallet`: balance, prices, usage, history
- `PUT /api/admin/tenants/{id}/wallet` `{enabled, marketing, utility, authentication, service}`: prices in rupees
- `POST /api/admin/tenants/{id}/wallet/adjust` `{amount, note}`: add (or, if negative, remove) balance

## Billing (T)
- `GET /api/billing`: spend this month, by category, 30-day series, average price per category, Meta issues, budget
- `PUT /api/billing/budget` (owner) `{monthly_budget|null, stop_at_budget}`
- `GET /api/billing` has `mode: "wallet"` when the business uses a prepaid balance, otherwise `"meta"`
- `POST /api/billing/wallet/order` (owner) `{amount}` and `POST /api/billing/wallet/verify` (owner)
  `{order_id, payment_id, signature}`: online top-up through Razorpay
- `POST /api/webhooks/razorpay`: signed `payment.captured` event; each order is credited once

## Images (T)
- `POST /api/media` (multipart `file`, JPG/PNG, max 4 MB) → `{id, ref, url}`. Use `ref` (`media:<id>`) as `header_media` or `header_media_url`
- `GET /api/media/{id}`: the image, only for the business that owns it

## AI chatbot (T)
- `GET|PUT /api/chatbot`: settings (PUT is owner only). `openai_api_key` is write-only, `""` removes it
- `GET /api/chatbot/models`
- `GET /api/chatbot/sources`, `POST .../sources/website {url}`, `POST .../sources/text {title,content}`, `PUT|DELETE .../sources/{id}`, `POST .../sources/{id}/refresh`
- `POST /api/chatbot/test {messages:[{role,content}]}`: try it, nothing is sent
- `POST /api/inbox/{contact_id}/bot {paused}`: stop or resume the bot in one chat

## Dashboard (T)
`GET /dashboard?days=30` → contacts, message totals, delivery/read %, 30-day series, recent campaigns.

## Contacts (T)
| Method | Path | Notes |
|---|---|---|
| GET | /contacts | `search, tag, status(opted_in\|no_consent\|opted_out), page, page_size` |
| GET | /contacts/ids | all ids matching the same filters |
| GET | /contacts/tags | tags with counts |
| GET | /contacts/fields | custom field keys |
| POST | /contacts | `{name, phone, email?, tags[], custom_fields{}, opted_in, consent_source}` |
| GET/PATCH/DELETE | /contacts/{id} | PATCH: `name, email, tags, custom_fields, opted_in, opted_out, consent_source` |
| POST | /contacts/bulk | `{ids[], action: delete\|add_tag\|remove_tag\|opt_out\|opt_in, tag}` |
| GET | /contacts/export/csv | **O**, same filters |
| POST | /contacts/import/preview | multipart `file` (.csv/.xlsx) → headers, sample, suggested mapping |
| POST | /contacts/import | multipart `file`, `mapping` (JSON `{phone, name, email, tags, opt_in, custom:[cols]}`), `tags`, `mark_opted_in`, `consent_source`, `update_existing` |
| GET | /contacts/import/history | past imports |

Phones are normalised to E.164 digits (no `+`) using the business's default country code (91).

## WhatsApp (T)
| Method | Path | Notes |
|---|---|---|
| GET | /whatsapp/account | status, number, quality, tier, `has_token` (token never returned) |
| PUT | /whatsapp/account | **O** `{phone_number_id, waba_id, access_token, rate_per_second}` — verified with Meta, token encrypted, app subscribed to WABA webhooks |
| POST | /whatsapp/account/refresh | re-read quality / limit from Meta |
| PATCH | /whatsapp/account/rate | **O** `{rate_per_second}` (1–80) |
| DELETE | /whatsapp/account | **O** disconnect (pauses campaigns) |
| GET | /whatsapp/templates | `status=APPROVED` etc.; each includes `variables[]` and `header_media` |
| POST | /whatsapp/templates/sync | pull templates from Meta |
| POST | /whatsapp/templates | create via Meta: `{name, language, category, header_text, header_media, body_text, body_examples[], footer_text, buttons[]}` |

## Campaigns (T)
Audience: `{mode: all|filter|ids, tag, search, status, contact_ids[]}` (up to 200,000 ids).
Variable mapping: `{"body.1": {"type": "field", "value": "name", "fallback": "Customer"}, "body.2": {"type": "text", "value": "20%"}}`
— field values: `name`, `phone`, `email`, `custom:<column>`. Keys: `header.N`, `body.N`, `button.<index>`.

| Method | Path | Notes |
|---|---|---|
| POST | /campaigns/audience | `{audience, template_id}` → selected, suppressed, no-consent, eligible, daily limit |
| POST | /campaigns/preview | rendered messages for first 3 contacts |
| POST | /campaigns | `{name, template_id, audience, variable_mapping, header_media_url, scheduled_at?}` — APPROVED templates only; MARKETING needs opt-in |
| GET | /campaigns | list with stats |
| GET | /campaigns/{id} | detail + stats + `waiting_for` (`tier_limit`, `balance`, `budget` or null) |
| GET | /campaigns/{id}/messages | `status, page, page_size` |
| GET | /campaigns/{id}/export | CSV report |
| POST | /campaigns/{id}/pause, /resume, /cancel | controls |

## Inbox (T)
| Method | Path | Notes |
|---|---|---|
| GET | /inbox/conversations | `search, filter(all\|unread\|replied), limit` |
| GET | /inbox/unread-count | |
| GET | /inbox/{contact_id}/messages | thread + `window_open` (24h customer-service window) |
| POST | /inbox/{contact_id}/read | clear unread |
| POST | /inbox/{contact_id}/reply | `{text}` — only inside the 24h window |
| POST | /inbox/{contact_id}/template | `{template_id, variable_mapping, header_media_url}` |

## Team & automation (T)
`GET/POST /team`, `PATCH /team/{id}` (**O**) · `GET/POST /auto-replies`, `DELETE /auto-replies/{id}`.

## Webhook (Meta)
- `GET /webhooks/whatsapp` — verification (`hub.verify_token` must equal `META_VERIFY_TOKEN`).
- `POST /webhooks/whatsapp` — `X-Hub-Signature-256` verified with `META_APP_SECRET`; business found by
  `metadata.phone_number_id`. Handles sent/delivered/read/failed statuses, incoming messages, and
  STOP/UNSUBSCRIBE (opt-out) / START (opt back in).
