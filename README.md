# Smart Labels

Self-printable QR stickers for storage bins paired with an Android-first mobile app, a desktop Web Print Studio, household sharing, insurance valuation exports, and AWS Bedrock AI cataloging.

## Architecture

100% TypeScript pnpm monorepo:

- `packages/shared` (`@smartlabels/shared`) — Crockford Base32 short-code generator/parser, Avery sheet & thermal roll label templates, and Zod schemas.
- `services/api` (`@smartlabels/api`) — Hono REST API running on AWS Lambda (Node.js 22 ARM64) outside the VPC via **Aurora PostgreSQL Serverless v2 (min 0 ACU) + RDS Data API**, **Amazon Bedrock** (Nova Pro vision + Ask Your House Q&A, Titan Embeddings V2), **S3** presigned uploads/exports, and **Cognito** JWT auth.
- `apps/web` (`@smartlabels/web`) — React 19 + Vite companion for Print Studio PDF generation, Containers, Ask Your House, Checked-Out tracking, Insurance PDF/CSV exports, Household Sharing, and Admin Reporting (`/admin`).
- `apps/mobile` (`@smartlabels/mobile`) — Expo / React Native Android app with QR scanning, Rapid-Fire Batch Packing Mode, Camera/Gallery AI cataloging, interactive SVG item pins, offline caching & sync queue, Check-In/Out, Ask AI, and Insurance PDF/CSV share sheet.
- `infra` (`@smartlabels/infra`) — AWS CDK stack (`SmartLabelsStack`) with Aurora Serverless v2 (`min 0 ACU`, deletion protection, `RETAIN`), NAT-free Lambda Data API access, CloudFront OAC + HTTP security headers, API Gateway throttling, and least-privilege IAM policies.

## Security Defaults

- Private S3 `MediaBucket` with Block Public Access, SSL enforcement, `RETAIN` policy, and origin-locked CORS.
- Aurora PostgreSQL Serverless v2 with `deletionProtection: true`, encrypted storage, and `RETAIN` policy.
- Cognito User Pool with `RETAIN` policy, email verification required for admin access (`email_verified`), and `GlobalSignOut` on logout.
- API Gateway HTTP API with Cognito JWT authorizer, unauthenticated `GET /health` and `OPTIONS /{proxy+}` preflight routes, origin-locked CORS, and stage throttling (50 burst / 25 req/s).
- CloudFront `ResponseHeadersPolicy` enforcing HSTS, CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and strict referrer policy.
- Strict input caps: raster-only photo uploads (`jpeg`/`png`/`webp`, 10 MB max for AI analysis), max 100 items per batch save, atomic workspace invite redemption, and CSV formula injection neutralization.

## Local Development

```bash
pnpm install
pnpm --filter @smartlabels/shared build

# Start mock API (no AWS required)
LOCAL_MOCK_AI=true pnpm --filter @smartlabels/api dev

# Start web companion
VITE_API_URL=http://localhost:8787 VITE_COGNITO_CLIENT_ID="" pnpm --filter @smartlabels/web dev
```

Run checks:

```bash
pnpm typecheck
pnpm test
pnpm build
```

## Deploy to AWS

Configure your AWS CLI credentials (e.g., `aws sso login --profile myprofile`), then deploy:

```bash
cd infra
ADMIN_EMAILS="you@example.com" npx cdk diff SmartLabelsStack --profile myprofile
ADMIN_EMAILS="you@example.com" npx cdk deploy SmartLabelsStack --profile myprofile --outputs-file cdk-outputs.json
```

Run the idempotent Aurora schema migration Lambda (reported as `MigrateFunctionName` in `cdk-outputs.json`):

```bash
aws lambda invoke --function-name <MigrateFunctionName> --payload '{}' out.json --profile myprofile
```

Build and deploy the Web Companion:

```bash
VITE_API_URL="https://<api-id>.execute-api.<region>.amazonaws.com" \
VITE_COGNITO_CLIENT_ID="<user-pool-client-id>" \
VITE_COGNITO_REGION="<region>" \
VITE_ANDROID_SHA256_FINGERPRINT="<optional-apk-cert-sha256>" \
pnpm --filter @smartlabels/web build

aws s3 sync apps/web/dist s3://<web-bucket-name> --delete --profile myprofile
aws cloudfront create-invalidation --distribution-id <distribution-id> --paths "/*" --profile myprofile
```

## Android Build (EAS)

Copy `apps/mobile/.env.example` to `apps/mobile/.env` (or configure EAS Environment Variables) with your deployed API URL, Cognito client ID, CloudFront domain, and EAS project ID. `apps/mobile/app.config.ts` injects them dynamically at build time.

```bash
cd apps/mobile
npx eas-cli build --platform android --profile preview
```

## License

MIT
