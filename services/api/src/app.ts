import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  AskHouseRequestSchema,
  BatchSaveItemsRequestSchema,
  CheckOutItemRequestSchema,
  CreateContainerRequestSchema,
  CreateInviteRequestSchema,
  CreateLabelBatchRequestSchema,
  CreateLocationRequestSchema,
  CreateWorkspaceRequestSchema,
  ExportInventoryRequestSchema,
  JoinWorkspaceRequestSchema,
  UpdateContainerRequestSchema,
  UploadPhotoUrlRequestSchema,
  normalizeShortCode,
  type LabelLookupResponse,
  type UsageComponent,
  type UsageQuotaResponse,
  type WorkspaceRole,
} from "@smartlabels/shared";
import { isDatabaseResumingError } from "./db/client.js";
import type { AdminMetricsProvider } from "./services/adminMetrics.js";
import type { AiProvider } from "./services/bedrock.js";
import {
  computeBundleTotals,
  generateInventoryCsv,
  generateInventoryPdf,
} from "./services/export.js";
import { generateLabelsPdf } from "./services/pdf.js";
import {
  buildSearchText,
  type InventoryRepository,
} from "./services/repository.js";
import type { StorageService } from "./services/storage.js";

export interface AppDependencies {
  repo: InventoryRepository;
  storage: StorageService;
  ai: AiProvider;
  appBaseUrl: string;
  extraAllowedOrigins?: string[];
  quotas?: {
    monthlyVisionScans?: number;
    monthlyAskQueries?: number;
  };
  localMode?: boolean;
  adminMetrics?: AdminMetricsProvider;
  adminEmails?: string[];
}

function getMonthlyQuotaWindow(now: Date = new Date()): {
  periodStart: string;
  periodEnd: string;
} {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return {
    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),
  };
}

function isAdminEmail(
  userEmail: string | null,
  emailVerified: boolean,
  localMode: boolean | undefined,
  adminEmails: string[] | undefined,
): boolean {
  const allow = (adminEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean);
  const normalized = userEmail?.trim().toLowerCase() ?? "";
  if (localMode) {
    if (!normalized || normalized === "dev-user@local.dev") return true;
  }
  return emailVerified && normalized.length > 0 && allow.includes(normalized);
}

type AppVariables = {
  userId: string;
  userEmail: string | null;
  emailVerified: boolean;
  workspaceId: string;
  workspaceRole: WorkspaceRole;
};

interface ApiGatewayEventContext {
  requestContext?: {
    authorizer?: {
      jwt?: {
        claims?: Record<string, unknown>;
      };
    };
  };
}

function extFromContentType(contentType: string): string {
  if (contentType === "image/png") return "png";
  if (contentType === "image/webp") return "webp";
  return "jpg";
}

function mimeFromKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

const MAX_ANALYZE_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export function createApp(deps: AppDependencies) {
  const app = new Hono<{ Variables: AppVariables; Bindings: { event?: ApiGatewayEventContext } }>();

  const trackUsage = async (
    c: { get: (k: "userId" | "userEmail" | "workspaceId") => string | null },
    entry: {
      component: UsageComponent;
      action: string;
      status?: "ok" | "error";
      units?: number;
      durationMs?: number | null;
      skipWorkspace?: boolean;
    },
  ) => {
    try {
      await deps.repo.recordUsageEvent({
        userId: c.get("userId") ?? "unknown",
        userEmail: c.get("userEmail"),
        workspaceId: entry.skipWorkspace ? null : c.get("workspaceId"),
        component: entry.component,
        action: entry.action,
        status: entry.status ?? "ok",
        units: entry.units ?? 1,
        durationMs: entry.durationMs ?? null,
      });
    } catch (err) {
      console.error("Usage telemetry insert failed:", err);
    }
  };

  app.use(
    "*",
    cors({
      origin: deps.localMode ? "*" : [deps.appBaseUrl, ...(deps.extraAllowedOrigins ?? [])],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization", "x-dev-user-id", "X-Workspace-Id"],
      exposeHeaders: ["Retry-After"],
      maxAge: 600,
    }),
  );

  // Lightweight structured request logging (no headers, tokens, emails, or bodies)
  app.use("*", async (c, next) => {
    if (c.req.method === "OPTIONS") {
      return next();
    }
    const startedAt = Date.now();
    await next();
    const status = c.res.status;
    if (c.req.method === "GET" && c.req.path === "/health" && status === 200) {
      return;
    }
    const entry = JSON.stringify({
      event: "http_request",
      method: c.req.method,
      path: c.req.path,
      status,
      durationMs: Date.now() - startedAt,
    });
    if (status >= 500) {
      console.error(entry);
    } else if (status >= 400) {
      console.warn(entry);
    } else {
      console.log(entry);
    }
  });

  const defaultVisionLimit = deps.quotas?.monthlyVisionScans ?? 25;
  const defaultAskLimit = deps.quotas?.monthlyAskQueries ?? 50;

  const buildUserQuota = async (c: {
    get: {
      (k: "userId"): string;
      (k: "userEmail"): string | null;
      (k: "emailVerified"): boolean;
    };
  }): Promise<UsageQuotaResponse> => {
    const userId = c.get("userId");
    const admin = isAdminEmail(
      c.get("userEmail"),
      c.get("emailVerified"),
      deps.localMode,
      deps.adminEmails,
    );
    const { periodStart, periodEnd } = getMonthlyQuotaWindow();
    const [visionScansUsed, askQueriesUsed] = await Promise.all([
      deps.repo.countUserUsageSince(userId, "bedrock_vision", periodStart),
      deps.repo.countUserUsageSince(userId, "bedrock_ask", periodStart),
    ]);
    const normalizeLimit = (val: number): number | null => (val > 0 ? val : null);
    return {
      plan: admin ? "admin" : "free",
      periodStart,
      periodEnd,
      visionScansUsed,
      visionScansLimit: admin ? null : normalizeLimit(defaultVisionLimit),
      askQueriesUsed,
      askQueriesLimit: admin ? null : normalizeLimit(defaultAskLimit),
    };
  };

  app.get("/health", (c) => {
    return c.json({
      ok: true,
      service: "smartlabels-api",
      localMode: Boolean(deps.localMode),
      timestamp: new Date().toISOString(),
    });
  });

  // Auth & workspace resolution middleware
  app.use("*", async (c, next) => {
    const path = c.req.path;
    if (path === "/health" || path.startsWith("/local-files/")) {
      return next();
    }

    let userId: string | null = null;
    let userEmail: string | null = null;
    let emailVerified = false;
    const claims = c.env?.event?.requestContext?.authorizer?.jwt?.claims;
    if (claims && typeof claims.sub === "string" && claims.sub.length > 0) {
      userId = claims.sub;
      userEmail = typeof claims.email === "string" ? claims.email : null;
      emailVerified = claims.email_verified !== false && claims.email_verified !== "false";
    } else if (deps.localMode) {
      userId = c.req.header("x-dev-user-id") ?? "dev-user";
      userEmail = `${userId}@local.dev`;
      emailVerified = true;
    }

    if (!userId) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    c.set("userId", userId);
    c.set("userEmail", userEmail);
    c.set("emailVerified", emailVerified);

    // Account deletion & admin routes run directly against userId without provisioning a workspace
    if ((path === "/account" && c.req.method === "DELETE") || path.startsWith("/admin/")) {
      return next();
    }

    // Always ensure user has at least one workspace
    const defaultWs = await deps.repo.ensureWorkspaceForUser(userId, userEmail);

    // Workspace management routes resolve membership explicitly inside handlers
    if (path === "/workspaces" || path.startsWith("/workspaces/")) {
      c.set("workspaceId", defaultWs.id);
      c.set("workspaceRole", defaultWs.role);
      return next();
    }

    const requestedWsId = c.req.header("x-workspace-id")?.trim();
    if (requestedWsId) {
      const membership = await deps.repo.getMembership(requestedWsId, userId);
      if (!membership) {
        return c.json({ error: "Forbidden: not a member of this workspace." }, 403);
      }
      c.set("workspaceId", requestedWsId);
      c.set("workspaceRole", membership.role);
    } else {
      c.set("workspaceId", defaultWs.id);
      c.set("workspaceRole", defaultWs.role);
    }

    // Read-only enforcement for viewer role on inventory mutation endpoints
    // (POST /ask and POST /exports/inventory are read-only queries)
    const isReadOnlyPost =
      c.req.method === "POST" && (path === "/ask" || path === "/exports/inventory");
    if (
      c.get("workspaceRole") === "viewer" &&
      ["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method) &&
      !isReadOnlyPost
    ) {
      return c.json({ error: "Forbidden: viewer role is read-only." }, 403);
    }

    return next();
  });

  app.get("/usage/quota", async (c) => {
    const quota = await buildUserQuota(c);
    return c.json(quota);
  });

  // ---- Workspaces & Household Sharing ----
  app.get("/workspaces", async (c) => {
    const workspaces = await deps.repo.listWorkspacesForUser(c.get("userId"));
    return c.json({ workspaces });
  });

  app.post("/workspaces", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CreateWorkspaceRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }
    const workspace = await deps.repo.createWorkspace(
      c.get("userId"),
      c.get("userEmail"),
      parsed.data.name,
    );
    return c.json({ workspace }, 201);
  });

  app.get("/workspaces/:id/members", async (c) => {
    const wsId = c.req.param("id");
    const membership = await deps.repo.getMembership(wsId, c.get("userId"));
    if (!membership) {
      return c.json({ error: "Forbidden: not a member of this workspace." }, 403);
    }
    const members = await deps.repo.listWorkspaceMembers(wsId);
    return c.json({ members });
  });

  app.post("/workspaces/:id/invites", async (c) => {
    const wsId = c.req.param("id");
    const membership = await deps.repo.getMembership(wsId, c.get("userId"));
    if (!membership || membership.role !== "owner") {
      return c.json({ error: "Forbidden: only workspace owners can create invites." }, 403);
    }
    const body = await c.req.json().catch(() => ({}));
    const parsed = CreateInviteRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }
    const invite = await deps.repo.createWorkspaceInvite(
      wsId,
      c.get("userId"),
      parsed.data.role,
      parsed.data.maxUses,
    );
    return c.json({ invite }, 201);
  });

  app.delete("/workspaces/:id/members/:memberUserId", async (c) => {
    const wsId = c.req.param("id");
    const targetUserId = c.req.param("memberUserId");
    const currentUserId = c.get("userId");
    const membership = await deps.repo.getMembership(wsId, currentUserId);
    if (!membership) {
      return c.json({ error: "Forbidden" }, 403);
    }
    const isSelfLeave = targetUserId === currentUserId;
    if (!isSelfLeave && membership.role !== "owner") {
      return c.json({ error: "Forbidden: only workspace owners can remove members." }, 403);
    }

    const members = await deps.repo.listWorkspaceMembers(wsId);
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) {
      return c.json({ error: "Member not found" }, 404);
    }
    if (target.role === "owner") {
      const ownerCount = members.filter((m) => m.role === "owner").length;
      if (ownerCount <= 1) {
        return c.json({ error: "Cannot remove the sole owner of a workspace." }, 400);
      }
    }

    await deps.repo.removeWorkspaceMember(wsId, targetUserId);
    return c.json({ removed: true });
  });

  app.post("/workspaces/join", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = JoinWorkspaceRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }
    try {
      const workspace = await deps.repo.joinWorkspaceByInviteCode(
        c.get("userId"),
        c.get("userEmail"),
        parsed.data.inviteCode,
      );
      return c.json({ workspace }, 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to join workspace" },
        400,
      );
    }
  });

  // ---- Labels ----
  app.post("/labels/batches", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CreateLabelBatchRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }

    const workspaceId = c.get("workspaceId");
    const batchId = `batch-${randomUUID().slice(0, 8)}`;
    const labels = await deps.repo.createLabelBatch(workspaceId, parsed.data.count, batchId);

    const pdfBytes = await generateLabelsPdf({
      templateId: parsed.data.templateId,
      shortCodes: labels.map((l) => l.shortCode),
      appBaseUrl: deps.appBaseUrl,
      prefix: parsed.data.prefix,
    });

    const pdfKey = `pdfs/temp/${workspaceId}/${batchId}.pdf`;
    await deps.storage.putObject(pdfKey, pdfBytes, "application/pdf");
    const pdfUrl = await deps.storage.getDownloadUrl(pdfKey, 3600);

    await trackUsage(c, {
      component: "labels_pdf",
      action: "create_batch",
      units: labels.length,
    });

    return c.json(
      {
        batchId,
        templateId: parsed.data.templateId,
        labels,
        pdfUrl,
      },
      201,
    );
  });

  app.get("/labels/:shortCode", async (c) => {
    let normalized: string;
    try {
      normalized = normalizeShortCode(c.req.param("shortCode"));
    } catch {
      return c.json({ error: "Invalid label short code" }, 400);
    }

    const workspaceId = c.get("workspaceId");
    const label = await deps.repo.getLabelByShortCode(workspaceId, normalized);
    if (!label) {
      return c.json({ error: `Label ${normalized} not found` }, 404);
    }

    if (label.status === "claimed") {
      const container = await deps.repo.getContainerDetailByLabelId(workspaceId, label.id);
      if (container) {
        const res: LabelLookupResponse = { status: "claimed", label, container };
        return c.json(res);
      }
      const res: LabelLookupResponse = {
        status: "unclaimed",
        label: { ...label, status: "unclaimed" },
      };
      return c.json(res);
    }

    if (label.status === "retired") {
      const res: LabelLookupResponse = { status: "retired", label };
      return c.json(res);
    }

    const res: LabelLookupResponse = { status: "unclaimed", label };
    return c.json(res);
  });

  app.post("/labels/:shortCode/unlink", async (c) => {
    let normalized: string;
    try {
      normalized = normalizeShortCode(c.req.param("shortCode"));
    } catch {
      return c.json({ error: "Invalid label short code" }, 400);
    }
    const workspaceId = c.get("workspaceId");
    const updated = await deps.repo.unlinkLabel(workspaceId, normalized);
    if (!updated) {
      return c.json({ error: `Label ${normalized} not found` }, 404);
    }
    return c.json({ label: updated });
  });

  // ---- Locations & Containers ----
  app.get("/locations", async (c) => {
    const locations = await deps.repo.listLocations(c.get("workspaceId"));
    return c.json({ locations });
  });

  app.post("/locations", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CreateLocationRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }
    const location = await deps.repo.createLocation(
      c.get("workspaceId"),
      parsed.data.name,
      parsed.data.parentId ?? null,
    );
    return c.json({ location }, 201);
  });

  app.get("/containers", async (c) => {
    const containers = await deps.repo.listContainers(c.get("workspaceId"));
    await trackUsage(c, { component: "inventory_api", action: "list_containers" });
    return c.json({ containers });
  });

  app.post("/containers", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CreateContainerRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }
    try {
      const container = await deps.repo.createContainer(c.get("workspaceId"), parsed.data);
      return c.json({ container }, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to create container";
      return c.json({ error: message }, 409);
    }
  });

  app.get("/containers/:id", async (c) => {
    const container = await deps.repo.getContainerDetail(c.get("workspaceId"), c.req.param("id"));
    if (!container) return c.json({ error: "Container not found" }, 404);
    return c.json({ container });
  });

  app.patch("/containers/:id", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateContainerRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }
    try {
      const container = await deps.repo.updateContainer(
        c.get("workspaceId"),
        c.req.param("id"),
        parsed.data,
      );
      if (!container) return c.json({ error: "Container not found" }, 404);
      return c.json({ container });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to update container" },
        400,
      );
    }
  });

  app.delete("/containers/:id", async (c) => {
    const deleted = await deps.repo.deleteContainer(c.get("workspaceId"), c.req.param("id"));
    if (!deleted) return c.json({ error: "Container not found" }, 404);
    return c.json({ deleted: true });
  });

  // ---- Photos & AI Analysis ----
  app.post("/containers/:id/photos/upload-url", async (c) => {
    const workspaceId = c.get("workspaceId");
    const containerId = c.req.param("id");
    const container = await deps.repo.getContainerDetail(workspaceId, containerId);
    if (!container) return c.json({ error: "Container not found" }, 404);

    const body = await c.req.json().catch(() => ({}));
    const parsed = UploadPhotoUrlRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }

    const ext = extFromContentType(parsed.data.contentType);
    const stamp = `${Date.now()}-${randomUUID().slice(0, 8)}`;
    const s3Key = `photos/full/${workspaceId}/${containerId}/${stamp}.${ext}`;
    const thumbS3Key = `photos/thumbs/${workspaceId}/${containerId}/${stamp}.${ext}`;

    const photo = await deps.repo.createPhotoRecord(workspaceId, containerId, {
      s3Key,
      thumbS3Key,
      width: parsed.data.width ?? null,
      height: parsed.data.height ?? null,
    });

    const [fullUploadUrl, thumbUploadUrl, fullUrl, thumbUrl] = await Promise.all([
      deps.storage.getUploadUrl(s3Key, parsed.data.contentType, 600),
      deps.storage.getUploadUrl(thumbS3Key, parsed.data.contentType, 600),
      deps.storage.getDownloadUrl(s3Key, 3600),
      deps.storage.getDownloadUrl(thumbS3Key, 3600),
    ]);

    await trackUsage(c, { component: "storage_photos", action: "upload_url", units: 1 });

    return c.json(
      {
        photoId: photo.id,
        fullUploadUrl,
        thumbUploadUrl,
        fullUrl,
        thumbUrl,
      },
      201,
    );
  });

  app.post("/containers/:id/photos/:photoId/analyze", async (c) => {
    const workspaceId = c.get("workspaceId");
    const containerId = c.req.param("id");
    const photoId = c.req.param("photoId");

    const container = await deps.repo.getContainerDetail(workspaceId, containerId);
    if (!container) return c.json({ error: "Container not found" }, 404);

    const photo = await deps.repo.getPhotoRecord(workspaceId, containerId, photoId);
    if (!photo) return c.json({ error: "Photo not found" }, 404);

    const quota = await buildUserQuota(c);
    if (quota.visionScansLimit !== null && quota.visionScansUsed >= quota.visionScansLimit) {
      return c.json(
        {
          error: `Monthly AI photo scan limit reached (${quota.visionScansUsed}/${quota.visionScansLimit}). Limit resets on the 1st of next month.`,
          code: "QUOTA_EXCEEDED",
          quota,
        },
        429,
      );
    }

    const t0 = Date.now();
    try {
      if (photo.s3Key.toLowerCase().endsWith(".svg")) {
        return c.json({ error: "SVG images are not supported for AI analysis." }, 400);
      }
      const objSize = await deps.storage.getObjectSize(photo.s3Key);
      if (objSize !== null && objSize > MAX_ANALYZE_IMAGE_BYTES) {
        return c.json({ error: "Image exceeds the 10 MB analysis limit." }, 413);
      }
      const imageBytes = await deps.storage.getObjectBytes(photo.s3Key);
      if (imageBytes.byteLength > MAX_ANALYZE_IMAGE_BYTES) {
        return c.json({ error: "Image exceeds the 10 MB analysis limit." }, 413);
      }
      const mimeType = mimeFromKey(photo.s3Key);
      const existingItems = container.items.map((it) => ({
        id: it.id,
        name: it.name,
        quantity: it.quantity,
      }));

      const result = await deps.ai.analyzeContainerPhoto({
        imageBytes,
        mimeType,
        existingItems,
      });

      await deps.repo.markPhotoAnalysis(
        workspaceId,
        photo.id,
        "completed",
        result.modelId,
        result.rawPayload,
      );

      await trackUsage(c, {
        component: "bedrock_vision",
        action: "analyze_photo",
        status: "ok",
        units: 1,
        durationMs: Date.now() - t0,
      });

      return c.json({
        photoId: photo.id,
        modelId: result.modelId,
        suggestedContainerName: result.suggestedContainerName,
        newItems: result.newItems,
        quantityUpdates: result.quantityUpdates,
      });
    } catch (err) {
      await deps.repo.markPhotoAnalysis(workspaceId, photo.id, "failed", null, {
        error: err instanceof Error ? err.message : "Analysis failed",
      });
      await trackUsage(c, {
        component: "bedrock_vision",
        action: "analyze_photo",
        status: "error",
        units: 1,
        durationMs: Date.now() - t0,
      });
      return c.json(
        { error: err instanceof Error ? err.message : "AI photo analysis failed" },
        500,
      );
    }
  });

  // ---- Items & Hybrid Search ----
  app.put("/containers/:id/items/batch", async (c) => {
    const workspaceId = c.get("workspaceId");
    const containerId = c.req.param("id");
    const container = await deps.repo.getContainerDetail(workspaceId, containerId);
    if (!container) return c.json({ error: "Container not found" }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = BatchSaveItemsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }

    const enriched = await Promise.all(
      parsed.data.items.map(async (it) => {
        const searchText = buildSearchText(it, container.name, container.labelCode);
        const embedding = await deps.ai.embedText(searchText);
        return { ...it, searchText, embedding };
      }),
    );

    const items = await deps.repo.saveItemsBatch(
      workspaceId,
      containerId,
      parsed.data.mode,
      enriched,
    );
    await trackUsage(c, {
      component: "bedrock_embed",
      action: "embed_items",
      units: parsed.data.items.length,
    });
    await trackUsage(c, {
      component: "inventory_api",
      action: "save_items_batch",
      units: 1,
    });
    return c.json({ items });
  });

  app.get("/search", async (c) => {
    const query = (c.req.query("q") ?? "").trim();
    if (!query) {
      return c.json({ query: "", hits: [] });
    }
    const embedding = await deps.ai.embedText(query);
    const hits = await deps.repo.hybridSearch({
      workspaceId: c.get("workspaceId"),
      query,
      embedding,
      limit: 25,
    });
    await trackUsage(c, { component: "bedrock_embed", action: "embed_query", units: 1 });
    await trackUsage(c, { component: "search", action: "hybrid_search", units: 1 });
    return c.json({ query, hits });
  });

  // ---- Phase 2: Check-In / Check-Out, Ask Your House, Export & Account Deletion ----
  app.post("/containers/:id/items/:itemId/checkout", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CheckOutItemRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }
    const updated = await deps.repo.setItemCheckout(
      c.get("workspaceId"),
      c.req.param("id"),
      c.req.param("itemId"),
      parsed.data.checkedOutTo,
    );
    if (!updated) {
      return c.json({ error: "Item not found" }, 404);
    }
    return c.json({ item: updated });
  });

  app.get("/items/checked-out", async (c) => {
    const items = await deps.repo.listCheckedOutItems(c.get("workspaceId"));
    return c.json({ items });
  });

  app.post("/ask", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = AskHouseRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }

    const quota = await buildUserQuota(c);
    if (quota.askQueriesLimit !== null && quota.askQueriesUsed >= quota.askQueriesLimit) {
      return c.json(
        {
          error: `Monthly Ask AI query limit reached (${quota.askQueriesUsed}/${quota.askQueriesLimit}). Limit resets on the 1st of next month.`,
          code: "QUOTA_EXCEEDED",
          quota,
        },
        429,
      );
    }

    const question = parsed.data.question;
    const embedding = await deps.ai.embedText(question);
    const hits = await deps.repo.hybridSearch({
      workspaceId: c.get("workspaceId"),
      query: question,
      embedding,
      limit: 15,
    });

    const contextItems = hits.map((h) => ({
      itemId: h.itemId,
      itemName: h.itemName,
      quantity: h.quantity,
      category: h.category,
      tags: h.tags,
      containerId: h.containerId,
      containerName: h.containerName,
      labelCode: h.labelCode,
      locationPath: h.locationPath,
      checkedOutTo: h.checkedOutTo ?? null,
      score: h.score,
    }));

    const tAsk = Date.now();
    const aiRes = await deps.ai.answerHouseQuestion({ question, contextItems });
    const durAsk = Date.now() - tAsk;
    await trackUsage(c, { component: "bedrock_embed", action: "embed_ask", units: 1 });
    await trackUsage(c, {
      component: "bedrock_ask",
      action: "ask_house",
      units: 1,
      durationMs: durAsk,
    });
    const citedSet = new Set(aiRes.citedItemIds);
    const citations = contextItems
      .filter((it) => citedSet.has(it.itemId))
      .map((it) => ({
        itemId: it.itemId,
        itemName: it.itemName,
        quantity: it.quantity,
        containerId: it.containerId,
        containerName: it.containerName,
        labelCode: it.labelCode,
        locationPath: it.locationPath,
        checkedOutTo: it.checkedOutTo,
      }));

    return c.json({
      question,
      answer: aiRes.answer,
      citations,
      modelId: aiRes.modelId,
    });
  });

  app.post("/exports/inventory", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = ExportInventoryRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
    }

    const workspaceId = c.get("workspaceId");
    const bundle = await deps.repo.listExportBundle(workspaceId);
    const totals = computeBundleTotals(bundle);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const suffix = randomUUID().slice(0, 8);

    if (parsed.data.format === "csv") {
      const csvBytes = generateInventoryCsv(bundle);
      const filename = `smart-labels-inventory-${dateStamp}.csv`;
      const key = `pdfs/temp/${workspaceId}/inventory-${dateStamp}-${suffix}.csv`;
      await deps.storage.putObject(key, csvBytes, "text/csv; charset=utf-8");
      const url = await deps.storage.getDownloadUrl(key, 3600);
      await trackUsage(c, { component: "exports", action: "csv", units: 1 });
      return c.json({
        url,
        format: "csv",
        filename,
        containerCount: totals.containerCount,
        itemCount: totals.itemCount,
        totalValueCents: totals.totalValueCents,
      });
    }

    const pdfBytes = await generateInventoryPdf(bundle, async (s3Key) => {
      try {
        return await deps.storage.getObjectBytes(s3Key);
      } catch {
        return null;
      }
    });
    const filename = `smart-labels-insurance-report-${dateStamp}.pdf`;
    const key = `pdfs/temp/${workspaceId}/inventory-${dateStamp}-${suffix}.pdf`;
    await deps.storage.putObject(key, pdfBytes, "application/pdf");
    const url = await deps.storage.getDownloadUrl(key, 3600);
    await trackUsage(c, { component: "exports", action: "pdf", units: 1 });
    return c.json({
      url,
      format: "pdf",
      filename,
      containerCount: totals.containerCount,
      itemCount: totals.itemCount,
      totalValueCents: totals.totalValueCents,
    });
  });

  app.delete("/account", async (c) => {
    const result = await deps.repo.deleteUserAccountData(c.get("userId"));
    return c.json({ deleted: true, ...result });
  });

  // ---- Admin System Reporting ----
  app.get("/admin/me", (c) => {
    const email = c.get("userEmail");
    return c.json({
      isAdmin: isAdminEmail(email, c.get("emailVerified"), deps.localMode, deps.adminEmails),
      email,
    });
  });

  app.get("/admin/report", async (c) => {
    if (!isAdminEmail(c.get("userEmail"), c.get("emailVerified"), deps.localMode, deps.adminEmails)) {
      return c.json({ error: "Forbidden: admin access required." }, 403);
    }
    const rawDays = Number.parseInt(c.req.query("days") ?? "30", 10);
    const windowDays = Number.isFinite(rawDays) ? Math.max(1, Math.min(90, rawDays)) : 30;

    const [cognitoUsers, storageMetrics] = await Promise.all([
      deps.adminMetrics ? deps.adminMetrics.listRegisteredUsers() : Promise.resolve([]),
      deps.adminMetrics
        ? deps.adminMetrics.getStorageMetrics()
        : Promise.resolve({
            totalObjects: 0,
            totalBytes: 0,
            photoFullBytes: 0,
            photoThumbBytes: 0,
            tempExportBytes: 0,
          }),
    ]);

    const report = await deps.repo.getAdminReportData(windowDays, cognitoUsers);
    return c.json({
      ...report,
      storage: storageMetrics,
    });
  });

  app.onError((err, c) => {
    if (isDatabaseResumingError(err)) {
      console.warn(
        JSON.stringify({
          event: "db_resuming_503",
          method: c.req.method,
          path: c.req.path,
          message: err.message,
        }),
      );
      c.header("Retry-After", "5");
      return c.json(
        {
          error: "Database is waking up. Please retry in a few seconds.",
          code: "DATABASE_RESUMING",
        },
        503,
      );
    }
    console.error(
      JSON.stringify({
        event: "unhandled_api_error",
        method: c.req.method,
        path: c.req.path,
        name: err.name,
        message: err.message,
      }),
    );
    return c.json(
      { error: deps.localMode ? (err.message || "Internal server error") : "Internal server error" },
      500,
    );
  });

  return app;
}
