# Pre-Merge & Production Deployment Checklist

Complete every section below before merging `refactor/cleanup` into `main`.

---

## 1. Cloudflare Pages (Frontend — `sundura.pages.dev`)

- [ ] Open **Cloudflare Dashboard → Workers & Pages → `sundura` → Settings → Builds & deployments**.
- [ ] Confirm **Build command** replaces `API_URL_PLACEHOLDER` across `api*.js`:
  ```bash
  find . -name "api*.js" -exec sed -i "s|API_URL_PLACEHOLDER|${API_URL}|g" {} +
  ```
- [ ] Confirm **Environment variables**:
  - **Production**: `API_URL` is set to the production Render backend URL (`https://<prod-backend>.onrender.com/api`).
  - **Preview**: `API_URL` is set to the **staging** Render backend URL (see [STAGING.md](./STAGING.md)) so preview checkouts never hit production.
- [ ] Confirm **Build output directory** is `frontend` (or `./` if Root directory is `frontend`), containing `_headers` and `_redirects`.

---

## 2. Render (Backend — `ecommerce-backend`)

- [ ] Open **Render Dashboard → `ecommerce-backend` → Environment**.
- [ ] Delete any legacy `BOSTA_*` environment variables (e.g., `BOSTA_API_KEY`, `BOSTA_BASE_URL`, `BOSTA_BUSINESS_ID`).
- [ ] Confirm **`ENABLE_SEED`** is **not** set to `true` (leave unset in production so `/api/seed` is never mounted).
- [ ] Confirm **`NODE_ENV`** is `production`.
- [ ] Confirm **Build Command** is `npm install` and **Start Command** is `npm start` (does not rely on `backend/node_modules` in git).
- [ ] After deploy finishes, inspect **Render → Logs**:
  - Confirm `npm install` succeeded with `0` errors.
  - Confirm `✅ MongoDB connected successfully` and `Server running on port ...`.
  - Confirm `✅ Upload: Using Cloudflare R2 storage` (if R2 is expected in production).
- [ ] Verify health & seed lock:
  - `GET https://<prod-backend>.onrender.com/api/health` → **`200`** `{"status":"ok",...}`
  - `GET https://<prod-backend>.onrender.com/api/seed/test` → **`404`**
  - `GET https://<prod-backend>.onrender.com/api/seed/migrate-cloudinary` → **`404`**

---

## 3. Security Audit & Secrets Rotation (Historical `/api/seed` Exposure)

Prior to `refactor/cleanup` (commit `dc4cb05`), `GET /api/seed/migrate-cloudinary` and `GET /api/seed/test` were publicly reachable without `adminAuth`.

### Where to Check Logs for Suspicious Activity
| Provider | Where to Inspect Usage / Access Logs | What to Look For |
|---|---|---|
| **Render** | Dashboard → `ecommerce-backend` → **Logs** (filter for `/api/seed` or `migrate-cloudinary`) | Any unexpected `GET /api/seed/migrate-cloudinary` or `GET /api/seed/test` hits |
| **Cloudinary** | Console → **Reports / Usage** & **Media Library** (sort by newest) | Unexpected upload spikes, transformation spikes, or unfamiliar images in `ecommerce-products` / `ecommerce-collections` / `ecommerce-branding` |
| **Cloudflare R2** | Cloudflare Dashboard → **R2 → Bucket → Metrics** & **Manage Account → Audit Log** | Unexpected `PutObject`/`ListObjects` spikes or unfamiliar object keys |
| **MongoDB Atlas** | Atlas → **Cluster → Metrics** & **Project → Activity Feed** | Unexpected write spikes on `products`, `collections`, or `settings` (`sundura_global_settings`) |

### Keys to Rotate Immediately If Suspicious Activity Is Found
1. **Cloudinary** (`CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`): Regenerate in Cloudinary Console → Settings → Access Keys → update Render env vars.
2. **Cloudflare R2** (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`): Create new R2 API Token in Cloudflare R2 → Manage R2 API Tokens → update Render env vars → revoke old token.
3. **MongoDB Database Password** (`DB_URI`): Update DB user password in MongoDB Atlas → Database Access → update `DB_URI` in Render.
4. **Admin API Key / Auth Secret** (`ADMIN_API_KEY`, plus `ADMIN_PASSWORD` / any employee session tokens): Generate a fresh high-entropy key (`openssl rand -hex 32`), update Render env vars, and have admins re-login.
5. **Evolution API / Invoice Provider Keys** (`PDFBOLT_API_KEY`, `SNAPRENDER_API_KEY`, WhatsApp instance `apikey` in `/admin/whatsapp.html`): Rotate if admin access may have been exposed.

---

## 4. Git Tag, `--no-ff` Merge & Rollback Commands

### Tag `main` & Merge (Preserves Individual Revertible Commits)
```bash
# 1. Create and push a rollback tag on main BEFORE merging
git checkout main
git pull origin main
git tag -a pre-refactor -m "Snapshot of main before refactor/cleanup merge"
git push origin pre-refactor

# 2. Merge refactor/cleanup with --no-ff (keeps every commit individually revertible)
git merge --no-ff refactor/cleanup -m "Merge branch 'refactor/cleanup' into main"
git push origin main
```

### Emergency Rollback Commands
```bash
# Option A (Preferred — safe on shared history): revert the merge commit on main
git checkout main
git pull origin main
git revert -m 1 HEAD
git push origin main

# Option B (Revert a single specific commit from refactor/cleanup without undoing the whole merge)
git revert <commit-hash>
git push origin main

# Option C (Restore exact pre-refactor state as a new commit on main)
git checkout main
git checkout pre-refactor -- .
git commit -m "revert: restore main to pre-refactor snapshot"
git push origin main
```

---

## 5. Post-Deploy Production Smoke Test

Run immediately after both Render and Cloudflare Pages finish deploying `main`:

- [ ] `GET /api/health` returns `200 OK`; `/api/seed/test` and `/api/seed/migrate-cloudinary` return `404`.
- [ ] Storefront `/` loads with products, collections, images, prices (`ج.م`), and `0` console errors.
- [ ] Product detail page (`/product/...`) loads options, variant pricing, and Add-to-Cart.
- [ ] `/checkout.html` loads governorates, calculates shipping fee & promotions, and shows payment methods.
- [ ] `/admin/login.html` logs in and redirects to `/admin/index.html` with KPIs loaded.
- [ ] `/admin/orders.html` & `/admin/order-details.html` load existing orders cleanly; invoice preview renders.
- [ ] `/admin/products.html` loads product list & thumbnails cleanly.
- [ ] `/admin/shipment.html` displays Egypt Post (no Bosta) and `/admin/settings.html` DB backup downloads valid JSON.
