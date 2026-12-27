import { handle } from "hono/aws-lambda";
import { createApp } from "./app.js";
import { getDb } from "./db/client.js";
import { AwsAdminMetricsProvider } from "./services/adminMetrics.js";
import { BedrockAiProvider, MockAiProvider } from "./services/bedrock.js";
import { PostgresInventoryRepository } from "./services/repository.js";
import { S3StorageService } from "./services/storage.js";

const mediaBucket = process.env.MEDIA_BUCKET;
if (!mediaBucket) {
  throw new Error("MEDIA_BUCKET environment variable is required.");
}

const appBaseUrl = process.env.APP_BASE_URL ?? "https://labels.example.com";
const extraAllowedOrigins = (process.env.APP_EXTRA_ORIGINS ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const parseLimit = (raw: string | undefined, fallback: number): number => {
  if (!raw || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};
const quotas = {
  monthlyVisionScans: parseLimit(process.env.MONTHLY_VISION_SCAN_LIMIT, 25),
  monthlyAskQueries: parseLimit(process.env.MONTHLY_ASK_LIMIT, 50),
};
const storage = new S3StorageService(mediaBucket);
const adminMetrics = new AwsAdminMetricsProvider(process.env.COGNITO_USER_POOL_ID, mediaBucket);
const adminEmails = (process.env.ADMIN_EMAILS ?? "")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);
const ai =
  process.env.LOCAL_MOCK_AI === "true"
    ? new MockAiProvider()
    : new BedrockAiProvider();

let cachedHandler: ReturnType<typeof handle> | null = null;

async function getHandler() {
  if (!cachedHandler) {
    const db = await getDb();
    const repo = new PostgresInventoryRepository(db, storage, appBaseUrl);
    const app = createApp({
      repo,
      storage,
      ai,
      adminMetrics,
      adminEmails,
      appBaseUrl,
      extraAllowedOrigins,
      quotas,
      localMode: false,
    });
    cachedHandler = handle(app);
  }
  return cachedHandler;
}

export const handler = async (
  event: Parameters<ReturnType<typeof handle>>[0],
  context: Parameters<ReturnType<typeof handle>>[1],
) => {
  const fn = await getHandler();
  return fn(event, context);
};
