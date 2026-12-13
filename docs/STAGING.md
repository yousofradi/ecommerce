# Staging & Preview Deployment Guide

Use an isolated staging backend + staging MongoDB database so Cloudflare Pages preview builds on `refactor/cleanup` **never** create production orders, mutate production inventory, or message real customers.

---

## 1. Create a Staging MongoDB Database

1. In MongoDB Atlas, create a dedicated database named **`sundura_staging`** (must contain `"staging"` in the name so `anonymize-staging.js` safety guards accept it).
2. Copy selected production collections into `sundura_staging` (exclude `visitors` / logs if not needed):

```bash
# Dump selected collections from production (replace <PROD_URI> locally; never commit it)
mongodump --uri="<PROD_URI>" --collection=products --out=./tmp-dump
mongodump --uri="<PROD_URI>" --collection=collections --out=./tmp-dump
mongodump --uri="<PROD_URI>" --collection=shippings --out=./tmp-dump
mongodump --uri="<PROD_URI>" --collection=settings --out=./tmp-dump
mongodump --uri="<PROD_URI>" --collection=promotions --out=./tmp-dump
mongodump --uri="<PROD_URI>" --collection=giftcollections --out=./tmp-dump
mongodump --uri="<PROD_URI>" --collection=employees --out=./tmp-dump
# Optional: include orders to test order details/invoices
mongodump --uri="<PROD_URI>" --collection=orders --out=./tmp-dump

# Restore into sundura_staging (replace <PROD_DB_NAME> and <STAGING_URI>)
mongorestore --uri="<STAGING_URI>" --nsFrom="<PROD_DB_NAME>.*" --nsTo="sundura_staging.*" ./tmp-dump

# Remove local dump immediately
rm -rf ./tmp-dump
```

3. **Immediately anonymize phones & disable live WhatsApp/webhooks on staging:**

```bash
CONFIRM_STAGING=true DB_URI="mongodb+srv://<user>:<pass>@<cluster>/sundura_staging" \
  node backend/scripts-tools/anonymize-staging.js
```

> The script refuses to run unless `CONFIRM_STAGING=true` **and** the connected database name contains `"staging"`. It replaces customer phone numbers with synthetic `01099XXXXXX` values, sets `webhooks.active = false`, and sets `settings.whatsapp_configs[].isActive = false`.

---

## 2. Create a Separate Render Staging Web Service

In **Render Dashboard → New → Web Service** (or add a staging service in a separate Blueprint):

- **Name:** `ecommerce-backend-staging`
- **Repository:** `yousofradi/ecommerce`
- **Branch:** `refactor/cleanup`
- **Root Directory:** `backend`
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Health Check Path:** `/api/health`
- **Environment Variables:**
  - `DB_URI` = your **`sundura_staging`** MongoDB URI (never production!)
  - `ADMIN_API_KEY` = staging-only secret key
  - `REDIS_URL` = staging Redis instance (or separate Redis DB index)
  - `NODE_ENV` = `production`
  - Do **NOT** set `ENABLE_SEED=true`
  - Optional: R2 / PDFBolt / SnapRender keys if testing image upload & invoice exports on staging

Equivalent `render.yaml` snippet (for reference):
```yaml
  - type: web
    name: ecommerce-backend-staging
    runtime: node
    branch: refactor/cleanup
    rootDir: backend
    buildCommand: npm install
    startCommand: npm start
    healthCheckPath: /api/health
    envVars:
      - key: DB_URI
        sync: false
      - key: ADMIN_API_KEY
        sync: false
      - key: REDIS_URL
        sync: false
      - key: NODE_ENV
        value: production
```

---

## 3. Point BOTH Cloudflare Pages Previews to Staging Backend

The frontend is deployed as **two separate Cloudflare Pages projects** (not served together; `sundura.pages.dev/admin/` is **not** a production path):

| Cloudflare Pages Project | Root / Output Directory | Production Host | Preview Host Example | Build Command |
|---|---|---|---|---|
| **Storefront (`sundura`)** | `frontend/` | `https://sundura.pages.dev` | `https://<hash>.sundura.pages.dev` | `find . -name "api*.js" -exec sed -i "s\|API_URL_PLACEHOLDER\|${API_URL}\|g" {} +` |
| **Admin (`sundura-admin`)** | `frontend/admin/` | `https://sundura-admin.pages.dev` | `https://<hash>.sundura-admin.pages.dev` | `find . -name "api*.js" -exec sed -i "s\|API_URL_PLACEHOLDER\|${API_URL}\|g" {} +` |

For **BOTH** Cloudflare Pages projects (**Settings → Environment variables**):
1. Keep **Production** `API_URL` pointing to your production Render URL (`https://<prod-backend>.onrender.com/api`).
2. Set **Preview** `API_URL` to your **staging** Render URL (`https://ecommerce-backend-staging.onrender.com/api`) so preview actions on either storefront or admin never hit production.
3. Confirm **Settings → Builds & deployments → Build command** on **both** projects includes the `API_URL_PLACEHOLDER` `sed` command above.

### Backend CORS Origins
`backend/server.js` currently uses `origin: true` (reflecting the caller's origin). If you switch CORS to an explicit allowlist, you must allow all four patterns:
- `https://sundura.pages.dev`
- `https://sundura-admin.pages.dev`
- `https://*.sundura.pages.dev`
- `https://*.sundura-admin.pages.dev`

---

## 4. Sandbox WhatsApp & HTTP Webhooks on Staging

- After running `anonymize-staging.js`, open `https://<preview>.sundura-admin.pages.dev/whatsapp` and `/webhooks` on the admin preview site and verify all production entries show **Inactive / Disabled**.
- To test webhook payloads safely without hitting production automations, add a temporary webhook URL from [webhook.site](https://webhook.site) in staging `/webhooks`.
- To test WhatsApp delivery safely, add a single staging merchant config pointing ONLY to your own test phone number.

---

## 5. Preview Test Checklist & Expected Results

| # | Flow | Steps | Expected Result |
|---|---|---|---|
| 1 | **Backend Health & Seed Lock** | `GET /api/health`, `GET /api/seed/test`, `GET /api/seed/migrate-cloudinary`, `POST /api/seed/shipping` | `/api/health` → `200 {"status":"ok",...}`; all 3 `/api/seed/*` endpoints → `404` |
| 2 | **Admin Login (`sundura-admin`)** | Open `https://<preview>.sundura-admin.pages.dev/login`, submit valid credentials | Redirects to `/`, dashboard KPIs load, `js/shared-helpers.js` loads as `application/javascript`, `0` console errors |
| 3 | **Storefront Browse (`sundura`)** | Open `https://<preview>.sundura.pages.dev/`, `/products`, `/collections`, a product page | Prices formatted in `ج.م`, thumbnails load (`js/shared-helpers.js` before `js/api.js`), `0` console errors |
| 4 | **Checkout & Order Creation (`sundura`)** | Add item to cart → `/checkout` → place test order | Order created (`201`) in `sundura_staging` only, stock decremented by ordered quantity, redirected to `/order-success` |
| 5 | **Order View & Status Update (`sundura-admin`)** | Open new order in `/orders` → `/order-details`, set status to `ready` and enter `paidAmount` | Order saves (`200`), `paid` flips to `true`, totals remain accurate |
| 6 | **Invoice Export (`sundura-admin`)** | Click Print Preview (`/:orderId/invoice`), Download Image (`/:orderId/download-image`), Bulk Print (`/bulk/invoice-html`), Bulk PDF (`/bulk/download-pdf`) | RTL invoice HTML renders cleanly; PNG downloads via SnapRender; Bulk PDF downloads via PDFBolt |
| 7 | **WhatsApp & Webhook Sandbox** | Trigger `order.created` / `order.paid` with staging webhook.site URL or test phone | Payload arrives at webhook.site with `"Order ID"`, `"Customer Notified"`, etc.; zero real customers contacted |
| 8 | **Shipment & Settings (`sundura-admin`)** | Open `/shipment` and `/settings` | Egypt Post visible, Bosta entries hidden, adding a custom carrier persists on reload; DB backup downloads valid JSON |
| 9 | **Products & CSV Import (`sundura-admin`)** | Open `/products`, verify thumbnails, run a small test CSV import (with `deleteAll` unchecked) | Product appears in list, cache refreshes, `0` console errors |
