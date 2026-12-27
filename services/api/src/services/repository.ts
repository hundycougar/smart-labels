import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  buildLabelUrl,
  generateShortCode,
  normalizeShortCode,
  type AdminDatabaseFootprint,
  type AdminReportResponse,
  type AdminUserRow,
  type AiStatus,
  type BBoxNorm,
  type CheckedOutItem,
  type ComponentUsageSummary,
  type Container,
  type ContainerDetail,
  type DailyActivityPoint,
  type Item,
  type Label,
  type LabelStatus,
  type Location,
  type Photo,
  type SaveItemInput,
  type SearchHit,
  type UsageComponent,
  type Workspace,
  type WorkspaceInvite,
  type WorkspaceMember,
  type WorkspaceRole,
} from "@smartlabels/shared";
import type { AppDb } from "../db/client.js";
import {
  containers,
  items,
  labels,
  locations,
  photos,
  usageEvents,
  workspaceInvites,
  workspaceMembers,
  workspaces,
} from "../db/schema.js";
import type { CognitoUserSummary } from "./adminMetrics.js";
import { computeLocalEmbedding } from "./bedrock.js";
import type { ExportContainerEntry, InventoryExportBundle } from "./export.js";
import type { StorageService } from "./storage.js";

export interface PhotoRecord {
  id: string;
  workspaceId: string;
  containerId: string;
  s3Key: string;
  thumbS3Key: string;
  width: number | null;
  height: number | null;
  aiStatus: AiStatus;
  aiModel: string | null;
  createdAt: string;
}

export interface SearchQueryInput {
  workspaceId: string;
  query: string;
  embedding: number[];
  limit?: number;
}

export interface UsageEventInput {
  userId: string;
  userEmail?: string | null;
  workspaceId?: string | null;
  component: UsageComponent;
  action: string;
  status?: "ok" | "error";
  units?: number;
  durationMs?: number | null;
}

export const USAGE_COMPONENT_META: ReadonlyArray<{
  component: UsageComponent;
  label: string;
  isAi: boolean;
}> = [
  { component: "bedrock_vision", label: "Amazon Nova Vision", isAi: true },
  { component: "bedrock_ask", label: "Amazon Nova Ask", isAi: true },
  { component: "bedrock_embed", label: "Titan Embeddings V2", isAi: true },
  { component: "search", label: "Hybrid Search", isAi: false },
  { component: "labels_pdf", label: "QR Label PDFs", isAi: false },
  { component: "exports", label: "Insurance Exports", isAi: false },
  { component: "storage_photos", label: "Photo Storage", isAi: false },
  { component: "inventory_api", label: "Core Inventory API", isAi: false },
];

const AI_COMPONENT_SET = new Set<string>(
  USAGE_COMPONENT_META.filter((m) => m.isAi).map((m) => m.component),
);

function buildDateKeys(windowDays: number): string[] {
  const keys: string[] = [];
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let i = windowDays - 1; i >= 0; i -= 1) {
    const d = new Date(todayUtc - i * 86_400_000);
    keys.push(d.toISOString().slice(0, 10));
  }
  return keys;
}

export interface InventoryRepository {
  ensureWorkspaceForUser(
    userId: string,
    email?: string | null,
  ): Promise<{ id: string; name: string; role: WorkspaceRole }>;
  listWorkspacesForUser(userId: string): Promise<Workspace[]>;
  createWorkspace(userId: string, email: string | null, name: string): Promise<Workspace>;
  getMembership(workspaceId: string, userId: string): Promise<{ role: WorkspaceRole } | null>;
  listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]>;
  removeWorkspaceMember(workspaceId: string, targetUserId: string): Promise<boolean>;
  createWorkspaceInvite(
    workspaceId: string,
    createdBy: string,
    role: "editor" | "viewer",
    maxUses: number,
  ): Promise<WorkspaceInvite>;
  joinWorkspaceByInviteCode(
    userId: string,
    email: string | null,
    inviteCode: string,
  ): Promise<Workspace>;

  createLabelBatch(workspaceId: string, count: number, batchId: string): Promise<Label[]>;
  getLabelByShortCode(workspaceId: string, shortCode: string): Promise<Label | null>;
  unlinkLabel(workspaceId: string, shortCode: string): Promise<Label | null>;

  listLocations(workspaceId: string): Promise<Location[]>;
  createLocation(workspaceId: string, name: string, parentId?: string | null): Promise<Location>;

  listContainers(workspaceId: string): Promise<Container[]>;
  createContainer(
    workspaceId: string,
    input: { name: string; labelCode?: string; locationId?: string | null; notes?: string | null },
  ): Promise<ContainerDetail>;
  getContainerDetail(workspaceId: string, containerId: string): Promise<ContainerDetail | null>;
  getContainerDetailByLabelId(workspaceId: string, labelId: string): Promise<ContainerDetail | null>;
  updateContainer(
    workspaceId: string,
    containerId: string,
    input: {
      name?: string;
      locationId?: string | null;
      notes?: string | null;
      coverPhotoId?: string | null;
    },
  ): Promise<ContainerDetail | null>;
  deleteContainer(workspaceId: string, containerId: string): Promise<boolean>;

  createPhotoRecord(
    workspaceId: string,
    containerId: string,
    input: {
      s3Key: string;
      thumbS3Key: string;
      width?: number | null;
      height?: number | null;
    },
  ): Promise<PhotoRecord>;
  getPhotoRecord(workspaceId: string, containerId: string, photoId: string): Promise<PhotoRecord | null>;
  markPhotoAnalysis(
    workspaceId: string,
    photoId: string,
    status: AiStatus,
    aiModel: string | null,
    rawJson: unknown,
  ): Promise<void>;

  saveItemsBatch(
    workspaceId: string,
    containerId: string,
    mode: "replace" | "upsert",
    itemsInput: Array<SaveItemInput & { searchText: string; embedding: number[] }>,
  ): Promise<Item[]>;

  setItemCheckout(
    workspaceId: string,
    containerId: string,
    itemId: string,
    checkedOutTo: string | null,
  ): Promise<Item | null>;

  listCheckedOutItems(workspaceId: string): Promise<CheckedOutItem[]>;

  listExportBundle(workspaceId: string): Promise<InventoryExportBundle>;

  deleteUserAccountData(
    userId: string,
  ): Promise<{ deletedWorkspaces: number; removedMemberships: number }>;

  recordUsageEvent(input: UsageEventInput): Promise<void>;

  countUserUsageSince(
    userId: string,
    component: UsageComponent,
    sinceIso: string,
  ): Promise<number>;

  getAdminReportData(
    windowDays: number,
    cognitoUsers: CognitoUserSummary[],
  ): Promise<Omit<AdminReportResponse, "storage">>;

  hybridSearch(input: SearchQueryInput): Promise<SearchHit[]>;
}

function escapePgArrayElem(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function toPgTextArraySql(values: string[]) {
  const literal = `{${values.map(escapePgArrayElem).join(",")}}`;
  return sql`${literal}::text[]`;
}

function parsePgTags(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "{}") return [];
    const inner = trimmed.replace(/^\{/, "").replace(/\}$/, "");
    if (!inner) return [];
    const result: string[] = [];
    let current = "";
    let inQuotes = false;
    let escaping = false;
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i]!;
      if (escaping) {
        current += ch;
        escaping = false;
      } else if (ch === "\\") {
        escaping = true;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        result.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    result.push(current);
    return result.filter(Boolean);
  }
  return [];
}

function parseJsonBBox(raw: unknown): BBoxNorm | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as BBoxNorm;
    } catch {
      return null;
    }
  }
  if (typeof raw === "object") {
    return raw as BBoxNorm;
  }
  return null;
}

function buildLocationPath(
  locationId: string | null,
  locationMap: Map<string, { name: string; parentId: string | null }>,
): string | null {
  if (!locationId) return null;
  const parts: string[] = [];
  let cursor: string | null = locationId;
  let guard = 0;
  while (cursor && guard < 10) {
    const loc = locationMap.get(cursor);
    if (!loc) break;
    parts.unshift(loc.name);
    cursor = loc.parentId;
    guard += 1;
  }
  return parts.length > 0 ? parts.join(" > ") : null;
}

export function buildSearchText(
  item: {
    name: string;
    category?: string | null;
    tags?: string[];
    notes?: string | null;
    serialNumber?: string | null;
  },
  containerName: string,
  labelCode: string | null,
): string {
  return [
    item.name,
    item.category ?? "",
    (item.tags ?? []).join(" "),
    item.notes ?? "",
    item.serialNumber ?? "",
    containerName,
    labelCode ?? "",
  ]
    .join(" ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function trigrams(text: string): Set<string> {
  const set = new Set<string>();
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const word of words) {
    const padded = `  ${word} `;
    for (let i = 0; i <= padded.length - 3; i += 1) {
      set.add(padded.slice(i, i + 3));
    }
  }
  return set;
}

function trigramSimilarity(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let intersection = 0;
  for (const g of ta) {
    if (tb.has(g)) intersection += 1;
  }
  const union = ta.size + tb.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function toIso(d: Date | string): string {
  if (d instanceof Date) return d.toISOString();
  return d;
}

function toIsoNullable(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  if (d instanceof Date) return d.toISOString();
  return String(d);
}

function toDateOnlyNullable(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  const s = String(d).trim();
  return s ? s.slice(0, 10) : null;
}

function mapPgItemRow(it: typeof items.$inferSelect): Item {
  return {
    id: it.id,
    workspaceId: it.workspaceId,
    containerId: it.containerId,
    sourcePhotoId: it.sourcePhotoId,
    name: it.name,
    quantity: it.quantity,
    category: it.category,
    tags: parsePgTags(it.tags),
    notes: it.notes,
    source: it.source as "ai" | "manual",
    bbox: parseJsonBBox(it.bboxJson),
    estimatedValueCents:
      it.estimatedValueCents === null || it.estimatedValueCents === undefined
        ? null
        : Number(it.estimatedValueCents),
    purchaseDate: toDateOnlyNullable(it.purchaseDate),
    serialNumber: it.serialNumber ?? null,
    checkedOutTo: it.checkedOutTo ?? null,
    checkedOutAt: toIsoNullable(it.checkedOutAt),
    createdAt: toIso(it.createdAt),
    updatedAt: toIso(it.updatedAt),
  };
}

// Helper casts keep Drizzle union (AwsDataApiPgDatabase | NodePgDatabase) ergonomic
function pgDb(db: AppDb) {
  return db as unknown as ReturnType<typeof import("drizzle-orm/node-postgres").drizzle<typeof import("../db/schema.js")>>;
}

export class PostgresInventoryRepository implements InventoryRepository {
  private readonly db: ReturnType<typeof pgDb>;

  constructor(
    rawDb: AppDb,
    private readonly storage: StorageService,
    private readonly appBaseUrl: string,
  ) {
    this.db = pgDb(rawDb);
  }

  async ensureWorkspaceForUser(
    userId: string,
    email?: string | null,
  ): Promise<{ id: string; name: string; role: WorkspaceRole }> {
    const memberRows = await this.db
      .select({
        workspaceId: workspaceMembers.workspaceId,
        role: workspaceMembers.role,
        email: workspaceMembers.email,
        workspaceName: workspaces.name,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(asc(workspaceMembers.joinedAt))
      .limit(1);

    if (memberRows[0]) {
      if (email && !memberRows[0].email) {
        await this.db
          .update(workspaceMembers)
          .set({ email })
          .where(
            and(
              eq(workspaceMembers.workspaceId, memberRows[0].workspaceId),
              eq(workspaceMembers.userId, userId),
            ),
          );
      }
      return {
        id: memberRows[0].workspaceId,
        name: memberRows[0].workspaceName,
        role: memberRows[0].role as WorkspaceRole,
      };
    }

    // Backfill legacy owner row if workspace existed before workspace_members
    const legacy = await this.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.ownerUserId, userId))
      .limit(1);

    if (legacy[0]) {
      await this.db
        .insert(workspaceMembers)
        .values({
          workspaceId: legacy[0].id,
          userId,
          email: email ?? null,
          role: "owner",
        })
        .onConflictDoNothing();
      return { id: legacy[0].id, name: legacy[0].name, role: "owner" };
    }

    const created = await this.createWorkspace(userId, email ?? null, "My Home");
    return { id: created.id, name: created.name, role: created.role };
  }

  async listWorkspacesForUser(userId: string): Promise<Workspace[]> {
    const memberRows = await this.db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        ownerUserId: workspaces.ownerUserId,
        createdAt: workspaces.createdAt,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(asc(workspaces.createdAt));

    if (memberRows.length === 0) return [];

    const wsIds = memberRows.map((r) => r.id);
    const allMembers = await this.db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(inArray(workspaceMembers.workspaceId, wsIds));

    const counts = new Map<string, number>();
    for (const m of allMembers) {
      counts.set(m.workspaceId, (counts.get(m.workspaceId) ?? 0) + 1);
    }

    return memberRows.map((r) => ({
      id: r.id,
      name: r.name,
      ownerUserId: r.ownerUserId,
      role: r.role as WorkspaceRole,
      memberCount: counts.get(r.id) ?? 1,
      createdAt: toIso(r.createdAt),
    }));
  }

  async createWorkspace(
    userId: string,
    email: string | null,
    name: string,
  ): Promise<Workspace> {
    const inserted = await this.db
      .insert(workspaces)
      .values({ name, ownerUserId: userId })
      .returning();
    const ws = inserted[0];
    if (!ws) throw new Error("Failed to create workspace.");

    await this.db
      .insert(workspaceMembers)
      .values({
        workspaceId: ws.id,
        userId,
        email,
        role: "owner",
      })
      .onConflictDoNothing();

    return {
      id: ws.id,
      name: ws.name,
      ownerUserId: ws.ownerUserId,
      role: "owner",
      memberCount: 1,
      createdAt: toIso(ws.createdAt),
    };
  }

  async getMembership(
    workspaceId: string,
    userId: string,
  ): Promise<{ role: WorkspaceRole } | null> {
    const rows = await this.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
      .limit(1);
    if (!rows[0]) return null;
    return { role: rows[0].role as WorkspaceRole };
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    const rows = await this.db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId))
      .orderBy(asc(workspaceMembers.joinedAt));
    return rows.map((r) => ({
      workspaceId: r.workspaceId,
      userId: r.userId,
      email: r.email,
      role: r.role as WorkspaceRole,
      joinedAt: toIso(r.joinedAt),
    }));
  }

  async removeWorkspaceMember(workspaceId: string, targetUserId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, targetUserId)),
      )
      .returning({ userId: workspaceMembers.userId });
    return deleted.length > 0;
  }

  async createWorkspaceInvite(
    workspaceId: string,
    createdBy: string,
    role: "editor" | "viewer",
    maxUses: number,
  ): Promise<WorkspaceInvite> {
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const inviteCode = generateShortCode();
      const inserted = await this.db
        .insert(workspaceInvites)
        .values({
          workspaceId,
          inviteCode,
          role,
          createdBy,
          expiresAt,
          maxUses,
          usesCount: 0,
        })
        .onConflictDoNothing({ target: workspaceInvites.inviteCode })
        .returning();
      const row = inserted[0];
      if (row) {
        return {
          id: row.id,
          workspaceId: row.workspaceId,
          inviteCode: row.inviteCode,
          role: row.role as "editor" | "viewer",
          expiresAt: toIso(row.expiresAt),
          maxUses: row.maxUses,
          usesCount: row.usesCount,
          createdAt: toIso(row.createdAt),
        };
      }
    }
    throw new Error("Could not generate a unique invite code.");
  }

  async joinWorkspaceByInviteCode(
    userId: string,
    email: string | null,
    inviteCode: string,
  ): Promise<Workspace> {
    const normalized = normalizeShortCode(inviteCode);
    const rows = await this.db
      .select()
      .from(workspaceInvites)
      .where(eq(workspaceInvites.inviteCode, normalized))
      .limit(1);
    const invite = rows[0];
    if (!invite) {
      throw new Error("Invite code not found.");
    }
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
      throw new Error("Invite code has expired.");
    }
    if (invite.usesCount >= invite.maxUses) {
      throw new Error("Invite code has reached its maximum number of uses.");
    }

    const existing = await this.getMembership(invite.workspaceId, userId);
    if (!existing) {
      // Atomically claim one use so concurrent joins cannot exceed maxUses
      const claimed = await this.db.execute(sql`
        UPDATE workspace_invites
        SET uses_count = uses_count + 1
        WHERE id = ${invite.id}::uuid
          AND uses_count < max_uses
          AND expires_at > now()
        RETURNING id
      `);
      if (claimed.rows.length === 0) {
        throw new Error("Invite code has expired or reached its maximum number of uses.");
      }
      await this.db
        .insert(workspaceMembers)
        .values({
          workspaceId: invite.workspaceId,
          userId,
          email,
          role: invite.role,
        })
        .onConflictDoNothing();
    }

    const list = await this.listWorkspacesForUser(userId);
    const joined = list.find((w) => w.id === invite.workspaceId);
    if (!joined) throw new Error("Failed to load joined workspace.");
    return joined;
  }

  private mapLabel(row: typeof labels.$inferSelect): Label {
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      shortCode: row.shortCode,
      status: row.status as LabelStatus,
      batchId: row.batchId,
      qrUrl: buildLabelUrl(this.appBaseUrl, row.shortCode),
      createdAt: toIso(row.createdAt),
    };
  }

  async createLabelBatch(workspaceId: string, count: number, batchId: string): Promise<Label[]> {
    const created: Label[] = [];
    let attempts = 0;
    while (created.length < count && attempts < count * 5) {
      attempts += 1;
      const shortCode = generateShortCode();
      const inserted = await this.db
        .insert(labels)
        .values({ workspaceId, shortCode, status: "unclaimed", batchId })
        .onConflictDoNothing({ target: labels.shortCode })
        .returning();
      if (inserted[0]) {
        created.push(this.mapLabel(inserted[0]));
      }
    }
    if (created.length < count) {
      throw new Error("Could not allocate requested unique label short codes.");
    }
    return created;
  }

  async getLabelByShortCode(workspaceId: string, shortCode: string): Promise<Label | null> {
    const normalized = normalizeShortCode(shortCode);
    const rows = await this.db
      .select()
      .from(labels)
      .where(and(eq(labels.workspaceId, workspaceId), eq(labels.shortCode, normalized)))
      .limit(1);
    return rows[0] ? this.mapLabel(rows[0]) : null;
  }

  async unlinkLabel(workspaceId: string, shortCode: string): Promise<Label | null> {
    const normalized = normalizeShortCode(shortCode);
    const rows = await this.db
      .select()
      .from(labels)
      .where(and(eq(labels.workspaceId, workspaceId), eq(labels.shortCode, normalized)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;

    await this.db
      .update(containers)
      .set({ labelId: null, updatedAt: new Date() })
      .where(and(eq(containers.workspaceId, workspaceId), eq(containers.labelId, row.id)));

    const updated = await this.db
      .update(labels)
      .set({ status: "unclaimed" })
      .where(and(eq(labels.workspaceId, workspaceId), eq(labels.id, row.id)))
      .returning();

    return updated[0] ? this.mapLabel(updated[0]) : null;
  }

  async listLocations(workspaceId: string): Promise<Location[]> {
    const rows = await this.db
      .select()
      .from(locations)
      .where(eq(locations.workspaceId, workspaceId))
      .orderBy(asc(locations.name));
    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      parentId: r.parentId,
      name: r.name,
      createdAt: toIso(r.createdAt),
    }));
  }

  async createLocation(
    workspaceId: string,
    name: string,
    parentId?: string | null,
  ): Promise<Location> {
    const inserted = await this.db
      .insert(locations)
      .values({ workspaceId, name, parentId: parentId ?? null })
      .returning();
    const row = inserted[0];
    if (!row) throw new Error("Failed to create location.");
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      parentId: row.parentId,
      name: row.name,
      createdAt: toIso(row.createdAt),
    };
  }

  private async getLocationMap(
    workspaceId: string,
  ): Promise<Map<string, { name: string; parentId: string | null }>> {
    const rows = await this.db
      .select()
      .from(locations)
      .where(eq(locations.workspaceId, workspaceId));
    return new Map(rows.map((r) => [r.id, { name: r.name, parentId: r.parentId }]));
  }

  async listContainers(workspaceId: string): Promise<Container[]> {
    const [containerRows, locMap, labelRows, photoRows, itemRows] = await Promise.all([
      this.db
        .select()
        .from(containers)
        .where(eq(containers.workspaceId, workspaceId))
        .orderBy(desc(containers.updatedAt)),
      this.getLocationMap(workspaceId),
      this.db.select().from(labels).where(eq(labels.workspaceId, workspaceId)),
      this.db.select().from(photos).where(eq(photos.workspaceId, workspaceId)),
      this.db
        .select({
          id: items.id,
          containerId: items.containerId,
          estimatedValueCents: items.estimatedValueCents,
          checkedOutTo: items.checkedOutTo,
        })
        .from(items)
        .where(eq(items.workspaceId, workspaceId)),
    ]);

    const labelById = new Map(labelRows.map((l) => [l.id, l.shortCode]));
    const photosByContainer = new Map<string, typeof photoRows>();
    for (const p of photoRows) {
      const list = photosByContainer.get(p.containerId) ?? [];
      list.push(p);
      photosByContainer.set(p.containerId, list);
    }
    const itemCounts = new Map<string, number>();
    const totalValues = new Map<string, number>();
    const checkedOutCounts = new Map<string, number>();
    for (const it of itemRows) {
      itemCounts.set(it.containerId, (itemCounts.get(it.containerId) ?? 0) + 1);
      if (it.estimatedValueCents !== null && it.estimatedValueCents !== undefined) {
        totalValues.set(
          it.containerId,
          (totalValues.get(it.containerId) ?? 0) + Number(it.estimatedValueCents),
        );
      }
      if (it.checkedOutTo && it.checkedOutTo.trim().length > 0) {
        checkedOutCounts.set(it.containerId, (checkedOutCounts.get(it.containerId) ?? 0) + 1);
      }
    }

    return Promise.all(
      containerRows.map(async (c) => {
        const cPhotos = photosByContainer.get(c.id) ?? [];
        const coverPhoto =
          cPhotos.find((p) => p.id === c.coverPhotoId) ?? cPhotos[0] ?? null;
        const coverThumbUrl = coverPhoto
          ? await this.storage.getDownloadUrl(coverPhoto.thumbS3Key)
          : null;

        return {
          id: c.id,
          workspaceId: c.workspaceId,
          labelId: c.labelId,
          labelCode: c.labelId ? (labelById.get(c.labelId) ?? null) : null,
          locationId: c.locationId,
          locationPath: buildLocationPath(c.locationId, locMap),
          name: c.name,
          notes: c.notes,
          coverPhotoId: coverPhoto?.id ?? null,
          coverThumbUrl,
          itemCount: itemCounts.get(c.id) ?? 0,
          photoCount: cPhotos.length,
          totalValueCents: totalValues.get(c.id) ?? 0,
          checkedOutCount: checkedOutCounts.get(c.id) ?? 0,
          createdAt: toIso(c.createdAt),
          updatedAt: toIso(c.updatedAt),
        };
      }),
    );
  }

  async createContainer(
    workspaceId: string,
    input: { name: string; labelCode?: string; locationId?: string | null; notes?: string | null },
  ): Promise<ContainerDetail> {
    let labelId: string | null = null;
    if (input.labelCode) {
      const normalized = normalizeShortCode(input.labelCode);
      const existingLabel = await this.db
        .select()
        .from(labels)
        .where(and(eq(labels.workspaceId, workspaceId), eq(labels.shortCode, normalized)))
        .limit(1);
      if (existingLabel[0]) {
        if (existingLabel[0].status === "claimed") {
          throw new Error(`Label ${normalized} is already claimed.`);
        }
        labelId = existingLabel[0].id;
      } else {
        try {
          const insertedLabel = await this.db
            .insert(labels)
            .values({ workspaceId, shortCode: normalized, status: "unclaimed" })
            .returning();
          labelId = insertedLabel[0]?.id ?? null;
        } catch {
          throw new Error("This label code is not available.");
        }
      }
    }

    const inserted = await this.db
      .insert(containers)
      .values({
        workspaceId,
        labelId,
        locationId: input.locationId ?? null,
        name: input.name,
        notes: input.notes ?? null,
      })
      .returning();
    const row = inserted[0];
    if (!row) throw new Error("Failed to create container.");

    if (labelId) {
      await this.db
        .update(labels)
        .set({ status: "claimed" })
        .where(and(eq(labels.workspaceId, workspaceId), eq(labels.id, labelId)));
    }

    const detail = await this.getContainerDetail(workspaceId, row.id);
    if (!detail) throw new Error("Failed to reload created container.");
    return detail;
  }

  async getContainerDetail(
    workspaceId: string,
    containerId: string,
  ): Promise<ContainerDetail | null> {
    const rows = await this.db
      .select()
      .from(containers)
      .where(and(eq(containers.workspaceId, workspaceId), eq(containers.id, containerId)))
      .limit(1);
    const c = rows[0];
    if (!c) return null;

    const [locMap, labelRows, photoRows, itemRows] = await Promise.all([
      this.getLocationMap(workspaceId),
      c.labelId
        ? this.db.select().from(labels).where(eq(labels.id, c.labelId)).limit(1)
        : Promise.resolve([]),
      this.db
        .select()
        .from(photos)
        .where(and(eq(photos.workspaceId, workspaceId), eq(photos.containerId, c.id)))
        .orderBy(asc(photos.createdAt)),
      this.db
        .select()
        .from(items)
        .where(and(eq(items.workspaceId, workspaceId), eq(items.containerId, c.id)))
        .orderBy(asc(items.createdAt)),
    ]);

    const mappedPhotos: Photo[] = await Promise.all(
      photoRows.map(async (p) => ({
        id: p.id,
        workspaceId: p.workspaceId,
        containerId: p.containerId,
        s3Key: p.s3Key,
        thumbS3Key: p.thumbS3Key,
        url: await this.storage.getDownloadUrl(p.s3Key),
        thumbUrl: await this.storage.getDownloadUrl(p.thumbS3Key),
        width: p.width,
        height: p.height,
        aiStatus: p.aiStatus as AiStatus,
        aiModel: p.aiModel,
        createdAt: toIso(p.createdAt),
      })),
    );

    const coverPhoto =
      mappedPhotos.find((p) => p.id === c.coverPhotoId) ?? mappedPhotos[0] ?? null;

    const mappedItems: Item[] = itemRows.map(mapPgItemRow);
    const totalValueCents = mappedItems.reduce(
      (sum, it) => sum + (it.estimatedValueCents ?? 0),
      0,
    );
    const checkedOutCount = mappedItems.filter((it) => Boolean(it.checkedOutTo)).length;

    return {
      id: c.id,
      workspaceId: c.workspaceId,
      labelId: c.labelId,
      labelCode: labelRows[0]?.shortCode ?? null,
      locationId: c.locationId,
      locationPath: buildLocationPath(c.locationId, locMap),
      name: c.name,
      notes: c.notes,
      coverPhotoId: coverPhoto?.id ?? null,
      coverThumbUrl: coverPhoto?.thumbUrl ?? null,
      itemCount: mappedItems.length,
      photoCount: mappedPhotos.length,
      totalValueCents,
      checkedOutCount,
      createdAt: toIso(c.createdAt),
      updatedAt: toIso(c.updatedAt),
      photos: mappedPhotos,
      items: mappedItems,
    };
  }

  async getContainerDetailByLabelId(
    workspaceId: string,
    labelId: string,
  ): Promise<ContainerDetail | null> {
    const rows = await this.db
      .select({ id: containers.id })
      .from(containers)
      .where(and(eq(containers.workspaceId, workspaceId), eq(containers.labelId, labelId)))
      .limit(1);
    if (!rows[0]) return null;
    return this.getContainerDetail(workspaceId, rows[0].id);
  }

  async updateContainer(
    workspaceId: string,
    containerId: string,
    input: {
      name?: string;
      locationId?: string | null;
      notes?: string | null;
      coverPhotoId?: string | null;
    },
  ): Promise<ContainerDetail | null> {
    const patch: Partial<typeof containers.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) patch.name = input.name;
    if (input.locationId !== undefined) {
      if (input.locationId !== null) {
        const locRows = await this.db
          .select({ id: locations.id })
          .from(locations)
          .where(and(eq(locations.workspaceId, workspaceId), eq(locations.id, input.locationId)))
          .limit(1);
        if (!locRows[0]) {
          throw new Error("Location not found in this workspace.");
        }
      }
      patch.locationId = input.locationId;
    }
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.coverPhotoId !== undefined) {
      if (input.coverPhotoId !== null) {
        const photoRows = await this.db
          .select({ id: photos.id })
          .from(photos)
          .where(
            and(
              eq(photos.workspaceId, workspaceId),
              eq(photos.containerId, containerId),
              eq(photos.id, input.coverPhotoId),
            ),
          )
          .limit(1);
        if (!photoRows[0]) {
          throw new Error("Cover photo not found in this container.");
        }
      }
      patch.coverPhotoId = input.coverPhotoId;
    }

    const updated = await this.db
      .update(containers)
      .set(patch)
      .where(and(eq(containers.workspaceId, workspaceId), eq(containers.id, containerId)))
      .returning({ id: containers.id });
    if (!updated[0]) return null;
    return this.getContainerDetail(workspaceId, containerId);
  }

  async deleteContainer(workspaceId: string, containerId: string): Promise<boolean> {
    const rows = await this.db
      .select()
      .from(containers)
      .where(and(eq(containers.workspaceId, workspaceId), eq(containers.id, containerId)))
      .limit(1);
    const c = rows[0];
    if (!c) return false;
    if (c.labelId) {
      await this.db
        .update(labels)
        .set({ status: "unclaimed" })
        .where(eq(labels.id, c.labelId));
    }
    await this.db
      .delete(containers)
      .where(and(eq(containers.workspaceId, workspaceId), eq(containers.id, containerId)));
    return true;
  }

  async createPhotoRecord(
    workspaceId: string,
    containerId: string,
    input: {
      s3Key: string;
      thumbS3Key: string;
      width?: number | null;
      height?: number | null;
    },
  ): Promise<PhotoRecord> {
    const inserted = await this.db
      .insert(photos)
      .values({
        workspaceId,
        containerId,
        s3Key: input.s3Key,
        thumbS3Key: input.thumbS3Key,
        width: input.width ?? null,
        height: input.height ?? null,
        aiStatus: "pending",
      })
      .returning();
    const row = inserted[0];
    if (!row) throw new Error("Failed to create photo record.");

    await this.db
      .update(containers)
      .set({
        coverPhotoId: sql`COALESCE(${containers.coverPhotoId}, ${row.id}::uuid)`,
        updatedAt: new Date(),
      })
      .where(and(eq(containers.workspaceId, workspaceId), eq(containers.id, containerId)));

    return {
      id: row.id,
      workspaceId: row.workspaceId,
      containerId: row.containerId,
      s3Key: row.s3Key,
      thumbS3Key: row.thumbS3Key,
      width: row.width,
      height: row.height,
      aiStatus: row.aiStatus as AiStatus,
      aiModel: row.aiModel,
      createdAt: toIso(row.createdAt),
    };
  }

  async getPhotoRecord(
    workspaceId: string,
    containerId: string,
    photoId: string,
  ): Promise<PhotoRecord | null> {
    const rows = await this.db
      .select()
      .from(photos)
      .where(
        and(
          eq(photos.workspaceId, workspaceId),
          eq(photos.containerId, containerId),
          eq(photos.id, photoId),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      containerId: row.containerId,
      s3Key: row.s3Key,
      thumbS3Key: row.thumbS3Key,
      width: row.width,
      height: row.height,
      aiStatus: row.aiStatus as AiStatus,
      aiModel: row.aiModel,
      createdAt: toIso(row.createdAt),
    };
  }

  async markPhotoAnalysis(
    workspaceId: string,
    photoId: string,
    status: AiStatus,
    aiModel: string | null,
    rawJson: unknown,
  ): Promise<void> {
    const rawJsonSql =
      rawJson !== null && rawJson !== undefined
        ? sql`${JSON.stringify(rawJson)}::jsonb`
        : null;
    await this.db.execute(sql`
      UPDATE photos
      SET ai_status = ${status},
          ai_model = ${aiModel},
          ai_raw_json = ${rawJsonSql}
      WHERE workspace_id = ${workspaceId}::uuid
        AND id = ${photoId}::uuid
    `);
  }

  async saveItemsBatch(
    workspaceId: string,
    containerId: string,
    mode: "replace" | "upsert",
    itemsInput: Array<SaveItemInput & { searchText: string; embedding: number[] }>,
  ): Promise<Item[]> {
    if (mode === "replace") {
      await this.db
        .delete(items)
        .where(and(eq(items.workspaceId, workspaceId), eq(items.containerId, containerId)));
    }

    const now = new Date().toISOString();
    const keepIds: string[] = [];
    for (const it of itemsInput) {
      const tagsSql = toPgTextArraySql(it.tags ?? []);
      const bboxSql = it.bbox ? sql`${JSON.stringify(it.bbox)}::jsonb` : sql`NULL`;
      const vecSql = sql`${`[${it.embedding.join(",")}]`}::vector`;
      const photoSql = it.sourcePhotoId ? sql`${it.sourcePhotoId}::uuid` : sql`NULL`;

      if (mode === "upsert" && it.id) {
        const existingRows = await this.db
          .select()
          .from(items)
          .where(
            and(
              eq(items.workspaceId, workspaceId),
              eq(items.containerId, containerId),
              eq(items.id, it.id),
            ),
          )
          .limit(1);
        const existing = existingRows[0];

        if (existing) {
          const nextValueCents =
            it.estimatedValueCents !== undefined
              ? it.estimatedValueCents
              : existing.estimatedValueCents;
          const nextPurchaseDate =
            it.purchaseDate !== undefined
              ? it.purchaseDate
              : toDateOnlyNullable(existing.purchaseDate);
          const nextSerialNumber =
            it.serialNumber !== undefined ? it.serialNumber : existing.serialNumber;
          const nextCheckedOutTo =
            it.checkedOutTo !== undefined ? it.checkedOutTo : existing.checkedOutTo;
          const nextCheckedOutAt =
            it.checkedOutAt !== undefined
              ? it.checkedOutAt
              : it.checkedOutTo !== undefined
                ? it.checkedOutTo
                  ? now
                  : null
                : toIsoNullable(existing.checkedOutAt);

          const valSql =
            nextValueCents !== null && nextValueCents !== undefined
              ? sql`${Math.round(Number(nextValueCents))}::integer`
              : sql`NULL`;
          const dateSql = nextPurchaseDate ? sql`${nextPurchaseDate}::date` : sql`NULL`;
          const outAtSql = nextCheckedOutAt ? sql`${nextCheckedOutAt}::timestamptz` : sql`NULL`;

          const updated = await this.db.execute(sql`
            UPDATE items
            SET source_photo_id = ${photoSql},
                name = ${it.name},
                quantity = ${it.quantity},
                category = ${it.category ?? null},
                tags = ${tagsSql},
                notes = ${it.notes ?? null},
                source = ${it.source},
                bbox_json = ${bboxSql},
                estimated_value_cents = ${valSql},
                purchase_date = ${dateSql},
                serial_number = ${nextSerialNumber ?? null},
                checked_out_to = ${nextCheckedOutTo ?? null},
                checked_out_at = ${outAtSql},
                search_text = ${it.searchText},
                embedding = ${vecSql},
                updated_at = ${now}::timestamptz
            WHERE workspace_id = ${workspaceId}::uuid
              AND container_id = ${containerId}::uuid
              AND id = ${it.id}::uuid
            RETURNING id
          `);
          const updatedRow = updated.rows[0] as { id?: string } | undefined;
          if (updatedRow?.id) {
            keepIds.push(String(updatedRow.id));
            continue;
          }
        }
      }

      const valSql =
        it.estimatedValueCents !== null && it.estimatedValueCents !== undefined
          ? sql`${Math.round(it.estimatedValueCents)}::integer`
          : sql`NULL`;
      const dateSql = it.purchaseDate ? sql`${it.purchaseDate}::date` : sql`NULL`;
      const outTo = it.checkedOutTo?.trim() ? it.checkedOutTo.trim() : null;
      const outAtVal = outTo ? (it.checkedOutAt ?? now) : null;
      const outAtSql = outAtVal ? sql`${outAtVal}::timestamptz` : sql`NULL`;

      const inserted = await this.db.execute(sql`
        INSERT INTO items (
          workspace_id, container_id, source_photo_id, name, quantity,
          category, tags, notes, source, bbox_json,
          estimated_value_cents, purchase_date, serial_number, checked_out_to, checked_out_at,
          search_text, embedding, updated_at
        )
        VALUES (
          ${workspaceId}::uuid, ${containerId}::uuid, ${photoSql}, ${it.name}, ${it.quantity},
          ${it.category ?? null}, ${tagsSql}, ${it.notes ?? null}, ${it.source}, ${bboxSql},
          ${valSql}, ${dateSql}, ${it.serialNumber ?? null}, ${outTo}, ${outAtSql},
          ${it.searchText}, ${vecSql}, ${now}::timestamptz
        )
        RETURNING id
      `);
      const insertedRow = inserted.rows[0] as { id?: string } | undefined;
      if (insertedRow?.id) keepIds.push(String(insertedRow.id));
    }

    await this.db
      .update(containers)
      .set({ updatedAt: new Date() })
      .where(and(eq(containers.workspaceId, workspaceId), eq(containers.id, containerId)));

    const rows =
      keepIds.length > 0
        ? await this.db
            .select()
            .from(items)
            .where(and(eq(items.workspaceId, workspaceId), inArray(items.id, keepIds)))
            .orderBy(asc(items.createdAt))
        : [];

    return rows.map(mapPgItemRow);
  }

  async setItemCheckout(
    workspaceId: string,
    containerId: string,
    itemId: string,
    checkedOutTo: string | null,
  ): Promise<Item | null> {
    const clean = checkedOutTo?.trim() ? checkedOutTo.trim() : null;
    const now = new Date().toISOString();
    const outAtSql = clean ? sql`${now}::timestamptz` : sql`NULL`;

    const res = await this.db.execute(sql`
      UPDATE items
      SET checked_out_to = ${clean},
          checked_out_at = ${outAtSql},
          updated_at = ${now}::timestamptz
      WHERE workspace_id = ${workspaceId}::uuid
        AND container_id = ${containerId}::uuid
        AND id = ${itemId}::uuid
      RETURNING id
    `);
    if (res.rows.length === 0) return null;

    const rows = await this.db
      .select()
      .from(items)
      .where(and(eq(items.workspaceId, workspaceId), eq(items.id, itemId)))
      .limit(1);
    return rows[0] ? mapPgItemRow(rows[0]) : null;
  }

  async listCheckedOutItems(workspaceId: string): Promise<CheckedOutItem[]> {
    const [locMap, result] = await Promise.all([
      this.getLocationMap(workspaceId),
      this.db.execute(sql`
        SELECT
          i.id AS item_id,
          i.name AS item_name,
          i.quantity AS quantity,
          i.category AS category,
          i.estimated_value_cents AS estimated_value_cents,
          i.checked_out_to AS checked_out_to,
          i.checked_out_at AS checked_out_at,
          c.id AS container_id,
          c.name AS container_name,
          c.location_id AS location_id,
          l.short_code AS label_code
        FROM items i
        INNER JOIN containers c ON c.id = i.container_id
        LEFT JOIN labels l ON l.id = c.label_id
        WHERE i.workspace_id = ${workspaceId}::uuid
          AND i.checked_out_to IS NOT NULL
          AND length(trim(i.checked_out_to)) > 0
        ORDER BY i.checked_out_at DESC NULLS LAST, i.updated_at DESC
      `),
    ]);

    return result.rows.map((rawRow) => {
      const r = rawRow as Record<string, unknown>;
      return {
        itemId: String(r.item_id),
        itemName: String(r.item_name),
        quantity: Number(r.quantity ?? 1),
        category: r.category ? String(r.category) : null,
        containerId: String(r.container_id),
        containerName: String(r.container_name),
        labelCode: r.label_code ? String(r.label_code) : null,
        locationPath: buildLocationPath(r.location_id ? String(r.location_id) : null, locMap),
        checkedOutTo: String(r.checked_out_to),
        checkedOutAt: r.checked_out_at ? String(r.checked_out_at) : null,
        estimatedValueCents:
          r.estimated_value_cents === null || r.estimated_value_cents === undefined
            ? null
            : Number(r.estimated_value_cents),
      };
    });
  }

  async listExportBundle(workspaceId: string): Promise<InventoryExportBundle> {
    const [wsRows, containerRows, locMap, labelRows, photoRows, itemRows] = await Promise.all([
      this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1),
      this.db
        .select()
        .from(containers)
        .where(eq(containers.workspaceId, workspaceId))
        .orderBy(asc(containers.name)),
      this.getLocationMap(workspaceId),
      this.db.select().from(labels).where(eq(labels.workspaceId, workspaceId)),
      this.db.select().from(photos).where(eq(photos.workspaceId, workspaceId)),
      this.db
        .select()
        .from(items)
        .where(eq(items.workspaceId, workspaceId))
        .orderBy(asc(items.name)),
    ]);

    const labelById = new Map(labelRows.map((l) => [l.id, l.shortCode]));
    const photosByContainer = new Map<string, typeof photoRows>();
    for (const p of photoRows) {
      const list = photosByContainer.get(p.containerId) ?? [];
      list.push(p);
      photosByContainer.set(p.containerId, list);
    }
    const itemsByContainer = new Map<string, Item[]>();
    for (const it of itemRows) {
      const list = itemsByContainer.get(it.containerId) ?? [];
      list.push(mapPgItemRow(it));
      itemsByContainer.set(it.containerId, list);
    }

    const entries: ExportContainerEntry[] = containerRows.map((c) => {
      const cPhotos = photosByContainer.get(c.id) ?? [];
      const coverPhoto =
        cPhotos.find((p) => p.id === c.coverPhotoId) ?? cPhotos[0] ?? null;
      return {
        id: c.id,
        name: c.name,
        labelCode: c.labelId ? (labelById.get(c.labelId) ?? null) : null,
        locationPath: buildLocationPath(c.locationId, locMap),
        notes: c.notes,
        coverThumbS3Key: coverPhoto?.thumbS3Key ?? null,
        items: itemsByContainer.get(c.id) ?? [],
      };
    });

    return {
      workspaceName: wsRows[0]?.name ?? "My Home",
      generatedAt: new Date().toISOString(),
      containers: entries,
    };
  }

  async deleteUserAccountData(
    userId: string,
  ): Promise<{ deletedWorkspaces: number; removedMemberships: number }> {
    const owned = await this.db
      .delete(workspaces)
      .where(eq(workspaces.ownerUserId, userId))
      .returning({ id: workspaces.id });

    const removed = await this.db
      .delete(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId))
      .returning({ workspaceId: workspaceMembers.workspaceId });

    return {
      deletedWorkspaces: owned.length,
      removedMemberships: removed.length,
    };
  }

  async recordUsageEvent(input: UsageEventInput): Promise<void> {
    const wsSql = input.workspaceId ? sql`${input.workspaceId}::uuid` : sql`NULL`;
    const unitsVal = Math.max(0, Math.round(input.units ?? 1));
    const durSql =
      input.durationMs !== null && input.durationMs !== undefined && Number.isFinite(input.durationMs)
        ? sql`${Math.max(0, Math.round(input.durationMs))}::integer`
        : sql`NULL`;
    const status = input.status === "error" ? "error" : "ok";
    const nowIso = new Date().toISOString();

    await this.db.execute(sql`
      INSERT INTO usage_events (
        user_id, user_email, workspace_id, component, action, status, units, duration_ms, created_at
      )
      VALUES (
        ${input.userId}, ${input.userEmail ?? null}, ${wsSql}, ${input.component},
        ${input.action}, ${status}, ${unitsVal}::integer, ${durSql}, ${nowIso}::timestamptz
      )
    `);
  }

  async countUserUsageSince(
    userId: string,
    component: UsageComponent,
    sinceIso: string,
  ): Promise<number> {
    const res = await this.db.execute(sql`
      SELECT COUNT(*)::integer AS cnt
      FROM usage_events
      WHERE user_id = ${userId}
        AND component = ${component}
        AND status = 'ok'
        AND created_at >= ${sinceIso}::timestamptz
    `);
    return Number((res.rows[0] as { cnt?: number } | undefined)?.cnt ?? 0);
  }

  async getAdminReportData(
    windowDays: number,
    cognitoUsers: CognitoUserSummary[],
  ): Promise<Omit<AdminReportResponse, "storage">> {
    const clampedDays = Math.max(1, Math.min(90, Math.round(windowDays)));
    const nowMs = Date.now();
    const since1d = new Date(nowMs - 1 * 86_400_000).toISOString();
    const since7d = new Date(nowMs - 7 * 86_400_000).toISOString();
    const since30d = new Date(nowMs - 30 * 86_400_000).toISOString();
    const sinceWindow = new Date(nowMs - clampedDays * 86_400_000).toISOString();

    const [
      compRes,
      dailyRes,
      activeRes,
      wsStatsRes,
      containerRes,
      itemRes,
      photoRes,
      labelRes,
      userEventRes,
      memberRows,
      userWsContainerRes,
      userWsItemRes,
    ] = await Promise.all([
      this.db.execute(sql`
        SELECT
          component,
          COUNT(*)::integer AS events,
          COALESCE(SUM(units), 0)::integer AS units,
          COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0)::integer AS errors,
          COUNT(DISTINCT user_id)::integer AS unique_users,
          AVG(duration_ms) AS avg_duration_ms,
          MAX(created_at) AS last_used_at
        FROM usage_events
        WHERE created_at >= ${sinceWindow}::timestamptz
        GROUP BY component
      `),
      this.db.execute(sql`
        SELECT
          to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
          COUNT(DISTINCT user_id)::integer AS active_users,
          COUNT(*)::integer AS total_events,
          COALESCE(SUM(CASE WHEN component IN ('bedrock_vision', 'bedrock_ask', 'bedrock_embed') THEN 1 ELSE 0 END), 0)::integer AS ai_events
        FROM usage_events
        WHERE created_at >= ${sinceWindow}::timestamptz
        GROUP BY day
        ORDER BY day ASC
      `),
      this.db.execute(sql`
        SELECT
          COUNT(DISTINCT CASE WHEN created_at >= ${since1d}::timestamptz THEN user_id END)::integer AS dau,
          COUNT(DISTINCT CASE WHEN created_at >= ${since7d}::timestamptz THEN user_id END)::integer AS wau,
          COUNT(DISTINCT CASE WHEN created_at >= ${since30d}::timestamptz THEN user_id END)::integer AS mau,
          COUNT(CASE WHEN created_at >= ${sinceWindow}::timestamptz THEN 1 END)::integer AS total_events,
          COUNT(CASE WHEN created_at >= ${sinceWindow}::timestamptz AND component IN ('bedrock_vision', 'bedrock_ask', 'bedrock_embed') THEN 1 END)::integer AS ai_events,
          COUNT(CASE WHEN created_at >= ${sinceWindow}::timestamptz AND status = 'error' THEN 1 END)::integer AS error_events
        FROM usage_events
      `),
      this.db.execute(sql`SELECT COUNT(*)::integer AS cnt FROM workspaces`),
      this.db.execute(sql`SELECT COUNT(*)::integer AS cnt FROM containers`),
      this.db.execute(sql`
        SELECT
          COUNT(*)::integer AS cnt,
          COALESCE(SUM(CASE WHEN checked_out_to IS NOT NULL AND length(trim(checked_out_to)) > 0 THEN 1 ELSE 0 END), 0)::integer AS checked_out,
          COALESCE(SUM(COALESCE(estimated_value_cents, 0)), 0)::bigint AS total_value_cents
        FROM items
      `),
      this.db.execute(sql`
        SELECT
          COUNT(*)::integer AS total,
          COALESCE(SUM(CASE WHEN ai_status = 'completed' THEN 1 ELSE 0 END), 0)::integer AS completed,
          COALESCE(SUM(CASE WHEN ai_status = 'failed' THEN 1 ELSE 0 END), 0)::integer AS failed
        FROM photos
      `),
      this.db.execute(sql`
        SELECT
          COUNT(*)::integer AS total,
          COALESCE(SUM(CASE WHEN status = 'claimed' THEN 1 ELSE 0 END), 0)::integer AS claimed
        FROM labels
      `),
      this.db.execute(sql`
        SELECT
          user_id,
          MAX(user_email) AS email,
          MAX(created_at) AS last_active_at,
          COUNT(CASE WHEN created_at >= ${sinceWindow}::timestamptz THEN 1 END)::integer AS events_in_window,
          COUNT(CASE WHEN created_at >= ${sinceWindow}::timestamptz AND component = 'bedrock_vision' THEN 1 END)::integer AS ai_scans
        FROM usage_events
        GROUP BY user_id
      `),
      this.db.select().from(workspaceMembers),
      this.db.execute(sql`
        SELECT wm.user_id, COUNT(DISTINCT c.id)::integer AS cnt
        FROM workspace_members wm
        LEFT JOIN containers c ON c.workspace_id = wm.workspace_id
        GROUP BY wm.user_id
      `),
      this.db.execute(sql`
        SELECT wm.user_id, COUNT(DISTINCT i.id)::integer AS cnt
        FROM workspace_members wm
        LEFT JOIN items i ON i.workspace_id = wm.workspace_id
        GROUP BY wm.user_id
      `),
    ]);

    const compByKey = new Map<string, Record<string, unknown>>();
    for (const r of compRes.rows as Array<Record<string, unknown>>) {
      compByKey.set(String(r.component), r);
    }

    const components: ComponentUsageSummary[] = USAGE_COMPONENT_META.map((meta) => {
      const row = compByKey.get(meta.component);
      const rawAvg = row?.avg_duration_ms;
      return {
        component: meta.component,
        label: meta.label,
        events: Number(row?.events ?? 0),
        units: Number(row?.units ?? 0),
        errors: Number(row?.errors ?? 0),
        uniqueUsers: Number(row?.unique_users ?? 0),
        avgDurationMs:
          rawAvg !== null && rawAvg !== undefined && Number.isFinite(Number(rawAvg))
            ? Math.round(Number(rawAvg))
            : null,
        lastUsedAt: row?.last_used_at ? String(row.last_used_at) : null,
      };
    });

    const dailyMap = new Map<string, { activeUsers: number; totalEvents: number; aiEvents: number }>();
    for (const r of dailyRes.rows as Array<Record<string, unknown>>) {
      dailyMap.set(String(r.day), {
        activeUsers: Number(r.active_users ?? 0),
        totalEvents: Number(r.total_events ?? 0),
        aiEvents: Number(r.ai_events ?? 0),
      });
    }
    const dailyActivity: DailyActivityPoint[] = buildDateKeys(clampedDays).map((date) => {
      const d = dailyMap.get(date);
      return {
        date,
        activeUsers: d?.activeUsers ?? 0,
        totalEvents: d?.totalEvents ?? 0,
        aiEvents: d?.aiEvents ?? 0,
      };
    });

    const actRow = (activeRes.rows[0] ?? {}) as Record<string, unknown>;
    const itemRow = (itemRes.rows[0] ?? {}) as Record<string, unknown>;
    const photoRow = (photoRes.rows[0] ?? {}) as Record<string, unknown>;
    const labelRow = (labelRes.rows[0] ?? {}) as Record<string, unknown>;

    const footprint: AdminDatabaseFootprint = {
      workspaces: Number((wsStatsRes.rows[0] as Record<string, unknown> | undefined)?.cnt ?? 0),
      containers: Number((containerRes.rows[0] as Record<string, unknown> | undefined)?.cnt ?? 0),
      items: Number(itemRow.cnt ?? 0),
      checkedOutItems: Number(itemRow.checked_out ?? 0),
      photosTotal: Number(photoRow.total ?? 0),
      photosCompleted: Number(photoRow.completed ?? 0),
      photosFailed: Number(photoRow.failed ?? 0),
      labelsTotal: Number(labelRow.total ?? 0),
      labelsClaimed: Number(labelRow.claimed ?? 0),
      totalInsuredValueCents: Number(itemRow.total_value_cents ?? 0),
    };

    const wsCountByUser = new Map<string, number>();
    const emailFromMember = new Map<string, string>();
    const joinedFromMember = new Map<string, string>();
    for (const m of memberRows) {
      wsCountByUser.set(m.userId, (wsCountByUser.get(m.userId) ?? 0) + 1);
      if (m.email && !emailFromMember.has(m.userId)) emailFromMember.set(m.userId, m.email);
      const jIso = toIso(m.joinedAt);
      if (!joinedFromMember.has(m.userId)) joinedFromMember.set(m.userId, jIso);
    }

    const containerCountByUser = new Map<string, number>();
    for (const r of userWsContainerRes.rows as Array<Record<string, unknown>>) {
      containerCountByUser.set(String(r.user_id), Number(r.cnt ?? 0));
    }
    const itemCountByUser = new Map<string, number>();
    for (const r of userWsItemRes.rows as Array<Record<string, unknown>>) {
      itemCountByUser.set(String(r.user_id), Number(r.cnt ?? 0));
    }

    const userMap = new Map<string, AdminUserRow>();
    for (const cu of cognitoUsers) {
      userMap.set(cu.userId, {
        userId: cu.userId,
        email: cu.email,
        status: cu.status,
        createdAt: cu.createdAt,
        lastActiveAt: null,
        workspaceCount: wsCountByUser.get(cu.userId) ?? 0,
        containerCount: containerCountByUser.get(cu.userId) ?? 0,
        itemCount: itemCountByUser.get(cu.userId) ?? 0,
        aiScans: 0,
        eventsInWindow: 0,
      });
    }

    for (const m of memberRows) {
      if (!userMap.has(m.userId)) {
        userMap.set(m.userId, {
          userId: m.userId,
          email: emailFromMember.get(m.userId) ?? null,
          status: "ACTIVE",
          createdAt: joinedFromMember.get(m.userId) ?? null,
          lastActiveAt: null,
          workspaceCount: wsCountByUser.get(m.userId) ?? 0,
          containerCount: containerCountByUser.get(m.userId) ?? 0,
          itemCount: itemCountByUser.get(m.userId) ?? 0,
          aiScans: 0,
          eventsInWindow: 0,
        });
      }
    }

    for (const r of userEventRes.rows as Array<Record<string, unknown>>) {
      const uid = String(r.user_id);
      const existing = userMap.get(uid);
      const lastActive = r.last_active_at ? String(r.last_active_at) : null;
      if (existing) {
        existing.email = existing.email ?? (r.email ? String(r.email) : null);
        existing.lastActiveAt = lastActive;
        existing.eventsInWindow = Number(r.events_in_window ?? 0);
        existing.aiScans = Number(r.ai_scans ?? 0);
      } else {
        userMap.set(uid, {
          userId: uid,
          email: r.email ? String(r.email) : null,
          status: "EXTERNAL",
          createdAt: null,
          lastActiveAt: lastActive,
          workspaceCount: wsCountByUser.get(uid) ?? 0,
          containerCount: containerCountByUser.get(uid) ?? 0,
          itemCount: itemCountByUser.get(uid) ?? 0,
          aiScans: Number(r.ai_scans ?? 0),
          eventsInWindow: Number(r.events_in_window ?? 0),
        });
      }
    }

    const users = Array.from(userMap.values()).sort((a, b) =>
      (b.lastActiveAt ?? b.createdAt ?? "").localeCompare(a.lastActiveAt ?? a.createdAt ?? ""),
    );

    const dau = Number(actRow.dau ?? 0);
    const wau = Number(actRow.wau ?? 0);
    const mau = Number(actRow.mau ?? 0);

    return {
      generatedAt: new Date().toISOString(),
      windowDays: clampedDays,
      summary: {
        totalUsers: users.length,
        dau,
        wau,
        mau,
        totalEventsInWindow: Number(actRow.total_events ?? 0),
        aiEventsInWindow: Number(actRow.ai_events ?? 0),
        errorEventsInWindow: Number(actRow.error_events ?? 0),
      },
      dailyActivity,
      components,
      footprint,
      users,
    };
  }

  async hybridSearch(input: SearchQueryInput): Promise<SearchHit[]> {
    const q = input.query.trim().toLowerCase();
    const limit = input.limit ?? 25;
    const vectorLiteral = `[${input.embedding.join(",")}]`;

    const result = await this.db.execute(sql`
      SELECT
        i.id AS item_id,
        i.name AS item_name,
        i.quantity AS quantity,
        i.category AS category,
        i.tags AS tags,
        i.source_photo_id AS source_photo_id,
        i.checked_out_to AS checked_out_to,
        c.id AS container_id,
        c.name AS container_name,
        c.location_id AS location_id,
        c.cover_photo_id AS cover_photo_id,
        l.short_code AS label_code,
        p.thumb_s3_key AS cover_thumb_s3_key,
        CASE
          WHEN i.embedding IS NOT NULL THEN GREATEST(0, 1 - (i.embedding <=> ${vectorLiteral}::vector))
          ELSE 0
        END AS semantic_score,
        similarity(i.search_text, ${q}::text) AS fuzzy_score,
        CASE
          WHEN lower(COALESCE(l.short_code, '')) = ${q}::text OR lower(i.name) LIKE '%' || ${q}::text || '%' THEN 1
          ELSE 0
        END AS exact_boost
      FROM items i
      INNER JOIN containers c ON c.id = i.container_id
      LEFT JOIN labels l ON l.id = c.label_id
      LEFT JOIN photos p ON p.id = COALESCE(i.source_photo_id, c.cover_photo_id)
      WHERE i.workspace_id = ${input.workspaceId}::uuid
      ORDER BY (
        0.55 * CASE
          WHEN i.embedding IS NOT NULL THEN GREATEST(0, 1 - (i.embedding <=> ${vectorLiteral}::vector))
          ELSE 0
        END
        + 0.35 * similarity(i.search_text, ${q}::text)
        + 0.10 * CASE
          WHEN lower(COALESCE(l.short_code, '')) = ${q}::text OR lower(i.name) LIKE '%' || ${q}::text || '%' THEN 1
          ELSE 0
        END
      ) DESC
      LIMIT ${limit}
    `);

    const locMap = await this.getLocationMap(input.workspaceId);
    const hits: SearchHit[] = [];
    for (const rawRow of result.rows) {
      const r = rawRow as Record<string, unknown>;
      const semantic = Number(r.semantic_score ?? 0);
      const fuzzy = Number(r.fuzzy_score ?? 0);
      const exact = Number(r.exact_boost ?? 0);
      const score = 0.55 * semantic + 0.35 * fuzzy + 0.1 * exact;
      if (score < 0.08 && exact === 0) continue;

      const matchReason: SearchHit["matchReason"] =
        exact > 0
          ? "exact"
          : semantic >= 0.25 && fuzzy >= 0.15
            ? "hybrid"
            : semantic >= fuzzy
              ? "semantic"
              : "fuzzy";

      const thumbKey = r.cover_thumb_s3_key ? String(r.cover_thumb_s3_key) : null;
      hits.push({
        itemId: String(r.item_id),
        itemName: String(r.item_name),
        quantity: Number(r.quantity ?? 1),
        category: r.category ? String(r.category) : null,
        tags: parsePgTags(r.tags),
        containerId: String(r.container_id),
        containerName: String(r.container_name),
        labelCode: r.label_code ? String(r.label_code) : null,
        locationPath: buildLocationPath(r.location_id ? String(r.location_id) : null, locMap),
        sourcePhotoId: r.source_photo_id ? String(r.source_photo_id) : null,
        coverThumbUrl: thumbKey ? await this.storage.getDownloadUrl(thumbKey) : null,
        checkedOutTo: r.checked_out_to ? String(r.checked_out_to) : null,
        score: Number(score.toFixed(4)),
        matchReason,
      });
    }
    return hits;
  }
}

interface MemWorkspace {
  id: string;
  name: string;
  ownerUserId: string;
  createdAt: string;
}

interface MemWorkspaceMember {
  workspaceId: string;
  userId: string;
  email: string | null;
  role: WorkspaceRole;
  joinedAt: string;
}

interface MemWorkspaceInvite {
  id: string;
  workspaceId: string;
  inviteCode: string;
  role: "editor" | "viewer";
  createdBy: string;
  expiresAt: string;
  maxUses: number;
  usesCount: number;
  createdAt: string;
}

interface MemLocation {
  id: string;
  workspaceId: string;
  parentId: string | null;
  name: string;
  createdAt: string;
}

interface MemLabel {
  id: string;
  workspaceId: string;
  shortCode: string;
  status: LabelStatus;
  batchId: string | null;
  createdAt: string;
}

interface MemContainer {
  id: string;
  workspaceId: string;
  labelId: string | null;
  locationId: string | null;
  name: string;
  notes: string | null;
  coverPhotoId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface MemPhoto extends PhotoRecord {
  aiRawJson: unknown;
}

interface MemItem extends Item {
  searchText: string;
  embedding: number[];
}

interface MemUsageEvent {
  id: string;
  userId: string;
  userEmail: string | null;
  workspaceId: string | null;
  component: UsageComponent;
  action: string;
  status: "ok" | "error";
  units: number;
  durationMs: number | null;
  createdAt: string;
}

export class InMemoryInventoryRepository implements InventoryRepository {
  private readonly workspaces = new Map<string, MemWorkspace>();
  private readonly members: MemWorkspaceMember[] = [];
  private readonly invites = new Map<string, MemWorkspaceInvite>();
  private readonly locations = new Map<string, MemLocation>();
  private readonly labels = new Map<string, MemLabel>();
  private readonly containers = new Map<string, MemContainer>();
  private readonly photos = new Map<string, MemPhoto>();
  private readonly items = new Map<string, MemItem>();
  private readonly usageEvents: MemUsageEvent[] = [];

  constructor(
    private readonly storage: StorageService,
    private readonly appBaseUrl: string,
  ) {}

  async ensureWorkspaceForUser(
    userId: string,
    email?: string | null,
  ): Promise<{ id: string; name: string; role: WorkspaceRole }> {
    const member = this.members.find((m) => m.userId === userId);
    if (member) {
      if (email && !member.email) member.email = email;
      const ws = this.workspaces.get(member.workspaceId);
      if (ws) return { id: ws.id, name: ws.name, role: member.role };
    }
    const created = await this.createWorkspace(userId, email ?? null, "My Home");
    return { id: created.id, name: created.name, role: created.role };
  }

  async listWorkspacesForUser(userId: string): Promise<Workspace[]> {
    const result: Workspace[] = [];
    for (const m of this.members) {
      if (m.userId !== userId) continue;
      const ws = this.workspaces.get(m.workspaceId);
      if (!ws) continue;
      const memberCount = this.members.filter((x) => x.workspaceId === ws.id).length;
      result.push({
        id: ws.id,
        name: ws.name,
        ownerUserId: ws.ownerUserId,
        role: m.role,
        memberCount,
        createdAt: ws.createdAt,
      });
    }
    return result;
  }

  async createWorkspace(
    userId: string,
    email: string | null,
    name: string,
  ): Promise<Workspace> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const ws: MemWorkspace = { id, name, ownerUserId: userId, createdAt: now };
    this.workspaces.set(id, ws);
    this.members.push({
      workspaceId: id,
      userId,
      email,
      role: "owner",
      joinedAt: now,
    });
    return {
      id,
      name,
      ownerUserId: userId,
      role: "owner",
      memberCount: 1,
      createdAt: now,
    };
  }

  async getMembership(
    workspaceId: string,
    userId: string,
  ): Promise<{ role: WorkspaceRole } | null> {
    const member = this.members.find(
      (m) => m.workspaceId === workspaceId && m.userId === userId,
    );
    return member ? { role: member.role } : null;
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    return this.members.filter((m) => m.workspaceId === workspaceId);
  }

  async removeWorkspaceMember(workspaceId: string, targetUserId: string): Promise<boolean> {
    const idx = this.members.findIndex(
      (m) => m.workspaceId === workspaceId && m.userId === targetUserId,
    );
    if (idx === -1) return false;
    this.members.splice(idx, 1);
    return true;
  }

  async createWorkspaceInvite(
    workspaceId: string,
    createdBy: string,
    role: "editor" | "viewer",
    maxUses: number,
  ): Promise<WorkspaceInvite> {
    const inviteCode = generateShortCode();
    const now = new Date().toISOString();
    const invite: MemWorkspaceInvite = {
      id: randomUUID(),
      workspaceId,
      inviteCode,
      role,
      createdBy,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      maxUses,
      usesCount: 0,
      createdAt: now,
    };
    this.invites.set(inviteCode, invite);
    const { createdBy: _cb, ...out } = invite;
    return out;
  }

  async joinWorkspaceByInviteCode(
    userId: string,
    email: string | null,
    inviteCode: string,
  ): Promise<Workspace> {
    const normalized = normalizeShortCode(inviteCode);
    const invite = this.invites.get(normalized);
    if (!invite) throw new Error("Invite code not found.");
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
      throw new Error("Invite code has expired.");
    }
    if (invite.usesCount >= invite.maxUses) {
      throw new Error("Invite code has reached its maximum number of uses.");
    }

    const existing = await this.getMembership(invite.workspaceId, userId);
    if (!existing) {
      this.members.push({
        workspaceId: invite.workspaceId,
        userId,
        email,
        role: invite.role,
        joinedAt: new Date().toISOString(),
      });
      invite.usesCount += 1;
    }

    const list = await this.listWorkspacesForUser(userId);
    const joined = list.find((w) => w.id === invite.workspaceId);
    if (!joined) throw new Error("Failed to load joined workspace.");
    return joined;
  }

  private mapLabel(l: MemLabel): Label {
    return {
      ...l,
      qrUrl: buildLabelUrl(this.appBaseUrl, l.shortCode),
    };
  }

  async createLabelBatch(workspaceId: string, count: number, batchId: string): Promise<Label[]> {
    const existingCodes = new Set(Array.from(this.labels.values()).map((l) => l.shortCode));
    const created: Label[] = [];
    while (created.length < count) {
      const shortCode = generateShortCode();
      if (existingCodes.has(shortCode)) continue;
      existingCodes.add(shortCode);
      const label: MemLabel = {
        id: randomUUID(),
        workspaceId,
        shortCode,
        status: "unclaimed",
        batchId,
        createdAt: new Date().toISOString(),
      };
      this.labels.set(label.id, label);
      created.push(this.mapLabel(label));
    }
    return created;
  }

  async getLabelByShortCode(workspaceId: string, shortCode: string): Promise<Label | null> {
    const normalized = normalizeShortCode(shortCode);
    for (const l of this.labels.values()) {
      if (l.workspaceId === workspaceId && l.shortCode === normalized) {
        return this.mapLabel(l);
      }
    }
    return null;
  }

  async unlinkLabel(workspaceId: string, shortCode: string): Promise<Label | null> {
    const normalized = normalizeShortCode(shortCode);
    for (const l of this.labels.values()) {
      if (l.workspaceId === workspaceId && l.shortCode === normalized) {
        for (const c of this.containers.values()) {
          if (c.workspaceId === workspaceId && c.labelId === l.id) {
            c.labelId = null;
            c.updatedAt = new Date().toISOString();
          }
        }
        l.status = "unclaimed";
        return this.mapLabel(l);
      }
    }
    return null;
  }

  async listLocations(workspaceId: string): Promise<Location[]> {
    return Array.from(this.locations.values())
      .filter((l) => l.workspaceId === workspaceId)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async createLocation(
    workspaceId: string,
    name: string,
    parentId?: string | null,
  ): Promise<Location> {
    const loc: MemLocation = {
      id: randomUUID(),
      workspaceId,
      parentId: parentId ?? null,
      name,
      createdAt: new Date().toISOString(),
    };
    this.locations.set(loc.id, loc);
    return loc;
  }

  private getLocationMap(
    workspaceId: string,
  ): Map<string, { name: string; parentId: string | null }> {
    const map = new Map<string, { name: string; parentId: string | null }>();
    for (const l of this.locations.values()) {
      if (l.workspaceId === workspaceId) {
        map.set(l.id, { name: l.name, parentId: l.parentId });
      }
    }
    return map;
  }

  async listContainers(workspaceId: string): Promise<Container[]> {
    const locMap = this.getLocationMap(workspaceId);
    const list = Array.from(this.containers.values())
      .filter((c) => c.workspaceId === workspaceId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    return Promise.all(
      list.map(async (c) => {
        const cPhotos = Array.from(this.photos.values()).filter((p) => p.containerId === c.id);
        const coverPhoto = cPhotos.find((p) => p.id === c.coverPhotoId) ?? cPhotos[0] ?? null;
        const containerItems = Array.from(this.items.values()).filter(
          (i) => i.containerId === c.id,
        );
        const totalValueCents = containerItems.reduce(
          (sum, it) => sum + (it.estimatedValueCents ?? 0),
          0,
        );
        const checkedOutCount = containerItems.filter((it) => Boolean(it.checkedOutTo)).length;
        const label = c.labelId ? (this.labels.get(c.labelId) ?? null) : null;
        return {
          id: c.id,
          workspaceId: c.workspaceId,
          labelId: c.labelId,
          labelCode: label?.shortCode ?? null,
          locationId: c.locationId,
          locationPath: buildLocationPath(c.locationId, locMap),
          name: c.name,
          notes: c.notes,
          coverPhotoId: coverPhoto?.id ?? null,
          coverThumbUrl: coverPhoto
            ? await this.storage.getDownloadUrl(coverPhoto.thumbS3Key)
            : null,
          itemCount: containerItems.length,
          photoCount: cPhotos.length,
          totalValueCents,
          checkedOutCount,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        };
      }),
    );
  }

  async createContainer(
    workspaceId: string,
    input: { name: string; labelCode?: string; locationId?: string | null; notes?: string | null },
  ): Promise<ContainerDetail> {
    let labelId: string | null = null;
    if (input.labelCode) {
      const normalized = normalizeShortCode(input.labelCode);
      const existing = Array.from(this.labels.values()).find(
        (l) => l.workspaceId === workspaceId && l.shortCode === normalized,
      );
      if (existing) {
        if (existing.status === "claimed") {
          throw new Error(`Label ${normalized} is already claimed.`);
        }
        existing.status = "claimed";
        labelId = existing.id;
      } else {
        const createdLabel: MemLabel = {
          id: randomUUID(),
          workspaceId,
          shortCode: normalized,
          status: "claimed",
          batchId: null,
          createdAt: new Date().toISOString(),
        };
        this.labels.set(createdLabel.id, createdLabel);
        labelId = createdLabel.id;
      }
    }

    const now = new Date().toISOString();
    const container: MemContainer = {
      id: randomUUID(),
      workspaceId,
      labelId,
      locationId: input.locationId ?? null,
      name: input.name,
      notes: input.notes ?? null,
      coverPhotoId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.containers.set(container.id, container);

    const detail = await this.getContainerDetail(workspaceId, container.id);
    if (!detail) throw new Error("Failed to load created container.");
    return detail;
  }

  async getContainerDetail(
    workspaceId: string,
    containerId: string,
  ): Promise<ContainerDetail | null> {
    const c = this.containers.get(containerId);
    if (!c || c.workspaceId !== workspaceId) return null;

    const locMap = this.getLocationMap(workspaceId);
    const label = c.labelId ? (this.labels.get(c.labelId) ?? null) : null;
    const cPhotos = Array.from(this.photos.values())
      .filter((p) => p.containerId === c.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const mappedPhotos: Photo[] = await Promise.all(
      cPhotos.map(async (p) => ({
        id: p.id,
        workspaceId: p.workspaceId,
        containerId: p.containerId,
        s3Key: p.s3Key,
        thumbS3Key: p.thumbS3Key,
        url: await this.storage.getDownloadUrl(p.s3Key),
        thumbUrl: await this.storage.getDownloadUrl(p.thumbS3Key),
        width: p.width,
        height: p.height,
        aiStatus: p.aiStatus,
        aiModel: p.aiModel,
        createdAt: p.createdAt,
      })),
    );
    const coverPhoto = mappedPhotos.find((p) => p.id === c.coverPhotoId) ?? mappedPhotos[0] ?? null;

    const mappedItems: Item[] = Array.from(this.items.values())
      .filter((it) => it.containerId === c.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(({ searchText: _s, embedding: _e, ...rest }) => rest);

    const totalValueCents = mappedItems.reduce(
      (sum, it) => sum + (it.estimatedValueCents ?? 0),
      0,
    );
    const checkedOutCount = mappedItems.filter((it) => Boolean(it.checkedOutTo)).length;

    return {
      id: c.id,
      workspaceId: c.workspaceId,
      labelId: c.labelId,
      labelCode: label?.shortCode ?? null,
      locationId: c.locationId,
      locationPath: buildLocationPath(c.locationId, locMap),
      name: c.name,
      notes: c.notes,
      coverPhotoId: coverPhoto?.id ?? null,
      coverThumbUrl: coverPhoto?.thumbUrl ?? null,
      itemCount: mappedItems.length,
      photoCount: mappedPhotos.length,
      totalValueCents,
      checkedOutCount,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      photos: mappedPhotos,
      items: mappedItems,
    };
  }

  async getContainerDetailByLabelId(
    workspaceId: string,
    labelId: string,
  ): Promise<ContainerDetail | null> {
    for (const c of this.containers.values()) {
      if (c.workspaceId === workspaceId && c.labelId === labelId) {
        return this.getContainerDetail(workspaceId, c.id);
      }
    }
    return null;
  }

  async updateContainer(
    workspaceId: string,
    containerId: string,
    input: {
      name?: string;
      locationId?: string | null;
      notes?: string | null;
      coverPhotoId?: string | null;
    },
  ): Promise<ContainerDetail | null> {
    const c = this.containers.get(containerId);
    if (!c || c.workspaceId !== workspaceId) return null;
    if (input.name !== undefined) c.name = input.name;
    if (input.locationId !== undefined) {
      if (input.locationId !== null) {
        const loc = this.locations.get(input.locationId);
        if (!loc || loc.workspaceId !== workspaceId) {
          throw new Error("Location not found in this workspace.");
        }
      }
      c.locationId = input.locationId;
    }
    if (input.notes !== undefined) c.notes = input.notes;
    if (input.coverPhotoId !== undefined) {
      if (input.coverPhotoId !== null) {
        const ph = this.photos.get(input.coverPhotoId);
        if (!ph || ph.workspaceId !== workspaceId || ph.containerId !== containerId) {
          throw new Error("Cover photo not found in this container.");
        }
      }
      c.coverPhotoId = input.coverPhotoId;
    }
    c.updatedAt = new Date().toISOString();
    return this.getContainerDetail(workspaceId, containerId);
  }

  async deleteContainer(workspaceId: string, containerId: string): Promise<boolean> {
    const c = this.containers.get(containerId);
    if (!c || c.workspaceId !== workspaceId) return false;
    if (c.labelId) {
      const label = this.labels.get(c.labelId);
      if (label) label.status = "unclaimed";
    }
    for (const [id, p] of this.photos.entries()) {
      if (p.containerId === containerId) this.photos.delete(id);
    }
    for (const [id, it] of this.items.entries()) {
      if (it.containerId === containerId) this.items.delete(id);
    }
    this.containers.delete(containerId);
    return true;
  }

  async createPhotoRecord(
    workspaceId: string,
    containerId: string,
    input: {
      s3Key: string;
      thumbS3Key: string;
      width?: number | null;
      height?: number | null;
    },
  ): Promise<PhotoRecord> {
    const photo: MemPhoto = {
      id: randomUUID(),
      workspaceId,
      containerId,
      s3Key: input.s3Key,
      thumbS3Key: input.thumbS3Key,
      width: input.width ?? null,
      height: input.height ?? null,
      aiStatus: "pending",
      aiModel: null,
      aiRawJson: null,
      createdAt: new Date().toISOString(),
    };
    this.photos.set(photo.id, photo);
    const c = this.containers.get(containerId);
    if (c && !c.coverPhotoId) {
      c.coverPhotoId = photo.id;
      c.updatedAt = new Date().toISOString();
    }
    const { aiRawJson: _r, ...record } = photo;
    return record;
  }

  async getPhotoRecord(
    workspaceId: string,
    containerId: string,
    photoId: string,
  ): Promise<PhotoRecord | null> {
    const p = this.photos.get(photoId);
    if (!p || p.workspaceId !== workspaceId || p.containerId !== containerId) return null;
    const { aiRawJson: _r, ...record } = p;
    return record;
  }

  async markPhotoAnalysis(
    workspaceId: string,
    photoId: string,
    status: AiStatus,
    aiModel: string | null,
    rawJson: unknown,
  ): Promise<void> {
    const p = this.photos.get(photoId);
    if (!p || p.workspaceId !== workspaceId) return;
    p.aiStatus = status;
    p.aiModel = aiModel;
    p.aiRawJson = rawJson;
  }

  async saveItemsBatch(
    workspaceId: string,
    containerId: string,
    mode: "replace" | "upsert",
    itemsInput: Array<SaveItemInput & { searchText: string; embedding: number[] }>,
  ): Promise<Item[]> {
    if (mode === "replace") {
      for (const [id, it] of this.items.entries()) {
        if (it.workspaceId === workspaceId && it.containerId === containerId) {
          this.items.delete(id);
        }
      }
    }

    const now = new Date().toISOString();
    const saved: Item[] = [];
    for (const it of itemsInput) {
      const existing = it.id ? this.items.get(it.id) : undefined;
      if (mode === "upsert" && existing && existing.containerId === containerId) {
        existing.sourcePhotoId = it.sourcePhotoId ?? null;
        existing.name = it.name;
        existing.quantity = it.quantity;
        existing.category = it.category ?? null;
        existing.tags = it.tags;
        existing.notes = it.notes ?? null;
        existing.source = it.source;
        existing.bbox = it.bbox ?? null;
        if (it.estimatedValueCents !== undefined) {
          existing.estimatedValueCents = it.estimatedValueCents;
        }
        if (it.purchaseDate !== undefined) {
          existing.purchaseDate = it.purchaseDate;
        }
        if (it.serialNumber !== undefined) {
          existing.serialNumber = it.serialNumber;
        }
        if (it.checkedOutTo !== undefined) {
          existing.checkedOutTo = it.checkedOutTo?.trim() ? it.checkedOutTo.trim() : null;
          existing.checkedOutAt = existing.checkedOutTo ? (it.checkedOutAt ?? now) : null;
        }
        existing.searchText = it.searchText;
        existing.embedding = it.embedding;
        existing.updatedAt = now;
        const { searchText: _s, embedding: _e, ...clean } = existing;
        saved.push(clean);
      } else {
        const outTo = it.checkedOutTo?.trim() ? it.checkedOutTo.trim() : null;
        const memItem: MemItem = {
          id: it.id ?? randomUUID(),
          workspaceId,
          containerId,
          sourcePhotoId: it.sourcePhotoId ?? null,
          name: it.name,
          quantity: it.quantity,
          category: it.category ?? null,
          tags: it.tags,
          notes: it.notes ?? null,
          source: it.source,
          bbox: it.bbox ?? null,
          estimatedValueCents: it.estimatedValueCents ?? null,
          purchaseDate: it.purchaseDate ?? null,
          serialNumber: it.serialNumber ?? null,
          checkedOutTo: outTo,
          checkedOutAt: outTo ? (it.checkedOutAt ?? now) : null,
          searchText: it.searchText,
          embedding: it.embedding,
          createdAt: now,
          updatedAt: now,
        };
        this.items.set(memItem.id, memItem);
        const { searchText: _s, embedding: _e, ...clean } = memItem;
        saved.push(clean);
      }
    }

    const c = this.containers.get(containerId);
    if (c) c.updatedAt = now;
    return saved;
  }

  async setItemCheckout(
    workspaceId: string,
    containerId: string,
    itemId: string,
    checkedOutTo: string | null,
  ): Promise<Item | null> {
    const it = this.items.get(itemId);
    if (!it || it.workspaceId !== workspaceId || it.containerId !== containerId) return null;
    const clean = checkedOutTo?.trim() ? checkedOutTo.trim() : null;
    const now = new Date().toISOString();
    it.checkedOutTo = clean;
    it.checkedOutAt = clean ? now : null;
    it.updatedAt = now;
    const { searchText: _s, embedding: _e, ...rest } = it;
    return rest;
  }

  async listCheckedOutItems(workspaceId: string): Promise<CheckedOutItem[]> {
    const locMap = this.getLocationMap(workspaceId);
    const out: CheckedOutItem[] = [];
    for (const it of this.items.values()) {
      if (it.workspaceId !== workspaceId || !it.checkedOutTo) continue;
      const c = this.containers.get(it.containerId);
      if (!c) continue;
      const label = c.labelId ? (this.labels.get(c.labelId) ?? null) : null;
      out.push({
        itemId: it.id,
        itemName: it.name,
        quantity: it.quantity,
        category: it.category,
        containerId: c.id,
        containerName: c.name,
        labelCode: label?.shortCode ?? null,
        locationPath: buildLocationPath(c.locationId, locMap),
        checkedOutTo: it.checkedOutTo,
        checkedOutAt: it.checkedOutAt,
        estimatedValueCents: it.estimatedValueCents,
      });
    }
    return out.sort((a, b) => (b.checkedOutAt ?? "").localeCompare(a.checkedOutAt ?? ""));
  }

  async listExportBundle(workspaceId: string): Promise<InventoryExportBundle> {
    const ws = this.workspaces.get(workspaceId);
    const locMap = this.getLocationMap(workspaceId);
    const containerList = Array.from(this.containers.values())
      .filter((c) => c.workspaceId === workspaceId)
      .sort((a, b) => a.name.localeCompare(b.name));

    const entries: ExportContainerEntry[] = containerList.map((c) => {
      const label = c.labelId ? (this.labels.get(c.labelId) ?? null) : null;
      const cPhotos = Array.from(this.photos.values()).filter((p) => p.containerId === c.id);
      const coverPhoto = cPhotos.find((p) => p.id === c.coverPhotoId) ?? cPhotos[0] ?? null;
      const cItems = Array.from(this.items.values())
        .filter((it) => it.containerId === c.id)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(({ searchText: _s, embedding: _e, ...rest }) => rest);
      return {
        id: c.id,
        name: c.name,
        labelCode: label?.shortCode ?? null,
        locationPath: buildLocationPath(c.locationId, locMap),
        notes: c.notes,
        coverThumbS3Key: coverPhoto?.thumbS3Key ?? null,
        items: cItems,
      };
    });

    return {
      workspaceName: ws?.name ?? "My Home",
      generatedAt: new Date().toISOString(),
      containers: entries,
    };
  }

  async deleteUserAccountData(
    userId: string,
  ): Promise<{ deletedWorkspaces: number; removedMemberships: number }> {
    const ownedIds: string[] = [];
    for (const [id, ws] of this.workspaces.entries()) {
      if (ws.ownerUserId === userId) ownedIds.push(id);
    }
    const ownedSet = new Set(ownedIds);
    for (const id of ownedIds) {
      this.workspaces.delete(id);
      for (const [lid, loc] of this.locations.entries()) {
        if (loc.workspaceId === id) this.locations.delete(lid);
      }
      for (const [lbid, lb] of this.labels.entries()) {
        if (lb.workspaceId === id) this.labels.delete(lbid);
      }
      for (const [cid, c] of this.containers.entries()) {
        if (c.workspaceId === id) this.containers.delete(cid);
      }
      for (const [pid, p] of this.photos.entries()) {
        if (p.workspaceId === id) this.photos.delete(pid);
      }
      for (const [iid, it] of this.items.entries()) {
        if (it.workspaceId === id) this.items.delete(iid);
      }
    }
    for (const [code, inv] of this.invites.entries()) {
      if (ownedSet.has(inv.workspaceId)) this.invites.delete(code);
    }

    let removedMemberships = 0;
    for (let i = this.members.length - 1; i >= 0; i -= 1) {
      const m = this.members[i]!;
      if (m.userId === userId || ownedSet.has(m.workspaceId)) {
        if (m.userId === userId) removedMemberships += 1;
        this.members.splice(i, 1);
      }
    }

    return { deletedWorkspaces: ownedIds.length, removedMemberships };
  }

  async recordUsageEvent(input: UsageEventInput): Promise<void> {
    this.usageEvents.push({
      id: randomUUID(),
      userId: input.userId,
      userEmail: input.userEmail ?? null,
      workspaceId: input.workspaceId ?? null,
      component: input.component,
      action: input.action,
      status: input.status === "error" ? "error" : "ok",
      units: Math.max(0, Math.round(input.units ?? 1)),
      durationMs:
        input.durationMs !== null && input.durationMs !== undefined && Number.isFinite(input.durationMs)
          ? Math.max(0, Math.round(input.durationMs))
          : null,
      createdAt: new Date().toISOString(),
    });
  }

  async countUserUsageSince(
    userId: string,
    component: UsageComponent,
    sinceIso: string,
  ): Promise<number> {
    const sinceMs = Date.parse(sinceIso);
    let count = 0;
    for (const ev of this.usageEvents) {
      if (
        ev.userId === userId &&
        ev.component === component &&
        ev.status === "ok" &&
        Date.parse(ev.createdAt) >= sinceMs
      ) {
        count += 1;
      }
    }
    return count;
  }

  async getAdminReportData(
    windowDays: number,
    cognitoUsers: CognitoUserSummary[],
  ): Promise<Omit<AdminReportResponse, "storage">> {
    const clampedDays = Math.max(1, Math.min(90, Math.round(windowDays)));
    const nowMs = Date.now();
    const cut1d = nowMs - 1 * 86_400_000;
    const cut7d = nowMs - 7 * 86_400_000;
    const cut30d = nowMs - 30 * 86_400_000;
    const cutWin = nowMs - clampedDays * 86_400_000;

    const dauSet = new Set<string>();
    const wauSet = new Set<string>();
    const mauSet = new Set<string>();
    let totalEventsInWindow = 0;
    let aiEventsInWindow = 0;
    let errorEventsInWindow = 0;

    const compAgg = new Map<
      UsageComponent,
      {
        events: number;
        units: number;
        errors: number;
        users: Set<string>;
        durSum: number;
        durCnt: number;
        lastUsedAt: string | null;
      }
    >();
    const dailyAgg = new Map<
      string,
      { users: Set<string>; totalEvents: number; aiEvents: number }
    >();
    const userEventAgg = new Map<
      string,
      { email: string | null; lastActiveAt: string | null; eventsInWindow: number; aiScans: number }
    >();

    for (const ev of this.usageEvents) {
      const ts = Date.parse(ev.createdAt);
      if (ts >= cut1d) dauSet.add(ev.userId);
      if (ts >= cut7d) wauSet.add(ev.userId);
      if (ts >= cut30d) mauSet.add(ev.userId);

      const uAgg = userEventAgg.get(ev.userId) ?? {
        email: null,
        lastActiveAt: null,
        eventsInWindow: 0,
        aiScans: 0,
      };
      if (ev.userEmail && !uAgg.email) uAgg.email = ev.userEmail;
      if (!uAgg.lastActiveAt || ev.createdAt > uAgg.lastActiveAt) {
        uAgg.lastActiveAt = ev.createdAt;
      }

      if (ts >= cutWin) {
        totalEventsInWindow += 1;
        const isAi = AI_COMPONENT_SET.has(ev.component);
        if (isAi) aiEventsInWindow += 1;
        if (ev.status === "error") errorEventsInWindow += 1;
        uAgg.eventsInWindow += 1;
        if (ev.component === "bedrock_vision") uAgg.aiScans += 1;

        const c = compAgg.get(ev.component) ?? {
          events: 0,
          units: 0,
          errors: 0,
          users: new Set<string>(),
          durSum: 0,
          durCnt: 0,
          lastUsedAt: null,
        };
        c.events += 1;
        c.units += ev.units;
        if (ev.status === "error") c.errors += 1;
        c.users.add(ev.userId);
        if (ev.durationMs !== null) {
          c.durSum += ev.durationMs;
          c.durCnt += 1;
        }
        if (!c.lastUsedAt || ev.createdAt > c.lastUsedAt) c.lastUsedAt = ev.createdAt;
        compAgg.set(ev.component, c);

        const day = ev.createdAt.slice(0, 10);
        const d = dailyAgg.get(day) ?? { users: new Set<string>(), totalEvents: 0, aiEvents: 0 };
        d.users.add(ev.userId);
        d.totalEvents += 1;
        if (isAi) d.aiEvents += 1;
        dailyAgg.set(day, d);
      }
      userEventAgg.set(ev.userId, uAgg);
    }

    const components: ComponentUsageSummary[] = USAGE_COMPONENT_META.map((meta) => {
      const c = compAgg.get(meta.component);
      return {
        component: meta.component,
        label: meta.label,
        events: c?.events ?? 0,
        units: c?.units ?? 0,
        errors: c?.errors ?? 0,
        uniqueUsers: c?.users.size ?? 0,
        avgDurationMs: c && c.durCnt > 0 ? Math.round(c.durSum / c.durCnt) : null,
        lastUsedAt: c?.lastUsedAt ?? null,
      };
    });

    const dailyActivity: DailyActivityPoint[] = buildDateKeys(clampedDays).map((date) => {
      const d = dailyAgg.get(date);
      return {
        date,
        activeUsers: d?.users.size ?? 0,
        totalEvents: d?.totalEvents ?? 0,
        aiEvents: d?.aiEvents ?? 0,
      };
    });

    const allItems = Array.from(this.items.values());
    const allPhotos = Array.from(this.photos.values());
    const allLabels = Array.from(this.labels.values());
    const footprint: AdminDatabaseFootprint = {
      workspaces: this.workspaces.size,
      containers: this.containers.size,
      items: allItems.length,
      checkedOutItems: allItems.filter((it) => Boolean(it.checkedOutTo)).length,
      photosTotal: allPhotos.length,
      photosCompleted: allPhotos.filter((p) => p.aiStatus === "completed").length,
      photosFailed: allPhotos.filter((p) => p.aiStatus === "failed").length,
      labelsTotal: allLabels.length,
      labelsClaimed: allLabels.filter((l) => l.status === "claimed").length,
      totalInsuredValueCents: allItems.reduce((s, it) => s + (it.estimatedValueCents ?? 0), 0),
    };

    const userIds = new Set<string>();
    for (const cu of cognitoUsers) userIds.add(cu.userId);
    for (const m of this.members) userIds.add(m.userId);
    for (const uid of userEventAgg.keys()) userIds.add(uid);

    const cuById = new Map(cognitoUsers.map((u) => [u.userId, u]));
    const users: AdminUserRow[] = Array.from(userIds).map((uid) => {
      const cu = cuById.get(uid);
      const memberRows = this.members.filter((m) => m.userId === uid);
      const wsIds = new Set(memberRows.map((m) => m.workspaceId));
      const containerCount = Array.from(this.containers.values()).filter((c) =>
        wsIds.has(c.workspaceId),
      ).length;
      const itemCount = allItems.filter((it) => wsIds.has(it.workspaceId)).length;
      const uEv = userEventAgg.get(uid);
      return {
        userId: uid,
        email: cu?.email ?? memberRows.find((m) => m.email)?.email ?? uEv?.email ?? null,
        status: cu?.status ?? (memberRows.length > 0 ? "ACTIVE" : "EXTERNAL"),
        createdAt: cu?.createdAt ?? memberRows[0]?.joinedAt ?? null,
        lastActiveAt: uEv?.lastActiveAt ?? null,
        workspaceCount: wsIds.size,
        containerCount,
        itemCount,
        aiScans: uEv?.aiScans ?? 0,
        eventsInWindow: uEv?.eventsInWindow ?? 0,
      };
    });
    users.sort((a, b) =>
      (b.lastActiveAt ?? b.createdAt ?? "").localeCompare(a.lastActiveAt ?? a.createdAt ?? ""),
    );

    return {
      generatedAt: new Date().toISOString(),
      windowDays: clampedDays,
      summary: {
        totalUsers: users.length,
        dau: dauSet.size,
        wau: wauSet.size,
        mau: mauSet.size,
        totalEventsInWindow,
        aiEventsInWindow,
        errorEventsInWindow,
      },
      dailyActivity,
      components,
      footprint,
      users,
    };
  }

  async hybridSearch(input: SearchQueryInput): Promise<SearchHit[]> {
    const q = input.query.trim().toLowerCase();
    const limit = input.limit ?? 25;
    const locMap = this.getLocationMap(input.workspaceId);

    const scored: Array<{ score: number; hit: SearchHit }> = [];
    for (const it of this.items.values()) {
      if (it.workspaceId !== input.workspaceId) continue;
      const c = this.containers.get(it.containerId);
      if (!c) continue;
      const label = c.labelId ? (this.labels.get(c.labelId) ?? null) : null;
      const labelCode = label?.shortCode ?? null;

      const semantic = Math.max(0, cosineSimilarity(it.embedding, input.embedding));
      const fuzzy = trigramSimilarity(it.searchText, q);
      const exact =
        (labelCode && labelCode.toLowerCase() === q) ||
        it.name.toLowerCase().includes(q) ||
        it.tags.some((t) => t.toLowerCase().includes(q)) ||
        c.name.toLowerCase().includes(q)
          ? 1
          : 0;

      const score = 0.55 * semantic + 0.35 * fuzzy + 0.1 * exact;
      if (score < 0.08 && exact === 0) continue;

      const photo =
        (it.sourcePhotoId ? this.photos.get(it.sourcePhotoId) : null) ??
        (c.coverPhotoId ? this.photos.get(c.coverPhotoId) : null);

      const matchReason: SearchHit["matchReason"] =
        exact > 0
          ? "exact"
          : semantic >= 0.25 && fuzzy >= 0.15
            ? "hybrid"
            : semantic >= fuzzy
              ? "semantic"
              : "fuzzy";

      scored.push({
        score,
        hit: {
          itemId: it.id,
          itemName: it.name,
          quantity: it.quantity,
          category: it.category,
          tags: it.tags,
          containerId: c.id,
          containerName: c.name,
          labelCode,
          locationPath: buildLocationPath(c.locationId, locMap),
          sourcePhotoId: it.sourcePhotoId,
          coverThumbUrl: photo ? await this.storage.getDownloadUrl(photo.thumbS3Key) : null,
          checkedOutTo: it.checkedOutTo,
          score: Number(score.toFixed(4)),
          matchReason,
        },
      });
    }

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.hit);
  }

  async seedDemoData(userId: string): Promise<void> {
    const ws = await this.ensureWorkspaceForUser(userId, `${userId}@local.dev`);
    const garage = await this.createLocation(ws.id, "Garage", null);
    const shelf2 = await this.createLocation(ws.id, "Shelf 2", garage.id);
    const closet = await this.createLocation(ws.id, "Hall Closet", null);

    const c1 = await this.createContainer(ws.id, {
      name: "Camping & Outdoor Gear",
      labelCode: "7K9M-2P4X",
      locationId: shelf2.id,
      notes: "Clear 66qt tote, top shelf left side",
    });

    const demoSvg = buildDemoBinSvg();
    const demoKey = `photos/full/${ws.id}/${c1.id}/demo-camping-bin.svg`;
    const demoThumbKey = `photos/thumbs/${ws.id}/${c1.id}/demo-camping-bin.svg`;
    await this.storage.putObject(demoKey, demoSvg, "image/svg+xml");
    await this.storage.putObject(demoThumbKey, demoSvg, "image/svg+xml");

    const p1 = await this.createPhotoRecord(ws.id, c1.id, {
      s3Key: demoKey,
      thumbS3Key: demoThumbKey,
      width: 1200,
      height: 800,
    });
    await this.markPhotoAnalysis(ws.id, p1.id, "completed", "local-mock-nova-pro", { seeded: true });

    const c1Items: SaveItemInput[] = [
      {
        sourcePhotoId: p1.id,
        name: "LED Headlamp",
        quantity: 2,
        category: "Lighting",
        tags: ["camping", "hiking", "flashlight", "outdoor"],
        notes: "Black strap, AAA batteries installed",
        source: "ai",
        bbox: { x1: 95, y1: 140, x2: 375, y2: 430 },
      },
      {
        sourcePhotoId: p1.id,
        name: "Aluminum Tent Stakes",
        quantity: 12,
        category: "Shelter",
        tags: ["camping", "tent", "stakes", "outdoor"],
        notes: "Yellow stakes bundled with paracord",
        source: "ai",
        bbox: { x1: 420, y1: 125, x2: 725, y2: 445 },
      },
      {
        sourcePhotoId: p1.id,
        name: "Camp Stove Fuel Canister",
        quantity: 2,
        category: "Cooking",
        tags: ["camping", "stove", "fuel", "isobutane"],
        notes: "230g canisters, one unopened",
        source: "ai",
        bbox: { x1: 760, y1: 155, x2: 930, y2: 470 },
      },
      {
        sourcePhotoId: p1.id,
        name: "USB-C Charging Cable",
        quantity: 3,
        category: "Electronics",
        tags: ["cable", "charger", "power", "hdmi"],
        notes: "Braided 6ft cables in zip pouch",
        source: "ai",
        bbox: { x1: 125, y1: 505, x2: 445, y2: 830 },
      },
      {
        sourcePhotoId: p1.id,
        name: "Compact First Aid Kit",
        quantity: 1,
        category: "Safety",
        tags: ["medical", "bandages", "emergency", "camping"],
        notes: "Red hard-shell pouch",
        source: "ai",
        bbox: { x1: 505, y1: 515, x2: 845, y2: 845 },
      },
      {
        sourcePhotoId: null,
        name: "Spare Rainfly Patch Tape",
        quantity: 1,
        category: "Repair",
        tags: ["tent", "repair", "tape", "camping"],
        notes: "Tucked under bottom mat",
        source: "manual",
        bbox: null,
      },
    ];

    await this.saveItemsBatch(
      ws.id,
      c1.id,
      "replace",
      c1Items.map((it) => {
        const searchText = buildSearchText(it, c1.name, c1.labelCode);
        return { ...it, searchText, embedding: computeLocalEmbedding(searchText) };
      }),
    );

    const c2 = await this.createContainer(ws.id, {
      name: "Tech Cables & Adapters",
      labelCode: "4P8N-9R2C",
      locationId: closet.id,
      notes: "Labelled charcoal fabric bin",
    });
    const techSvg = buildDemoTechSvg();
    const techKey = `photos/full/${ws.id}/${c2.id}/demo-tech-bin.svg`;
    const techThumbKey = `photos/thumbs/${ws.id}/${c2.id}/demo-tech-bin.svg`;
    await this.storage.putObject(techKey, techSvg, "image/svg+xml");
    await this.storage.putObject(techThumbKey, techSvg, "image/svg+xml");

    const p2 = await this.createPhotoRecord(ws.id, c2.id, {
      s3Key: techKey,
      thumbS3Key: techThumbKey,
      width: 1200,
      height: 800,
    });
    await this.markPhotoAnalysis(ws.id, p2.id, "completed", "local-mock-nova-pro", { seeded: true });

    const c2Items: SaveItemInput[] = [
      {
        sourcePhotoId: p2.id,
        name: "HDMI Cable (10ft)",
        quantity: 2,
        category: "Video",
        tags: ["hdmi", "cable", "monitor", "tv"],
        notes: "4K braided",
        source: "ai",
        bbox: { x1: 110, y1: 180, x2: 460, y2: 520 },
      },
      {
        sourcePhotoId: p2.id,
        name: "65W GaN Wall Charger",
        quantity: 1,
        category: "Power",
        tags: ["usb-c", "charger", "adapter", "laptop"],
        notes: "Dual port",
        source: "ai",
        bbox: { x1: 520, y1: 210, x2: 860, y2: 560 },
      },
      {
        sourcePhotoId: p2.id,
        name: "DisplayPort to HDMI Adapter",
        quantity: 1,
        category: "Video",
        tags: ["adapter", "hdmi", "displayport", "desk"],
        notes: "In front pocket",
        source: "ai",
        bbox: { x1: 310, y1: 600, x2: 690, y2: 850 },
      },
    ];
    await this.saveItemsBatch(
      ws.id,
      c2.id,
      "replace",
      c2Items.map((it) => {
        const searchText = buildSearchText(it, c2.name, c2.labelCode);
        return { ...it, searchText, embedding: computeLocalEmbedding(searchText) };
      }),
    );

    const unclaimed: MemLabel = {
      id: randomUUID(),
      workspaceId: ws.id,
      shortCode: "DEMO-0001",
      status: "unclaimed",
      batchId: "demo-seed",
      createdAt: new Date().toISOString(),
    };
    this.labels.set(unclaimed.id, unclaimed);

    // Seed realistic multi-day usage telemetry for local /admin preview
    const seedDays: Array<{ daysAgo: number; component: UsageComponent; action: string; units: number; durationMs: number | null; status?: "ok" | "error" }> = [
      { daysAgo: 6, component: "labels_pdf", action: "create_batch", units: 10, durationMs: 410 },
      { daysAgo: 6, component: "inventory_api", action: "list_containers", units: 1, durationMs: 32 },
      { daysAgo: 5, component: "storage_photos", action: "upload_url", units: 1, durationMs: 45 },
      { daysAgo: 5, component: "bedrock_vision", action: "analyze_photo", units: 1, durationMs: 1840 },
      { daysAgo: 5, component: "bedrock_embed", action: "embed_items", units: 6, durationMs: 290 },
      { daysAgo: 4, component: "search", action: "hybrid_search", units: 1, durationMs: 68 },
      { daysAgo: 4, component: "bedrock_embed", action: "embed_query", units: 1, durationMs: 120 },
      { daysAgo: 3, component: "storage_photos", action: "upload_url", units: 1, durationMs: 41 },
      { daysAgo: 3, component: "bedrock_vision", action: "analyze_photo", units: 1, durationMs: 1690 },
      { daysAgo: 3, component: "bedrock_embed", action: "embed_items", units: 3, durationMs: 215 },
      { daysAgo: 2, component: "bedrock_ask", action: "ask_house", units: 1, durationMs: 1320 },
      { daysAgo: 2, component: "bedrock_embed", action: "embed_query", units: 1, durationMs: 112 },
      { daysAgo: 1, component: "exports", action: "pdf", units: 1, durationMs: 540 },
      { daysAgo: 1, component: "search", action: "hybrid_search", units: 1, durationMs: 54 },
      { daysAgo: 0, component: "bedrock_ask", action: "ask_house", units: 1, durationMs: 1190 },
      { daysAgo: 0, component: "bedrock_embed", action: "embed_query", units: 1, durationMs: 98 },
      { daysAgo: 0, component: "inventory_api", action: "list_containers", units: 1, durationMs: 24 },
      { daysAgo: 0, component: "bedrock_vision", action: "analyze_photo", units: 1, durationMs: 1450, status: "error" },
    ];
    for (const s of seedDays) {
      this.usageEvents.push({
        id: randomUUID(),
        userId,
        userEmail: `${userId}@local.dev`,
        workspaceId: ws.id,
        component: s.component,
        action: s.action,
        status: s.status ?? "ok",
        units: s.units,
        durationMs: s.durationMs,
        createdAt: new Date(Date.now() - s.daysAgo * 86_400_000).toISOString(),
      });
    }
  }
}

function buildDemoBinSvg(): Uint8Array {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">
  <rect width="1200" height="800" fill="#dcd6ca"/>
  <rect x="34" y="34" width="1132" height="732" rx="34" fill="#ece7dd" stroke="#b9b0a0" stroke-width="10"/>
  <rect x="64" y="64" width="1072" height="672" rx="22" fill="#e5dfd3" stroke="#cfc7b7" stroke-width="4"/>
  <line x1="470" y1="90" x2="470" y2="395" stroke="#d1c8b8" stroke-width="6" stroke-dasharray="12 10"/>
  <line x1="90" y1="388" x2="1110" y2="388" stroke="#d1c8b8" stroke-width="6" stroke-dasharray="12 10"/>
  <g>
    <ellipse cx="282" cy="228" rx="118" ry="68" fill="none" stroke="#2d3133" stroke-width="26"/>
    <ellipse cx="282" cy="228" rx="118" ry="68" fill="none" stroke="#c34f2b" stroke-width="8" stroke-dasharray="28 18"/>
    <rect x="198" y="192" width="110" height="72" rx="16" fill="#232629" stroke="#111" stroke-width="4"/>
    <circle cx="238" cy="228" r="21" fill="#fff8d6" stroke="#8a8f93" stroke-width="5"/>
    <circle cx="282" cy="228" r="10" fill="#f3d8a0"/>
    <text x="282" y="328" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="700" fill="#524d44">HEADLAMP</text>
  </g>
  <g>
    <rect x="530" y="135" width="310" height="175" rx="20" fill="#d9d1c2" opacity="0.7"/>
    <g transform="rotate(-14 685 220)">
      <rect x="545" y="180" width="280" height="16" rx="5" fill="#d4a017"/>
      <rect x="550" y="206" width="275" height="16" rx="5" fill="#b88912"/>
      <rect x="542" y="232" width="286" height="16" rx="5" fill="#e0b22c"/>
      <rect x="556" y="258" width="265" height="16" rx="5" fill="#c99616"/>
      <rect x="666" y="166" width="24" height="122" rx="6" fill="#c34f2b"/>
    </g>
    <text x="688" y="340" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="700" fill="#524d44">TENT STAKES</text>
  </g>
  <g>
    <rect x="938" y="160" width="148" height="178" rx="34" fill="#365c6b" stroke="#223a44" stroke-width="5"/>
    <rect x="938" y="218" width="148" height="58" fill="#e7e2d7"/>
    <ellipse cx="1012" cy="160" rx="64" ry="20" fill="#c7cfd4" stroke="#6d787d" stroke-width="4"/>
    <circle cx="1012" cy="158" r="16" fill="#899499"/>
    <text x="1012" y="254" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="700" fill="#223a44">FUEL</text>
  </g>
  <g>
    <circle cx="342" cy="532" r="102" fill="none" stroke="#252524" stroke-width="24"/>
    <circle cx="342" cy="532" r="82" fill="none" stroke="#454441" stroke-width="14"/>
    <rect x="315" y="420" width="54" height="30" rx="8" fill="#c34f2b"/>
    <rect x="424" y="512" width="46" height="22" rx="6" fill="#9ea3a6"/>
    <rect x="214" y="518" width="46" height="22" rx="6" fill="#9ea3a6"/>
    <text x="342" y="660" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="700" fill="#524d44">USB-C CABLES</text>
  </g>
  <g>
    <rect x="635" y="445" width="345" height="210" rx="28" fill="#b83b2e" stroke="#85261c" stroke-width="6"/>
    <rect x="670" y="476" width="275" height="148" rx="18" fill="#c84638"/>
    <rect x="790" y="502" width="36" height="96" rx="6" fill="#ffffff"/>
    <rect x="760" y="532" width="96" height="36" rx="6" fill="#ffffff"/>
    <text x="808" y="685" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="700" fill="#524d44">FIRST AID KIT</text>
  </g>
</svg>`;
  return new TextEncoder().encode(svg);
}

function buildDemoTechSvg(): Uint8Array {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">
  <rect width="1200" height="800" fill="#d5d8dc"/>
  <rect x="34" y="34" width="1132" height="732" rx="34" fill="#32373d" stroke="#22262b" stroke-width="10"/>
  <rect x="64" y="64" width="1072" height="672" rx="22" fill="#3b4148"/>
  <circle cx="342" cy="282" r="118" fill="none" stroke="#181b1e" stroke-width="28"/>
  <circle cx="342" cy="282" r="92" fill="none" stroke="#4f5761" stroke-width="10"/>
  <rect x="310" y="152" width="64" height="34" rx="6" fill="#c34f2b"/>
  <text x="342" y="438" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="700" fill="#e5e1d8">HDMI CABLE</text>
  <rect x="678" y="198" width="290" height="220" rx="26" fill="#f3f1ec" stroke="#c8c4bc" stroke-width="6"/>
  <rect x="742" y="294" width="44" height="16" rx="6" fill="#2b2e33"/>
  <rect x="812" y="294" width="44" height="16" rx="6" fill="#2b2e33"/>
  <text x="822" y="256" text-anchor="middle" font-family="sans-serif" font-size="28" font-weight="800" fill="#2b2e33">65W GaN</text>
  <rect x="425" y="510" width="350" height="135" rx="20" fill="#59626d" stroke="#22262b" stroke-width="5"/>
  <text x="600" y="588" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="700" fill="#f3f1ec">DP -> HDMI</text>
</svg>`;
  return new TextEncoder().encode(svg);
}
