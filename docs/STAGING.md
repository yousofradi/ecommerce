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

## 3. Point Cloudflare Pages Preview to Staging Backend

In **Cloudflare Dashboard → Workers & Pages → `sundura` → Settings → Environment variables**:

1. Keep **Production** `API_URL` pointing to your production Render URL (`https://<prod-backend>.onrender.com/api`).
2. Set **Preview** `API_URL` to your staging Render URL (`https://ecommerce-backend-staging.onrender.com/api`).
3. Confirm **Settings → Builds & deployments → Build command** includes:
   ```bash
   find . -name "api*.js" -exec sed -i "s|API_URL_PLACEHOLDER|${API_URL}|g" {} +
   ```
4. Trigger a preview deployment for branch `refactor/cleanup` (`https://refactor-cleanup.sundura.pages.dev`).

---

## 4. Sandbox WhatsApp & HTTP Webhooks on Staging

- After running `anonymize-staging.js`, open `/admin/whatsapp.html` and `/admin/webhooks.html` on the preview site and verify all production entries show **Inactive / Disabled**.
- To test webhook payloads safely without hitting production automations, add a temporary webhook URL from [webhook.site](https://webhook.site) in staging `/admin/webhooks.html`.
- To test WhatsApp delivery safely, add a single staging merchant config pointing ONLY to your own test phone number.

---

## 5. Preview Test Checklist & Expected Results

| # | Flow | Steps | Expected Result |
|---|---|---|---|
| 1 | **Backend Health & Seed Lock** | `GET /api/health`, `GET /api/seed/test`, `GET /api/seed/migrate-cloudinary`, `POST /api/seed/shipping` | `/api/health` → `200 {"status":"ok",...}`; all 3 `/api/seed/*` endpoints → `404` |
| 2 | **Admin Login** | Open `/admin/login.html`, submit valid credentials | Redirects to `/admin/index.html`, dashboard KPIs load, `0` console errors, `0` 4xx/5xx |
| 3 | **Storefront Browse & Helpers** | Open `/`, `/products.html`, `/collections.html`, a product page | Prices formatted in `ج.م`, thumbnails load (`shared-helpers.js` before `api.js`), `0` console errors |
| 4 | **Checkout & Order Creation** | Add item to cart → `/checkout.html` → place test order | Order created (`201`) in `sundura_staging` only, stock decremented by ordered quantity, redirected to `/order-success.html` |
| 5 | **Order View & Status Update** | Open new order in `/admin/orders.html` → `/admin/order-details.html`, set status to `ready` and enter `paidAmount` | Order saves (`200`), `paid` flips to `true`, totals remain accurate |
| 6 | **Invoice Export** | Click Print Preview (`/:orderId/invoice`), Download Image (`/:orderId/download-image`), Bulk Print (`/bulk/invoice-html`), Bulk PDF (`/bulk/download-pdf`) | RTL invoice HTML renders cleanly; PNG downloads via SnapRender; Bulk PDF downloads via PDFBolt |
| 7 | **WhatsApp & Webhook Sandbox** | Trigger `order.created` / `order.paid` with staging webhook.site URL or test phone | Payload arrives at webhook.site with `"Order ID"`, `"Customer Notified"`, etc.; zero real customers contacted |
| 8 | **Shipment & Settings** | Open `/admin/shipment.html` and `/admin/settings.html` | Egypt Post visible, Bosta entries hidden, adding a custom carrier persists on reload; DB backup downloads valid JSON |
| 9 | **Products & CSV Import** | Open `/admin/products.html`, verify thumbnails, run a small test CSV import (with `deleteAll` unchecked) | Product appears in list, cache refreshes, `0` console errors |
