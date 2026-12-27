import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { LocalAdminMetricsProvider } from "./services/adminMetrics.js";
import { BedrockAiProvider, MockAiProvider } from "./services/bedrock.js";
import { InMemoryInventoryRepository } from "./services/repository.js";
import { LocalStorageService } from "./services/storage.js";

function mimeFromKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return "application/octet-stream";
}

async function main() {
  const port = Number(process.env.PORT ?? 8787);
  const publicBaseUrl = process.env.PUBLIC_API_URL ?? `http://localhost:${port}`;
  const appBaseUrl = process.env.APP_BASE_URL ?? "http://localhost:5173";
  const storageRoot = path.resolve(process.cwd(), ".local-storage");
  const useMockAi = process.env.LOCAL_MOCK_AI !== "false";
  const seedDemo = process.env.SEED_DEMO !== "false";

  const storage = new LocalStorageService(storageRoot, publicBaseUrl);
  const repo = new InMemoryInventoryRepository(storage, appBaseUrl);
  const ai = useMockAi ? new MockAiProvider() : new BedrockAiProvider();
  const adminMetrics = new LocalAdminMetricsProvider(storageRoot);

  if (seedDemo) {
    await repo.seedDemoData("dev-user");
  }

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

  const app = createApp({
    repo,
    storage,
    ai,
    adminMetrics,
    adminEmails: ["dev-user@local.dev"],
    appBaseUrl,
    extraAllowedOrigins,
    quotas,
    localMode: true,
  });

  // Serve & accept presigned-style local uploads under /local-files/*
  app.put("/local-files/*", async (c) => {
    const rawKey = decodeURI(c.req.path.replace(/^\/local-files\//, ""));
    const contentType = c.req.header("content-type") ?? mimeFromKey(rawKey);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    await storage.putObject(rawKey, bytes, contentType);
    return c.json({ ok: true, key: rawKey });
  });

  app.get("/local-files/*", async (c) => {
    const rawKey = decodeURI(c.req.path.replace(/^\/local-files\//, ""));
    try {
      const bytes = await storage.getObjectBytes(rawKey);
      return c.body(bytes.slice().buffer, 200, {
        "Content-Type": mimeFromKey(rawKey),
        "Cache-Control": "public, max-age=300",
      });
    } catch {
      return c.json({ error: "File not found" }, 404);
    }
  });

  serve(
    {
      fetch: app.fetch,
      port,
    },
    (info) => {
      console.log(
        `Smart Labels API dev server listening at http://localhost:${info.port} (mockAI=${useMockAi}, seedDemo=${seedDemo})`,
      );
    },
  );
}

main().catch((err) => {
  console.error("Failed to start dev server:", err);
  process.exit(1);
});
