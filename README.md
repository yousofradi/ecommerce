# SunduraShop eCommerce Platform

Full-stack eCommerce platform — Node.js/Express + MongoDB + Redis/BullMQ backend, vanilla HTML/CSS/JS storefront & admin panel.

## Folder Structure

```text
ecommerce/
├── backend/
│   ├── config/                # DB connection & default Egypt shipping fee map
│   ├── middleware/            # adminAuth (x-admin-key / employee RBAC)
│   ├── models/                # Mongoose schemas (Product, Order, Collection, Shipping, Setting, etc.)
│   ├── routes/                # Express route handlers (products, orders, shipping, settings, seed, upload, etc.)
│   ├── services/              # Extracted business logic & external integrations
│   │   ├── orderService.js                # Digit normalization, totals, shipping resolution, stock diff
│   │   ├── invoiceExportService.js        # Bulk/single invoice HTML + PDFBolt & SnapRender calls
│   │   ├── productImportService.js        # Google Drive image re-hosting & CSV bulk product import
│   │   ├── whatsappNotificationService.js # Customer/merchant WhatsApp messages & Evolution API sender
│   │   └── httpWebhookService.js          # Outbound JSON webhook payload builder & dispatcher
│   ├── tests/
│   │   ├── lint.js            # Zero-dependency JS syntax + static HTML/placeholder checks
│   │   └── smoke.test.js      # Route parity + service & shared-helper smoke tests
│   ├── utils/                 # Redis/cache, BullMQ queue, R2/Cloudinary, inventory, invoice HTML, push, webhook orchestrator
│   ├── server.js              # Express entry point
│   └── package.json
├── frontend/
│   ├── admin/                 # Standalone Admin Pages project (root for sundura-admin.pages.dev)
│   │   ├── _headers           # Admin security & cache headers
│   │   ├── assets/            # Admin self-contained logo.webp
│   │   ├── js/shared-helpers.js # Byte-identical copy of storefront shared-helpers.js (enforced by lint)
│   │   └── *.html             # 20 admin pages
│   ├── assets/                # Storefront static brand assets (logo, icons, OG image)
│   ├── css/                   # Storefront stylesheets
│   ├── js/
│   │   ├── shared-helpers.js  # Shared SUNDURA_CONFIG, formatPrice(), optimizeImageUrl() (loaded before api.js)
│   │   ├── api.js             # Storefront API client
│   │   └── ...                # Cart, checkout, product, collection scripts
│   ├── _headers               # Storefront Cloudflare Pages security & cache headers
│   ├── _redirects             # Storefront Cloudflare Pages clean URL rewrites (/product/*, /collection/*)
│   └── *.html                 # 9 storefront pages
├── archive/                   # Archived one-off scripts & retired migrate-cloudinary route
├── data/                      # Reference data (Shipment.txt for shipping seed)
├── admin-android-app/         # Android WebView wrapper pointing to https://sundura-admin.pages.dev/
└── render.yaml                # Render Blueprint configuration
```

## Quick Start (Local)

### 1. Backend

```bash
cd backend
npm install
```

Create `backend/.env` with the required environment variables (see table below), then start the server:

```bash
npm run dev    # Auto-reload via node --watch server.js
# or
npm start      # Production start (node server.js)
```

### 2. Frontend

Serve `frontend/` with any static server (make sure `API_BASE` in `frontend/js/api.js` and `frontend/admin/js/api.js` points to your local or remote backend API URL):

```bash
npx -y serve frontend
```

## Linting & Testing

Run from `backend/`:

```bash
npm run lint   # Syntax-checks all backend + frontend JS files, verifies API_URL_PLACEHOLDER & shared-helpers.js load order
npm test       # Loads all 16 route modules, verifies route counts, and runs service + shared-helper smoke tests
```

### Legacy Data Audit (Read-Only)

Before merging optional cleanup branches (removing legacy Bosta schema fields, `/assets/collections/*.webp`, or Cloudinary fallback), run the read-only audit script against your target database:

```bash
DB_URI="mongodb+srv://..." node backend/scripts-tools/check-legacy-data.js
```

It prints JSON counts for legacy Bosta order/shipping fields, `settings.shipping_options` carriers, `bosta_config`, `/assets/collections` references, and which R2/Cloudinary env vars are set (boolean presence only — never prints credentials).

## Environment Variables (`backend/`)

| Variable | Required | Description |
|---|---|---|
| `DB_URI` | Yes | MongoDB connection string |
| `ADMIN_API_KEY` | Yes | Master admin API key (`x-admin-key` header) |
| `ADMIN_USERNAME` | No | Superadmin login username override |
| `ADMIN_PASSWORD` | No | Superadmin login password override |
| `REDIS_URL` | Recommended | Redis connection URL (caching + BullMQ order queue) |
| `PORT` | No | Server port (default: `5000`) |
| `NODE_ENV` | No | Set to `production` in production |
| `ENABLE_SEED` | No | Set to `true` to mount `/api/seed` when `NODE_ENV=production`. Disabled in production by default; all remaining `/api/seed` endpoints require `adminAuth`. |
| `R2_ACCOUNT_ID` | Recommended | Cloudflare R2 account ID (primary image storage) |
| `R2_ACCESS_KEY_ID` | Recommended | Cloudflare R2 access key ID |
| `R2_SECRET_ACCESS_KEY` | Recommended | Cloudflare R2 secret access key |
| `R2_BUCKET_NAME` | Recommended | Cloudflare R2 bucket name |
| `R2_PUBLIC_URL` | No | Custom public R2 domain (defaults to `https://pub-<R2_ACCOUNT_ID>.r2.dev`) |
| `CLOUDINARY_CLOUD_NAME` | Fallback | Cloudinary cloud name (used only if R2 is not configured or fails) |
| `CLOUDINARY_API_KEY` | Fallback | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Fallback | Cloudinary API secret |
| `PDFBOLT_API_KEY` | Optional | API key for bulk PDF invoice export (`PDFBolt`) |
| `SNAPRENDER_API_KEY` | Optional | API key for single PNG invoice download (`SnapRender`) |
| `URL_SHORTENER_URL` | No | Custom URL shortener for WhatsApp links (default: `https://url.sundura.workers.dev/api/shorten`) |

### Image Storage Precedence (R2 vs Cloudinary)

Evaluated in `backend/utils/r2.js`, `backend/utils/cloudinary.js`, `backend/routes/upload.js`, and `backend/services/productImportService.js`:
1. **Cloudflare R2** is used when **all 4** of `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME` are set (`R2_PUBLIC_URL` optional).
2. **Cloudinary** fallback is used if R2 is not configured (or if a Drive-to-R2 upload throws) and **all 3** of `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` are set.
3. **Local disk** (`backend/uploads/`) is used only if neither R2 nor Cloudinary is configured.

## Invoice Rendering Services

| Service | Endpoint / Trigger | Where Implemented | Env Var |
|---|---|---|---|
| **PDFBolt** (`api.pdfbolt.com/v1/direct`) | Bulk paid-orders PDF download (`GET /api/orders/bulk/download-pdf`) | `backend/services/invoiceExportService.js` | `PDFBOLT_API_KEY` |
| **SnapRender** (`app.snap-render.com/v1/screenshot`) | Single-order PNG invoice download (`GET /api/orders/:orderId/download-image` & `/:orderId/download-pdf`) | `backend/services/invoiceExportService.js` | `SNAPRENDER_API_KEY` |
| **sundura-invoice-api** (`sundura-invoice-api.onrender.com/api/render`) | Automated WhatsApp `order.paid` invoice image attachment | `backend/services/whatsappNotificationService.js` | *(none)* |
| **Native HTML print** | Browser preview & printing (`GET /api/orders/:orderId/invoice`, `GET /api/orders/bulk/invoice-html`) | `backend/services/invoiceExportService.js` | *(none)* |

## Deployment & Operations Guides

- **Staging & Preview Setup:** [docs/STAGING.md](docs/STAGING.md) (isolated Render staging backend, Cloudflare Preview `API_URL`, safe DB anonymization, and preview test checklist)
- **Pre-Merge & Security Checklist:** [docs/PRE_MERGE_CHECKLIST.md](docs/PRE_MERGE_CHECKLIST.md) (Cloudflare/Render verification, secrets rotation guide, rollback tag & `--no-ff` merge commands, post-deploy smoke test)

### Backend (Render Web Service)
- **Root Directory:** `backend`
- **Build Command:** `npm install` (does not depend on `node_modules` in git)
- **Start Command:** `npm start` (`node server.js`)
- **Health Check:** `GET /api/health`
- **Env Vars:** Set `DB_URI`, `ADMIN_API_KEY`, `REDIS_URL`, `NODE_ENV=production`, R2/Cloudinary credentials, and invoice API keys in Render Dashboard.

### Frontend (Two Independent Cloudflare Pages Projects)

Storefront and Admin are deployed as **two separate Cloudflare Pages projects** (`sundura.pages.dev/admin/` is **not** a production path):

1. **Storefront (`https://sundura.pages.dev`)**
   - **Root / Output Directory:** `frontend/`
   - **Build Command:** `find . -name "api*.js" -exec sed -i "s|API_URL_PLACEHOLDER|${API_URL}|g" {} +`
   - **Env Vars:** `API_URL` (Production → prod Render API; Preview → staging Render API)
   - **Headers/Redirects:** `frontend/_headers` and `frontend/_redirects`
2. **Admin (`https://sundura-admin.pages.dev`)**
   - **Root / Output Directory:** `frontend/admin/` (100% self-contained; includes `js/shared-helpers.js`, `assets/logo.webp`, and `_headers`)
   - **Build Command:** `find . -name "api*.js" -exec sed -i "s|API_URL_PLACEHOLDER|${API_URL}|g" {} +`
   - **Env Vars:** `API_URL` (Production → prod Render API; Preview → staging Render API)
   - **Headers:** `frontend/admin/_headers`

**Backend CORS origins:** `backend/server.js` currently reflects the request origin (`origin: true`). If restricted to an allowlist, allow `https://sundura.pages.dev`, `https://sundura-admin.pages.dev`, `https://*.sundura.pages.dev`, and `https://*.sundura-admin.pages.dev`.

*(Note: `render.yaml` also contains a legacy Render static site blueprint entry; live frontend hosting uses the two Cloudflare Pages projects above.)*
