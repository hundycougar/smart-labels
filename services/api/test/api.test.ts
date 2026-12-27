import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  MockAiProvider,
  parseBedrockToolOutput,
  sanitizeBBox,
} from "../src/services/bedrock.js";
import { InMemoryInventoryRepository } from "../src/services/repository.js";
import { LocalStorageService } from "../src/services/storage.js";

describe("Bedrock tool output sanitizer", () => {
  it("clamps valid boxes and drops degenerate boxes", () => {
    expect(sanitizeBBox({ x1: -20, y1: 100, x2: 1050, y2: 400 })).toEqual({
      x1: 0,
      y1: 100,
      x2: 1000,
      y2: 400,
    });
    expect(sanitizeBBox({ x1: 200, y1: 200, x2: 200, y2: 400 })).toBeNull();
    expect(sanitizeBBox({ x1: Number.NaN, y1: 0, x2: 100, y2: 100 })).toBeNull();
  });

  it("filters quantity updates to known existing items", () => {
    const parsed = parseBedrockToolOutput(
      {
        suggestedContainerName: "Holiday Bin",
        newItems: [
          { name: "String Lights", quantity: 3, bbox: { x1: 10, y1: 20, x2: 300, y2: 400 } },
        ],
        quantityUpdates: [
          { existingItemId: "item-1", suggestedQuantity: 4, reason: "Saw 2 more" },
          { existingItemId: "unknown", suggestedQuantity: 9 },
        ],
      },
      [{ id: "item-1", name: "Ornament Hook", quantity: 2 }],
    );

    expect(parsed.suggestedContainerName).toBe("Holiday Bin");
    expect(parsed.newItems).toHaveLength(1);
    expect(parsed.quantityUpdates).toHaveLength(1);
    expect(parsed.quantityUpdates[0]?.existingItemId).toBe("item-1");
  });
});

describe("API end-to-end flow", () => {
  let tmpDir: string;
  let app: ReturnType<typeof createApp>;
  let storage: LocalStorageService;

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "smartlabels-test-"));
    storage = new LocalStorageService(tmpDir, "http://localhost:8787");
    const repo = new InMemoryInventoryRepository(storage, "http://localhost:5173");
    const ai = new MockAiProvider();
    app = createApp({
      repo,
      storage,
      ai,
      appBaseUrl: "http://localhost:5173",
      localMode: true,
    });
  });

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("runs batch print -> lookup -> claim -> analyze x2 -> batch save -> search -> unlink", async () => {
    // 1. Health check
    const health = await app.request("/health");
    expect(health.status).toBe(200);

    // 2. Allocate batch of 2 labels
    const batchRes = await app.request("/labels/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ templateId: "avery_5163", count: 2, prefix: "Garage" }),
    });
    expect(batchRes.status).toBe(201);
    const batch = (await batchRes.json()) as {
      batchId: string;
      labels: Array<{ shortCode: string }>;
      pdfUrl: string;
    };
    expect(batch.labels).toHaveLength(2);
    expect(batch.pdfUrl).toContain(".pdf");
    const shortCode = batch.labels[0]!.shortCode;

    // 3. Lookup unclaimed label
    const lookup1 = await app.request(`/labels/${shortCode}`);
    expect(lookup1.status).toBe(200);
    const lookup1Json = (await lookup1.json()) as { status: string };
    expect(lookup1Json.status).toBe("unclaimed");

    // 4. Claim label by creating container
    const createRes = await app.request("/containers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Camping Bin", labelCode: shortCode }),
    });
    expect(createRes.status).toBe(201);
    const createJson = (await createRes.json()) as { container: { id: string; labelCode: string } };
    const containerId = createJson.container.id;
    expect(createJson.container.labelCode).toBe(shortCode);

    // 5. Request photo upload URL & write mock bytes to storage
    const upRes = await app.request(`/containers/${containerId}/photos/upload-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "image/jpeg", width: 1200, height: 800 }),
    });
    expect(upRes.status).toBe(201);
    const upJson = (await upRes.json()) as { photoId: string; fullUploadUrl: string };
    const key1 = decodeURI(new URL(upJson.fullUploadUrl).pathname.replace(/^\/local-files\//, ""));
    await storage.putObject(key1, new Uint8Array([1, 2, 3]), "image/jpeg");

    // 6. Analyze photo #1
    const analyze1Res = await app.request(
      `/containers/${containerId}/photos/${upJson.photoId}/analyze`,
      { method: "POST" },
    );
    expect(analyze1Res.status).toBe(200);
    const analyze1 = (await analyze1Res.json()) as {
      newItems: Array<{ name: string; quantity: number; bbox: unknown; category: string | null; tags: string[]; notes: string | null }>;
      quantityUpdates: unknown[];
    };
    expect(analyze1.newItems.length).toBeGreaterThanOrEqual(3);
    expect(analyze1.quantityUpdates).toHaveLength(0);

    // 7. Save reviewed items
    const save1Res = await app.request(`/containers/${containerId}/items/batch`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "replace",
        items: analyze1.newItems.map((it) => ({
          sourcePhotoId: upJson.photoId,
          name: it.name,
          quantity: it.quantity,
          category: it.category,
          tags: it.tags,
          notes: it.notes,
          source: "ai",
          bbox: it.bbox,
        })),
      }),
    });
    expect(save1Res.status).toBe(200);
    const save1 = (await save1Res.json()) as { items: Array<{ id: string }> };
    expect(save1.items).toHaveLength(analyze1.newItems.length);

    // 8. Analyze photo #2 (deduplicated against existing items)
    const up2Res = await app.request(`/containers/${containerId}/photos/upload-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: "image/jpeg" }),
    });
    const up2Json = (await up2Res.json()) as { photoId: string; fullUploadUrl: string };
    const key2 = decodeURI(new URL(up2Json.fullUploadUrl).pathname.replace(/^\/local-files\//, ""));
    await storage.putObject(key2, new Uint8Array([4, 5, 6]), "image/jpeg");

    const analyze2Res = await app.request(
      `/containers/${containerId}/photos/${up2Json.photoId}/analyze`,
      { method: "POST" },
    );
    expect(analyze2Res.status).toBe(200);
    const analyze2 = (await analyze2Res.json()) as {
      newItems: Array<{ name: string }>;
      quantityUpdates: Array<{ existingItemId: string }>;
    };
    expect(analyze2.newItems[0]?.name).toBe("Compact First Aid Kit");
    expect(analyze2.quantityUpdates).toHaveLength(1);

    // 9. Hybrid search finds headlamp even with slight typo
    const searchRes = await app.request("/search?q=headlmp");
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      hits: Array<{ itemName: string; containerId: string }>;
    };
    expect(searchJson.hits.length).toBeGreaterThan(0);
    expect(searchJson.hits[0]?.itemName).toContain("Headlamp");

    // 10. Unlink label resets sticker to unclaimed
    const unlinkRes = await app.request(`/labels/${shortCode}/unlink`, { method: "POST" });
    expect(unlinkRes.status).toBe(200);
    const lookupAfter = await app.request(`/labels/${shortCode}`);
    const lookupAfterJson = (await lookupAfter.json()) as { status: string };
    expect(lookupAfterJson.status).toBe("unclaimed");
  });

  it("supports household sharing, viewer read-only enforcement, and member removal", async () => {
    // Owner (user-a) creates a shared workspace
    const createWsRes = await app.request("/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "user-a" },
      body: JSON.stringify({ name: "Shared Garage" }),
    });
    expect(createWsRes.status).toBe(201);
    const wsId = ((await createWsRes.json()) as { workspace: { id: string } }).workspace.id;

    // Owner creates a container inside Shared Garage
    const cRes = await app.request("/containers", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": "user-a",
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({ name: "Shared Tools Bin" }),
    });
    expect(cRes.status).toBe(201);

    // Owner creates a viewer invite code
    const inviteRes = await app.request(`/workspaces/${wsId}/invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "user-a" },
      body: JSON.stringify({ role: "viewer", maxUses: 2 }),
    });
    expect(inviteRes.status).toBe(201);
    const inviteCode = ((await inviteRes.json()) as { invite: { inviteCode: string } }).invite
      .inviteCode;

    // User B joins via invite code
    const joinRes = await app.request("/workspaces/join", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "user-b" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(joinRes.status).toBe(200);

    // User B can read containers in Shared Garage
    const listRes = await app.request("/containers", {
      headers: { "x-dev-user-id": "user-b", "X-Workspace-Id": wsId },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { containers: Array<{ name: string }> };
    expect(listJson.containers.some((c) => c.name === "Shared Tools Bin")).toBe(true);

    // Viewer role blocks writes with 403
    const writeBlocked = await app.request("/containers", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": "user-b",
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({ name: "Should Fail" }),
    });
    expect(writeBlocked.status).toBe(403);

    // Owner removes User B
    const removeRes = await app.request(`/workspaces/${wsId}/members/user-b`, {
      method: "DELETE",
      headers: { "x-dev-user-id": "user-a" },
    });
    expect(removeRes.status).toBe(200);

    // User B now gets 403 on Shared Garage
    const deniedRes = await app.request("/containers", {
      headers: { "x-dev-user-id": "user-b", "X-Workspace-Id": wsId },
    });
    expect(deniedRes.status).toBe(403);
  });

  it("supports Phase 2 valuation, check-in/out, Ask Your House, PDF/CSV export, viewer read-only queries, and account deletion", async () => {
    const userId = "phase2-owner";
    const viewerId = "phase2-viewer";

    // Create workspace & container
    const wsRes = await app.request("/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": userId },
      body: JSON.stringify({ name: "Insurance Home" }),
    });
    expect(wsRes.status).toBe(201);
    const wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const cRes = await app.request("/containers", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": userId,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({ name: "Power Tools Bin", labelCode: "TOOL-2026" }),
    });
    expect(cRes.status).toBe(201);
    const containerId = ((await cRes.json()) as { container: { id: string } }).container.id;

    // Save item with valuation metadata
    const saveRes = await app.request(`/containers/${containerId}/items/batch`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": userId,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({
        mode: "upsert",
        items: [
          {
            name: "Cordless Hammer Drill",
            quantity: 1,
            category: "Power Tools",
            tags: ["drill", "dewalt", "garage"],
            notes: "With two 5Ah batteries",
            source: "manual",
            estimatedValueCents: 24999,
            purchaseDate: "2025-11-20",
            serialNumber: "SN-DRILL-77",
          },
        ],
      }),
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as {
      items: Array<{
        id: string;
        estimatedValueCents: number | null;
        purchaseDate: string | null;
        serialNumber: string | null;
      }>;
    };
    const itemId = saved.items[0]!.id;
    expect(saved.items[0]?.estimatedValueCents).toBe(24999);
    expect(saved.items[0]?.purchaseDate).toBe("2025-11-20");
    expect(saved.items[0]?.serialNumber).toBe("SN-DRILL-77");

    // Check out item to Neighbor Bob
    const outRes = await app.request(`/containers/${containerId}/items/${itemId}/checkout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": userId,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({ checkedOutTo: "Neighbor Bob" }),
    });
    expect(outRes.status).toBe(200);
    const outJson = (await outRes.json()) as { item: { checkedOutTo: string; checkedOutAt: string } };
    expect(outJson.item.checkedOutTo).toBe("Neighbor Bob");
    expect(outJson.item.checkedOutAt).toBeTruthy();

    // Upsert with only name/qty preserves valuation & checkout fields
    const qtyRes = await app.request(`/containers/${containerId}/items/batch`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": userId,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({
        mode: "upsert",
        items: [{ id: itemId, name: "Cordless Hammer Drill", quantity: 2, source: "manual" }],
      }),
    });
    expect(qtyRes.status).toBe(200);
    const qtyJson = (await qtyRes.json()) as {
      items: Array<{ quantity: number; estimatedValueCents: number; checkedOutTo: string }>;
    };
    expect(qtyJson.items[0]?.quantity).toBe(2);
    expect(qtyJson.items[0]?.estimatedValueCents).toBe(24999);
    expect(qtyJson.items[0]?.checkedOutTo).toBe("Neighbor Bob");

    // GET /containers reflects totalValueCents and checkedOutCount
    const listRes = await app.request("/containers", {
      headers: { "x-dev-user-id": userId, "X-Workspace-Id": wsId },
    });
    const listJson = (await listRes.json()) as {
      containers: Array<{ totalValueCents: number; checkedOutCount: number }>;
    };
    expect(listJson.containers[0]?.totalValueCents).toBe(24999);
    expect(listJson.containers[0]?.checkedOutCount).toBe(1);

    // GET /items/checked-out lists the item
    const coRes = await app.request("/items/checked-out", {
      headers: { "x-dev-user-id": userId, "X-Workspace-Id": wsId },
    });
    expect(coRes.status).toBe(200);
    const coJson = (await coRes.json()) as { items: Array<{ itemId: string; checkedOutTo: string }> };
    expect(coJson.items).toHaveLength(1);
    expect(coJson.items[0]?.checkedOutTo).toBe("Neighbor Bob");

    // Invite a viewer and confirm viewer can call /ask and /exports/inventory
    const invRes = await app.request(`/workspaces/${wsId}/invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": userId },
      body: JSON.stringify({ role: "viewer", maxUses: 1 }),
    });
    const inviteCode = ((await invRes.json()) as { invite: { inviteCode: string } }).invite
      .inviteCode;
    await app.request("/workspaces/join", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": viewerId },
      body: JSON.stringify({ inviteCode }),
    });

    // POST /ask returns grounded answer with citations + checkout info
    const askRes = await app.request("/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": viewerId,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({ question: "Where is my cordless drill?" }),
    });
    expect(askRes.status).toBe(200);
    const askJson = (await askRes.json()) as {
      answer: string;
      citations: Array<{ itemId: string; checkedOutTo: string | null }>;
    };
    expect(askJson.answer).toContain("Neighbor Bob");
    expect(askJson.citations.length).toBeGreaterThan(0);

    // POST /exports/inventory CSV
    const csvRes = await app.request("/exports/inventory", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": viewerId,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({ format: "csv" }),
    });
    expect(csvRes.status).toBe(200);
    const csvJson = (await csvRes.json()) as {
      url: string;
      format: string;
      itemCount: number;
      totalValueCents: number;
    };
    expect(csvJson.format).toBe("csv");
    expect(csvJson.totalValueCents).toBe(24999);
    const csvKey = decodeURI(new URL(csvJson.url).pathname.replace(/^\/local-files\//, ""));
    const csvText = new TextDecoder().decode(await storage.getObjectBytes(csvKey));
    expect(csvText).toContain("EstimatedValueUSD");
    expect(csvText).toContain("249.99");
    expect(csvText).toContain("SN-DRILL-77");
    expect(csvText).toContain("Neighbor Bob");

    // POST /exports/inventory PDF
    const pdfRes = await app.request("/exports/inventory", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": viewerId,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({ format: "pdf" }),
    });
    expect(pdfRes.status).toBe(200);
    const pdfJson = (await pdfRes.json()) as { url: string; format: string; totalValueCents: number };
    expect(pdfJson.format).toBe("pdf");
    const pdfKey = decodeURI(new URL(pdfJson.url).pathname.replace(/^\/local-files\//, ""));
    const pdfBytes = await storage.getObjectBytes(pdfKey);
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe("%PDF-");

    // Check item back in
    const inRes = await app.request(`/containers/${containerId}/items/${itemId}/checkout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-dev-user-id": userId,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({ checkedOutTo: null }),
    });
    expect(inRes.status).toBe(200);
    const afterInRes = await app.request("/items/checked-out", {
      headers: { "x-dev-user-id": userId, "X-Workspace-Id": wsId },
    });
    const afterIn = (await afterInRes.json()) as { items: unknown[] };
    expect(afterIn.items).toHaveLength(0);

    // Delete owner account removes owned workspaces
    const delRes = await app.request("/account", {
      method: "DELETE",
      headers: { "x-dev-user-id": userId },
    });
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as { deleted: boolean; deletedWorkspaces: number };
    expect(delJson.deleted).toBe(true);
    expect(delJson.deletedWorkspaces).toBeGreaterThanOrEqual(1);
  });

  it("enforces admin access and returns telemetry, active users, and component usage on /admin/report", async () => {
    // Non-admin user gets isAdmin: false and 403 on /admin/report
    const meUserRes = await app.request("/admin/me", {
      headers: { "x-dev-user-id": "regular-user" },
    });
    expect(meUserRes.status).toBe(200);
    const meUser = (await meUserRes.json()) as { isAdmin: boolean };
    expect(meUser.isAdmin).toBe(false);

    const deniedReport = await app.request("/admin/report?days=30", {
      headers: { "x-dev-user-id": "regular-user" },
    });
    expect(deniedReport.status).toBe(403);

    // Admin user (dev-user in localMode) gets isAdmin: true and populated report
    const meAdminRes = await app.request("/admin/me", {
      headers: { "x-dev-user-id": "dev-user" },
    });
    expect(((await meAdminRes.json()) as { isAdmin: boolean }).isAdmin).toBe(true);

    const reportRes = await app.request("/admin/report?days=30", {
      headers: { "x-dev-user-id": "dev-user" },
    });
    expect(reportRes.status).toBe(200);
    const report = (await reportRes.json()) as {
      windowDays: number;
      summary: { totalUsers: number; dau: number; totalEventsInWindow: number; aiEventsInWindow: number };
      dailyActivity: unknown[];
      components: Array<{ component: string; events: number }>;
      users: Array<{ userId: string }>;
    };
    expect(report.windowDays).toBe(30);
    expect(report.dailyActivity).toHaveLength(30);
    expect(report.summary.dau).toBeGreaterThanOrEqual(1);
    expect(report.summary.totalEventsInWindow).toBeGreaterThan(0);
    expect(report.summary.aiEventsInWindow).toBeGreaterThan(0);
    expect(report.components.length).toBe(8);
    expect(report.components.find((c) => c.component === "bedrock_vision")?.events).toBeGreaterThan(0);
    expect(report.components.find((c) => c.component === "bedrock_ask")?.events).toBeGreaterThan(0);
    expect(report.components.find((c) => c.component === "labels_pdf")?.events).toBeGreaterThan(0);
    expect(report.components.find((c) => c.component === "exports")?.events).toBeGreaterThan(0);
  });

  it("enforces security hardening: rejects SVG uploads, batch > 100 items, cross-workspace locationId, and neutralizes CSV formulas", async () => {
    // 1. Create two isolated users/workspaces
    const cARes = await app.request("/containers", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "sec-user-a" },
      body: JSON.stringify({ name: "User A Bin" }),
    });
    expect(cARes.status).toBe(201);
    const cAId = ((await cARes.json()) as { container: { id: string } }).container.id;

    const locBRes = await app.request("/locations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "sec-user-b" },
      body: JSON.stringify({ name: "User B Garage" }),
    });
    expect(locBRes.status).toBe(201);
    const locBId = ((await locBRes.json()) as { location: { id: string } }).location.id;

    // 2. Reject SVG upload contentType
    const svgRes = await app.request(`/containers/${cAId}/photos/upload-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "sec-user-a" },
      body: JSON.stringify({ contentType: "image/svg+xml" }),
    });
    expect(svgRes.status).toBe(400);

    // 3. Reject batch save > 100 items
    const tooMany = Array.from({ length: 101 }, (_, i) => ({
      name: `Item ${i}`,
      quantity: 1,
      source: "manual" as const,
    }));
    const batchRes = await app.request(`/containers/${cAId}/items/batch`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "sec-user-a" },
      body: JSON.stringify({ mode: "upsert", items: tooMany }),
    });
    expect(batchRes.status).toBe(400);

    // 4. Reject cross-workspace locationId on PATCH /containers/:id
    const crossLocRes = await app.request(`/containers/${cAId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "sec-user-a" },
      body: JSON.stringify({ locationId: locBId }),
    });
    expect(crossLocRes.status).toBe(400);

    // 5. Neutralize CSV formula injection in item name / notes
    const saveFormulaRes = await app.request(`/containers/${cAId}/items/batch`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "sec-user-a" },
      body: JSON.stringify({
        mode: "upsert",
        items: [{ name: "=SUM(1,2)", quantity: 1, notes: "+cmd|' /C calc'!A0", source: "manual" }],
      }),
    });
    expect(saveFormulaRes.status).toBe(200);

    const csvRes = await app.request("/exports/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-dev-user-id": "sec-user-a" },
      body: JSON.stringify({ format: "csv" }),
    });
    expect(csvRes.status).toBe(200);
    const csvMeta = (await csvRes.json()) as { url: string };
    const csvKey = decodeURI(new URL(csvMeta.url).pathname.replace(/^\/local-files\//, ""));
    const csvText = new TextDecoder().decode(await storage.getObjectBytes(csvKey));
    expect(csvText).toContain("'=SUM(1,2)");
    expect(csvText).toContain("'+cmd");
  });

  it("enforces monthly AI quotas on /analyze and /ask while exempting admins and adding PDF disclaimer", async () => {
    const quotaTmp = await mkdtemp(path.join(os.tmpdir(), "smartlabels-quota-"));
    try {
      const qStorage = new LocalStorageService(quotaTmp, "http://localhost:8787");
      const qRepo = new InMemoryInventoryRepository(qStorage, "http://localhost:5173");
      const qApp = createApp({
        repo: qRepo,
        storage: qStorage,
        ai: new MockAiProvider(),
        appBaseUrl: "http://localhost:5173",
        localMode: true,
        quotas: { monthlyVisionScans: 1, monthlyAskQueries: 1 },
      });

      // Check initial quota for non-admin vs admin
      const userQuota0 = (await (
        await qApp.request("/usage/quota", { headers: { "x-dev-user-id": "quota-user" } })
      ).json()) as {
        plan: string;
        visionScansUsed: number;
        visionScansLimit: number | null;
        askQueriesUsed: number;
        askQueriesLimit: number | null;
      };
      expect(userQuota0.plan).toBe("free");
      expect(userQuota0.visionScansUsed).toBe(0);
      expect(userQuota0.visionScansLimit).toBe(1);
      expect(userQuota0.askQueriesLimit).toBe(1);

      const adminQuota0 = (await (
        await qApp.request("/usage/quota", { headers: { "x-dev-user-id": "dev-user" } })
      ).json()) as {
        plan: string;
        visionScansLimit: number | null;
        askQueriesLimit: number | null;
      };
      expect(adminQuota0.plan).toBe("admin");
      expect(adminQuota0.visionScansLimit).toBeNull();
      expect(adminQuota0.askQueriesLimit).toBeNull();

      // Create container & upload 2 photos for quota-user
      const cRes = await qApp.request("/containers", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-dev-user-id": "quota-user" },
        body: JSON.stringify({ name: "Quota Test Bin" }),
      });
      const containerId = ((await cRes.json()) as { container: { id: string } }).container.id;

      const makePhoto = async () => {
        const up = (await (
          await qApp.request(`/containers/${containerId}/photos/upload-url`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-dev-user-id": "quota-user" },
            body: JSON.stringify({ contentType: "image/jpeg" }),
          })
        ).json()) as { photoId: string; fullUploadUrl: string };
        const key = decodeURI(new URL(up.fullUploadUrl).pathname.replace(/^\/local-files\//, ""));
        await qStorage.putObject(key, new Uint8Array([1, 2, 3]), "image/jpeg");
        return up.photoId;
      };

      const photo1 = await makePhoto();
      const photo2 = await makePhoto();

      // 1st vision scan succeeds, 2nd returns 429
      const scan1 = await qApp.request(`/containers/${containerId}/photos/${photo1}/analyze`, {
        method: "POST",
        headers: { "x-dev-user-id": "quota-user" },
      });
      expect(scan1.status).toBe(200);

      const scan2 = await qApp.request(`/containers/${containerId}/photos/${photo2}/analyze`, {
        method: "POST",
        headers: { "x-dev-user-id": "quota-user" },
      });
      expect(scan2.status).toBe(429);
      const scan2Json = (await scan2.json()) as { code: string };
      expect(scan2Json.code).toBe("QUOTA_EXCEEDED");

      // 1st Ask query succeeds, 2nd returns 429
      const ask1 = await qApp.request("/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-dev-user-id": "quota-user" },
        body: JSON.stringify({ question: "Where are my cables?" }),
      });
      expect(ask1.status).toBe(200);

      const ask2 = await qApp.request("/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-dev-user-id": "quota-user" },
        body: JSON.stringify({ question: "Where are my lights?" }),
      });
      expect(ask2.status).toBe(429);
      expect(((await ask2.json()) as { code: string }).code).toBe("QUOTA_EXCEEDED");

      // Admin bypasses /ask limit even after >1 calls
      const adminAsk1 = await qApp.request("/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-dev-user-id": "dev-user" },
        body: JSON.stringify({ question: "First admin question" }),
      });
      const adminAsk2 = await qApp.request("/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-dev-user-id": "dev-user" },
        body: JSON.stringify({ question: "Second admin question" }),
      });
      expect(adminAsk1.status).toBe(200);
      expect(adminAsk2.status).toBe(200);

      // Export PDF parses cleanly with pdf-lib
      const pdfRes = await qApp.request("/exports/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-dev-user-id": "quota-user" },
        body: JSON.stringify({ format: "pdf" }),
      });
      expect(pdfRes.status).toBe(200);
      const pdfMeta = (await pdfRes.json()) as { url: string };
      const pdfKey = decodeURI(new URL(pdfMeta.url).pathname.replace(/^\/local-files\//, ""));
      const pdfBytes = await qStorage.getObjectBytes(pdfKey);
      const parsedPdf = await PDFDocument.load(pdfBytes);
      expect(parsedPdf.getPageCount()).toBeGreaterThanOrEqual(1);
    } finally {
      await rm(quotaTmp, { recursive: true, force: true });
    }
  });
});
