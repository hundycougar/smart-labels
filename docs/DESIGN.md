# Smart Labels V1 Design & Architecture

## 1. Overview

Smart Labels is an all-TypeScript, Android-first home organization system that pairs self-printable QR code stickers (Avery sheets and thermal rolls) with AWS-native AI visual cataloging and hybrid semantic + fuzzy search.

V1 delivers a lean single-user core loop built on a multi-tenant-ready AWS foundation so V2 household sharing, billing, and iOS distribution require additive changes rather than schema rewrites.

## 2. Architecture

| Layer | Technology | Purpose |
| --- | --- | --- |
| Mobile App | React Native + Expo (TypeScript, Android-first) | QR scanning, camera capture, on-device resize, interactive SVG photo pins, Android Print & Share Sheet |
| Web Companion | React 19 + Vite + TypeScript (S3 + CloudFront) | Desktop Print Studio, `/l/:shortCode` fallback, Android App Links (`/.well-known/assetlinks.json`) |
| Shared Package | `@smartlabels/shared` (Zod + TS) | Domain schemas, API contracts, Crockford Base32 short codes, exact label geometry |
| API & Compute | Node.js 22 Lambda (ARM64) + Hono + API Gateway HTTP API | REST API, Cognito JWT auth, server-side PDF generation (`pdf-lib` + `qrcode`), Bedrock orchestration |
| Database | Aurora PostgreSQL 16 Serverless v2 + Drizzle ORM | `min_capacity = 0` ACU auto-pause, `pgvector` HNSW cosine search, `pg_trgm` GIN fuzzy search |
| Storage | Amazon S3 (private bucket) | Presigned PUT/GET for `photos/full/`, `photos/thumbs/`, and auto-expiring `pdfs/temp/` (1-day lifecycle) |
| AI Vision | Amazon Bedrock — Amazon Nova (`us.amazon.nova-pro-v1:0`) | Structured extraction via Converse API `toolConfig`, explicit `maxTokens`, normalized `0..1000` bounding boxes |
| Embeddings | Amazon Bedrock — Titan Embeddings V2 (`amazon.titan-embed-text-v2:0`) | 512-dim normalized vectors for semantic search |
| Auth | Amazon Cognito User Pool | Email sign-in, native HTTP API JWT authorizer |
| Infrastructure | AWS CDK v2 (TypeScript) | Reproducible single-stack deployment |

Note on `BEDROCK_VISION_MODEL_ID`: Swap to `us.amazon.nova-lite-v1:0` (or verify available profiles with `aws bedrock list-inference-profiles --region us-east-1`) for cost/speed comparison without code changes.

## 3. Monorepo Layout

```text
homeOrganizationPhoneApp/
├── packages/shared/     # Zod schemas, TS types, short codes, Avery/thermal templates
├── services/api/        # Hono API, Drizzle schema + SQL migration, Bedrock, pdf-lib, storage
├── infra/               # AWS CDK TypeScript stack
├── apps/web/            # React + Vite Desktop Print Studio & Android App Links host
├── apps/mobile/         # Android-first Expo + React Native app
└── docs/DESIGN.md       # This specification
```

## 4. Multi-Tenant-Ready Data Model

Every core entity includes `workspace_id`. In V1, each authenticated user automatically maps to a personal workspace (`ws-<sub-prefix>` or UUID row keyed by `owner_user_id`), keeping V2 multi-member household sharing purely additive.

- `workspaces (id, name, owner_user_id, created_at)`
- `locations (id, workspace_id, parent_id, name, created_at)`
- `labels (id, workspace_id, short_code UNIQUE, status, batch_id, created_at)`
  - Status lifecycle: `unclaimed` -> `claimed` -> `unclaimed` (reusable on unlink) or `retired`.
- `containers (id, workspace_id, label_id UNIQUE, location_id, name, notes, cover_photo_id, created_at, updated_at)`
- `photos (id, workspace_id, container_id, s3_key, thumb_s3_key, width, height, ai_status, ai_model, ai_raw_json, created_at)`
- `items (id, workspace_id, container_id, source_photo_id, name, quantity, category, tags, notes, source, bbox_json, search_text, embedding vector(512), created_at, updated_at)`

Hybrid search combines semantic cosine similarity (`pgvector` HNSW), trigram fuzzy similarity (`pg_trgm` GIN), and exact label/name boost in a single SQL query:

```text
score = 0.55 * cosine_similarity(embedding, query_embedding)
      + 0.35 * trigram_similarity(search_text, query)
      + 0.10 * exact_code_or_name_boost
```

## 5. Interactive Photo Pins & Multi-Photo AI Contract

- Bedrock returns `bbox: { x1, y1, x2, y2 }` normalized to a `0..1000` coordinate space so overlays scale identically across Android, web, and high-DPI screens.
- Invalid or out-of-range coordinates are clamped to `0..1000` and dropped if degenerate (`x1 >= x2` or `y1 >= y2`), keeping the rest of the scan intact.
- Default canvas displays clean numbered pins at each box center `(cx, cy)`.
- Selecting a pin or list row illuminates its translucent bounding box and syncs selection bidirectionally.
- Clicking/tapping empty space on a photo drops a manual pin and opens a quick-add form with centered coordinates.
- Multi-photo deduplication: when analyzing Photo #2+, the API sends the container's existing confirmed item list (`id, name, quantity`) to Nova and asks for only `newItems` and `quantityUpdates` referencing existing item IDs.
- All Bedrock calls set explicit `inferenceConfig.maxTokens` (2048) and adaptive retries (`maxAttempts: 5, retryMode: "adaptive"`).

## 6. Printable Label Templates & Android App Links

Short codes use an 8-character Crockford Base32 alphabet (excluding `I, L, O, U`), formatted `XXXX-XXXX`. QR codes encode `https://<app-domain>/l/<shortCode>` with Error Correction level `Q` (25% recovery).

Sheet templates (US Letter, 612 x 792 pt):
- `avery_5163`: 2" x 4" (2 x 5, 10/sheet)
- `avery_5160`: 1" x 2.625" (3 x 10, 30/sheet)
- `avery_22806`: 2" x 2" (3 x 4, 12/sheet)
- `letter_grid_12`: 2" x 2.25" cut-line grid (3 x 4, 12/sheet, dashed trim guides)

Thermal templates (1 label per PDF page):
- `thermal_4x6`: 4" x 6"
- `thermal_3x2`: 3" x 2"
- `thermal_2_25x1_25`: 2.25" x 1.25"
- `thermal_2x1`: 2" x 1"

Android App Links:
- Web companion serves `/.well-known/assetlinks.json` referencing package `com.smartlabels.app`.
- Replace `REPLACE_WITH_ANDROID_SHA256_FINGERPRINT` in `apps/web/public/.well-known/assetlinks.json` with your signing certificate fingerprint from Play App Signing or EAS credentials.
- `apps/mobile/app.json` registers `intentFilters` with `autoVerify: true` for `/l/*`.

## 7. API Endpoints

- `GET /health` — Unauthenticated liveness check
- `POST /labels/batches` — Allocate `N` unclaimed labels and generate PDF (returns presigned download URL)
- `GET /labels/:shortCode` — Resolve scanned QR code (`unclaimed` or `claimed` with container details)
- `POST /labels/:shortCode/unlink` — Release sticker back to `unclaimed` for reuse
- `GET /locations`, `POST /locations` — List and create storage locations
- `GET /containers`, `POST /containers`, `GET /containers/:id`, `PATCH /containers/:id`, `DELETE /containers/:id`
- `POST /containers/:id/photos/upload-url` — Create photo record and return presigned full + thumbnail PUT URLs
- `POST /containers/:id/photos/:photoId/analyze` — Run Bedrock Nova vision (deduped against existing items)
- `PUT /containers/:id/items/batch` — Save reviewed AI + manual items and generate Titan Embeddings V2 vectors
- `GET /search?q=...` — Hybrid semantic + fuzzy + exact search

## 8. V1 to V2 SaaS Launch Checklist

- Add `workspace_members` table (`owner | editor | viewer`) and invite flow for household sharing.
- Add RevenueCat (Google Play Billing + Apple IAP) and Stripe (web/sticker packs) with webhook-backed `usage_ledger` scan quotas.
- Place AWS WAF in front of CloudFront / REST API if per-client usage plans or bot protection are required.
- Bump Aurora Serverless v2 `serverlessV2MinCapacity` from `0` to `0.5` ACU to eliminate auto-pause resume lag for public traffic.
- Add Sign in with Google (and Sign in with Apple before iOS App Store submission).
- Configure real custom domain, ACM certificates, Route 53 records, and `assetlinks.json` SHA-256 fingerprint.

## 9. Local Development & AWS Deployment Runbook

### Local Development (No AWS Required)

```bash
pnpm install
pnpm typecheck
pnpm test

# Terminal 1: local API (in-memory DB, local file storage, deterministic mock AI, seeded demo container)
pnpm dev:api

# Terminal 2: web companion & Print Studio on http://localhost:5173
pnpm dev:web

# Terminal 3 (optional): Expo Android app
EXPO_PUBLIC_API_URL=http://<your-lan-ip>:8787 EXPO_PUBLIC_DEV_BYPASS_AUTH=true pnpm dev:mobile
```

### AWS Deployment

```bash
# 1. Authenticate with AWS CLI v2
aws sso login   # or: aws login

# 2. Verify available Bedrock inference profiles in your target region
aws bedrock list-inference-profiles --region us-east-1

# 3. Bootstrap and deploy CDK stack
cd infra
pnpm cdk bootstrap aws://<ACCOUNT_ID>/us-east-1
pnpm cdk synth --strict
pnpm cdk deploy

# 4. Run database migration (services/api/src/db/migrations/0001_init.sql)
# Connect to Aurora via bastion / SSM session / RDS Query Editor and execute 0001_init.sql

# 5. Build and upload apps/web/dist to WebBucket and invalidate CloudFront
```
