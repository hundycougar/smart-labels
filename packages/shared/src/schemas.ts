import { z } from "zod";
import type { LabelTemplateId } from "./templates.js";

export const LABEL_TEMPLATE_IDS = [
  "avery_5163",
  "avery_5160",
  "avery_22806",
  "letter_grid_12",
  "thermal_4x6",
  "thermal_3x2",
  "thermal_2_25x1_25",
  "thermal_2x1",
] as const satisfies readonly LabelTemplateId[];

export const LabelTemplateIdSchema = z.enum(LABEL_TEMPLATE_IDS);

export const BBoxNormSchema = z
  .object({
    x1: z.number().min(0).max(1000),
    y1: z.number().min(0).max(1000),
    x2: z.number().min(0).max(1000),
    y2: z.number().min(0).max(1000),
  })
  .refine((b) => b.x1 < b.x2 && b.y1 < b.y2, {
    message: "Bounding box requires x1 < x2 and y1 < y2",
  });

export type BBoxNorm = z.infer<typeof BBoxNormSchema>;

export function getBBoxCenter(bbox: BBoxNorm): { cx: number; cy: number } {
  return {
    cx: (bbox.x1 + bbox.x2) / 2,
    cy: (bbox.y1 + bbox.y2) / 2,
  };
}

export const LabelStatusSchema = z.enum(["unclaimed", "claimed", "retired"]);
export type LabelStatus = z.infer<typeof LabelStatusSchema>;

export const LabelSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  shortCode: z.string(),
  status: LabelStatusSchema,
  batchId: z.string().nullable(),
  qrUrl: z.string().url(),
  createdAt: z.string(),
});
export type Label = z.infer<typeof LabelSchema>;

export const CreateLabelBatchRequestSchema = z.object({
  templateId: LabelTemplateIdSchema,
  count: z.number().int().min(1).max(60),
  prefix: z.string().trim().max(24).optional(),
});
export type CreateLabelBatchRequest = z.infer<typeof CreateLabelBatchRequestSchema>;

export const CreateLabelBatchResponseSchema = z.object({
  batchId: z.string(),
  templateId: LabelTemplateIdSchema,
  labels: z.array(LabelSchema),
  pdfUrl: z.string(),
});
export type CreateLabelBatchResponse = z.infer<typeof CreateLabelBatchResponseSchema>;

export const LocationSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  parentId: z.string().nullable(),
  name: z.string().min(1).max(120),
  createdAt: z.string(),
});
export type Location = z.infer<typeof LocationSchema>;

export const CreateLocationRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  parentId: z.string().nullable().optional(),
});
export type CreateLocationRequest = z.infer<typeof CreateLocationRequestSchema>;

export const AiStatusSchema = z.enum(["pending", "completed", "failed"]);
export type AiStatus = z.infer<typeof AiStatusSchema>;

export const PhotoSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  containerId: z.string(),
  s3Key: z.string(),
  thumbS3Key: z.string(),
  url: z.string(),
  thumbUrl: z.string(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  aiStatus: AiStatusSchema,
  aiModel: z.string().nullable(),
  createdAt: z.string(),
});
export type Photo = z.infer<typeof PhotoSchema>;

export const UploadPhotoUrlRequestSchema = z.object({
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]).default("image/jpeg"),
  width: z.number().int().positive().max(12000).optional(),
  height: z.number().int().positive().max(12000).optional(),
});
export type UploadPhotoUrlRequest = z.infer<typeof UploadPhotoUrlRequestSchema>;

export const UploadPhotoUrlResponseSchema = z.object({
  photoId: z.string(),
  fullUploadUrl: z.string(),
  thumbUploadUrl: z.string(),
  fullUrl: z.string(),
  thumbUrl: z.string(),
});
export type UploadPhotoUrlResponse = z.infer<typeof UploadPhotoUrlResponseSchema>;

export const ItemSourceSchema = z.enum(["ai", "manual"]);
export type ItemSource = z.infer<typeof ItemSourceSchema>;

export const ItemSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  containerId: z.string(),
  sourcePhotoId: z.string().nullable(),
  name: z.string().min(1).max(200),
  quantity: z.number().int().min(1).max(9999),
  category: z.string().max(80).nullable(),
  tags: z.array(z.string().max(40)),
  notes: z.string().max(1000).nullable(),
  source: ItemSourceSchema,
  bbox: BBoxNormSchema.nullable(),
  estimatedValueCents: z.number().int().min(0).nullable(),
  purchaseDate: z.string().nullable(),
  serialNumber: z.string().max(120).nullable(),
  checkedOutTo: z.string().max(120).nullable(),
  checkedOutAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Item = z.infer<typeof ItemSchema>;

export const DraftItemSchema = z.object({
  tempId: z.string(),
  name: z.string().min(1).max(200),
  quantity: z.number().int().min(1).max(9999).default(1),
  category: z.string().max(80).nullable().default(null),
  tags: z.array(z.string().max(40)).default([]),
  notes: z.string().max(1000).nullable().default(null),
  bbox: BBoxNormSchema.nullable().default(null),
  source: ItemSourceSchema.default("ai"),
});
export type DraftItem = z.infer<typeof DraftItemSchema>;

export const QuantityUpdateSchema = z.object({
  existingItemId: z.string(),
  name: z.string(),
  previousQuantity: z.number().int().min(1),
  suggestedQuantity: z.number().int().min(1).max(9999),
  reason: z.string().max(300).optional(),
});
export type QuantityUpdate = z.infer<typeof QuantityUpdateSchema>;

export const AnalyzePhotoResponseSchema = z.object({
  photoId: z.string(),
  modelId: z.string(),
  suggestedContainerName: z.string().nullable(),
  newItems: z.array(DraftItemSchema),
  quantityUpdates: z.array(QuantityUpdateSchema),
});
export type AnalyzePhotoResponse = z.infer<typeof AnalyzePhotoResponseSchema>;

export const SaveItemInputSchema = z.object({
  id: z.string().optional(),
  sourcePhotoId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1).max(9999).default(1),
  category: z.string().trim().max(80).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).default([]),
  notes: z.string().trim().max(1000).nullable().optional(),
  source: ItemSourceSchema.default("manual"),
  bbox: BBoxNormSchema.nullable().optional(),
  estimatedValueCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  purchaseDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
    .nullable()
    .optional(),
  serialNumber: z.string().trim().max(120).nullable().optional(),
  checkedOutTo: z.string().trim().max(120).nullable().optional(),
  checkedOutAt: z.string().nullable().optional(),
});
export type SaveItemInput = z.infer<typeof SaveItemInputSchema>;

export const BatchSaveItemsRequestSchema = z.object({
  mode: z.enum(["replace", "upsert"]).default("replace"),
  items: z.array(SaveItemInputSchema).max(100),
});
export type BatchSaveItemsRequest = z.infer<typeof BatchSaveItemsRequestSchema>;

export const ContainerSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  labelId: z.string().nullable(),
  labelCode: z.string().nullable(),
  locationId: z.string().nullable(),
  locationPath: z.string().nullable(),
  name: z.string().min(1).max(160),
  notes: z.string().max(1000).nullable(),
  coverPhotoId: z.string().nullable(),
  coverThumbUrl: z.string().nullable(),
  itemCount: z.number().int().min(0),
  photoCount: z.number().int().min(0),
  totalValueCents: z.number().int().min(0).default(0),
  checkedOutCount: z.number().int().min(0).default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Container = z.infer<typeof ContainerSchema>;

export const CreateContainerRequestSchema = z.object({
  name: z.string().trim().min(1).max(160),
  labelCode: z.string().trim().optional(),
  locationId: z.string().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export type CreateContainerRequest = z.infer<typeof CreateContainerRequestSchema>;

export const UpdateContainerRequestSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  locationId: z.string().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  coverPhotoId: z.string().nullable().optional(),
});
export type UpdateContainerRequest = z.infer<typeof UpdateContainerRequestSchema>;

export const ContainerDetailSchema = ContainerSchema.extend({
  photos: z.array(PhotoSchema),
  items: z.array(ItemSchema),
});
export type ContainerDetail = z.infer<typeof ContainerDetailSchema>;

export const LabelLookupResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("unclaimed"),
    label: LabelSchema,
  }),
  z.object({
    status: z.literal("claimed"),
    label: LabelSchema,
    container: ContainerDetailSchema,
  }),
  z.object({
    status: z.literal("retired"),
    label: LabelSchema,
  }),
]);
export type LabelLookupResponse = z.infer<typeof LabelLookupResponseSchema>;

export const SearchHitSchema = z.object({
  itemId: z.string(),
  itemName: z.string(),
  quantity: z.number().int().min(1),
  category: z.string().nullable(),
  tags: z.array(z.string()),
  containerId: z.string(),
  containerName: z.string(),
  labelCode: z.string().nullable(),
  locationPath: z.string().nullable(),
  sourcePhotoId: z.string().nullable(),
  coverThumbUrl: z.string().nullable(),
  checkedOutTo: z.string().nullable().optional(),
  score: z.number(),
  matchReason: z.enum(["semantic", "fuzzy", "exact", "hybrid"]),
});
export type SearchHit = z.infer<typeof SearchHitSchema>;

export const SearchResponseSchema = z.object({
  query: z.string(),
  hits: z.array(SearchHitSchema),
});
export type SearchResponse = z.infer<typeof SearchResponseSchema>;

export const WorkspaceRoleSchema = z.enum(["owner", "editor", "viewer"]);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const WorkspaceSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(120),
  ownerUserId: z.string(),
  role: WorkspaceRoleSchema,
  memberCount: z.number().int().min(1),
  createdAt: z.string(),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const CreateWorkspaceRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
});
export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceRequestSchema>;

export const WorkspaceMemberSchema = z.object({
  workspaceId: z.string(),
  userId: z.string(),
  email: z.string().nullable(),
  role: WorkspaceRoleSchema,
  joinedAt: z.string(),
});
export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

export const WorkspaceInviteSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  inviteCode: z.string(),
  role: z.enum(["editor", "viewer"]),
  expiresAt: z.string(),
  maxUses: z.number().int().min(1),
  usesCount: z.number().int().min(0),
  createdAt: z.string(),
});
export type WorkspaceInvite = z.infer<typeof WorkspaceInviteSchema>;

export const CreateInviteRequestSchema = z.object({
  role: z.enum(["editor", "viewer"]).default("editor"),
  maxUses: z.number().int().min(1).max(25).default(5),
});
export type CreateInviteRequest = z.infer<typeof CreateInviteRequestSchema>;

export const JoinWorkspaceRequestSchema = z.object({
  inviteCode: z.string().trim().min(4).max(32),
});
export type JoinWorkspaceRequest = z.infer<typeof JoinWorkspaceRequestSchema>;

export const CheckOutItemRequestSchema = z.object({
  checkedOutTo: z.string().trim().max(120).nullable(),
});
export type CheckOutItemRequest = z.infer<typeof CheckOutItemRequestSchema>;

export const CheckedOutItemSchema = z.object({
  itemId: z.string(),
  itemName: z.string(),
  quantity: z.number().int().min(1),
  category: z.string().nullable(),
  containerId: z.string(),
  containerName: z.string(),
  labelCode: z.string().nullable(),
  locationPath: z.string().nullable(),
  checkedOutTo: z.string(),
  checkedOutAt: z.string().nullable(),
  estimatedValueCents: z.number().int().min(0).nullable(),
});
export type CheckedOutItem = z.infer<typeof CheckedOutItemSchema>;

export const AskHouseRequestSchema = z.object({
  question: z.string().trim().min(2).max(500),
});
export type AskHouseRequest = z.infer<typeof AskHouseRequestSchema>;

export const AskHouseCitationSchema = z.object({
  itemId: z.string(),
  itemName: z.string(),
  quantity: z.number().int().min(1),
  containerId: z.string(),
  containerName: z.string(),
  labelCode: z.string().nullable(),
  locationPath: z.string().nullable(),
  checkedOutTo: z.string().nullable(),
});
export type AskHouseCitation = z.infer<typeof AskHouseCitationSchema>;

export const AskHouseResponseSchema = z.object({
  question: z.string(),
  answer: z.string(),
  citations: z.array(AskHouseCitationSchema),
  modelId: z.string(),
});
export type AskHouseResponse = z.infer<typeof AskHouseResponseSchema>;

export const ExportInventoryRequestSchema = z.object({
  format: z.enum(["pdf", "csv"]),
});
export type ExportInventoryRequest = z.infer<typeof ExportInventoryRequestSchema>;

export const ExportInventoryResponseSchema = z.object({
  url: z.string(),
  format: z.enum(["pdf", "csv"]),
  filename: z.string(),
  containerCount: z.number().int().min(0),
  itemCount: z.number().int().min(0),
  totalValueCents: z.number().int().min(0),
});
export type ExportInventoryResponse = z.infer<typeof ExportInventoryResponseSchema>;

export const UsageComponentSchema = z.enum([
  "bedrock_vision",
  "bedrock_ask",
  "bedrock_embed",
  "search",
  "labels_pdf",
  "exports",
  "storage_photos",
  "inventory_api",
]);
export type UsageComponent = z.infer<typeof UsageComponentSchema>;

export const ComponentUsageSummarySchema = z.object({
  component: UsageComponentSchema,
  label: z.string(),
  events: z.number().int().min(0),
  units: z.number().int().min(0),
  errors: z.number().int().min(0),
  uniqueUsers: z.number().int().min(0),
  avgDurationMs: z.number().nullable(),
  lastUsedAt: z.string().nullable(),
});
export type ComponentUsageSummary = z.infer<typeof ComponentUsageSummarySchema>;

export const DailyActivityPointSchema = z.object({
  date: z.string(),
  activeUsers: z.number().int().min(0),
  totalEvents: z.number().int().min(0),
  aiEvents: z.number().int().min(0),
});
export type DailyActivityPoint = z.infer<typeof DailyActivityPointSchema>;

export const AdminUserRowSchema = z.object({
  userId: z.string(),
  email: z.string().nullable(),
  status: z.string(),
  createdAt: z.string().nullable(),
  lastActiveAt: z.string().nullable(),
  workspaceCount: z.number().int().min(0),
  containerCount: z.number().int().min(0),
  itemCount: z.number().int().min(0),
  aiScans: z.number().int().min(0),
  eventsInWindow: z.number().int().min(0),
});
export type AdminUserRow = z.infer<typeof AdminUserRowSchema>;

export const AdminStorageMetricsSchema = z.object({
  totalObjects: z.number().int().min(0),
  totalBytes: z.number().int().min(0),
  photoFullBytes: z.number().int().min(0),
  photoThumbBytes: z.number().int().min(0),
  tempExportBytes: z.number().int().min(0),
});
export type AdminStorageMetrics = z.infer<typeof AdminStorageMetricsSchema>;

export const AdminDatabaseFootprintSchema = z.object({
  workspaces: z.number().int().min(0),
  containers: z.number().int().min(0),
  items: z.number().int().min(0),
  checkedOutItems: z.number().int().min(0),
  photosTotal: z.number().int().min(0),
  photosCompleted: z.number().int().min(0),
  photosFailed: z.number().int().min(0),
  labelsTotal: z.number().int().min(0),
  labelsClaimed: z.number().int().min(0),
  totalInsuredValueCents: z.number().int().min(0),
});
export type AdminDatabaseFootprint = z.infer<typeof AdminDatabaseFootprintSchema>;

export const AdminReportResponseSchema = z.object({
  generatedAt: z.string(),
  windowDays: z.number().int().min(1),
  summary: z.object({
    totalUsers: z.number().int().min(0),
    dau: z.number().int().min(0),
    wau: z.number().int().min(0),
    mau: z.number().int().min(0),
    totalEventsInWindow: z.number().int().min(0),
    aiEventsInWindow: z.number().int().min(0),
    errorEventsInWindow: z.number().int().min(0),
  }),
  dailyActivity: z.array(DailyActivityPointSchema),
  components: z.array(ComponentUsageSummarySchema),
  footprint: AdminDatabaseFootprintSchema,
  storage: AdminStorageMetricsSchema,
  users: z.array(AdminUserRowSchema),
});
export type AdminReportResponse = z.infer<typeof AdminReportResponseSchema>;

export const UsageQuotaResponseSchema = z.object({
  plan: z.enum(["free", "admin"]),
  periodStart: z.string(),
  periodEnd: z.string(),
  visionScansUsed: z.number().int().min(0),
  visionScansLimit: z.number().int().min(0).nullable(),
  askQueriesUsed: z.number().int().min(0),
  askQueriesLimit: z.number().int().min(0).nullable(),
});
export type UsageQuotaResponse = z.infer<typeof UsageQuotaResponseSchema>;
