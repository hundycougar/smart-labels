import {
  BedrockRuntimeClient,
  ConverseCommand,
  InvokeModelCommand,
  type ImageFormat,
  type Tool,
} from "@aws-sdk/client-bedrock-runtime";
import { z } from "zod";
import {
  BBoxNormSchema,
  type BBoxNorm,
  type DraftItem,
  type QuantityUpdate,
} from "@smartlabels/shared";

export interface ExistingItemSummary {
  id: string;
  name: string;
  quantity: number;
}

export interface AnalyzePhotoInput {
  imageBytes: Uint8Array;
  mimeType: string;
  existingItems: ExistingItemSummary[];
}

export interface AnalyzePhotoResult {
  modelId: string;
  suggestedContainerName: string | null;
  newItems: DraftItem[];
  quantityUpdates: QuantityUpdate[];
  rawPayload: unknown;
}

export interface AskHouseContextItem {
  itemId: string;
  itemName: string;
  quantity: number;
  category: string | null;
  tags: string[];
  containerId: string;
  containerName: string;
  labelCode: string | null;
  locationPath: string | null;
  checkedOutTo: string | null;
  score: number;
}

export interface AskHouseAiInput {
  question: string;
  contextItems: AskHouseContextItem[];
}

export interface AskHouseAiResult {
  answer: string;
  citedItemIds: string[];
  modelId: string;
}

export interface AiProvider {
  analyzeContainerPhoto(input: AnalyzePhotoInput): Promise<AnalyzePhotoResult>;
  embedText(text: string): Promise<number[]>;
  answerHouseQuestion(input: AskHouseAiInput): Promise<AskHouseAiResult>;
}

const RawToolItemSchema = z.object({
  name: z.string().min(1),
  quantity: z.number().optional(),
  category: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  notes: z.string().nullable().optional(),
  bbox: z
    .object({
      x1: z.number(),
      y1: z.number(),
      x2: z.number(),
      y2: z.number(),
    })
    .nullable()
    .optional(),
});

const RawToolUpdateSchema = z.object({
  existingItemId: z.string().min(1),
  suggestedQuantity: z.number(),
  reason: z.string().optional(),
});

const RawToolOutputSchema = z.object({
  suggestedContainerName: z.string().nullable().optional(),
  newItems: z.array(RawToolItemSchema).default([]),
  quantityUpdates: z.array(RawToolUpdateSchema).default([]),
});

function clampCoord(val: number): number {
  return Math.max(0, Math.min(1000, Math.round(val)));
}

/**
 * Sanitizes model-generated bounding boxes on a 0..1000 grid.
 * Returns null if degenerate or malformed so the rest of the scan stays usable.
 */
export function sanitizeBBox(raw: unknown): BBoxNorm | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const x1 = Number(obj.x1);
  const y1 = Number(obj.y1);
  const x2 = Number(obj.x2);
  const y2 = Number(obj.y2);
  if (![x1, y1, x2, y2].every((n) => Number.isFinite(n))) return null;

  const clamped = {
    x1: clampCoord(Math.min(x1, x2)),
    y1: clampCoord(Math.min(y1, y2)),
    x2: clampCoord(Math.max(x1, x2)),
    y2: clampCoord(Math.max(y1, y2)),
  };
  const parsed = BBoxNormSchema.safeParse(clamped);
  return parsed.success ? parsed.data : null;
}

export function parseBedrockToolOutput(
  rawInput: unknown,
  existingItems: ExistingItemSummary[],
): Omit<AnalyzePhotoResult, "modelId" | "rawPayload"> {
  const parsed = RawToolOutputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      suggestedContainerName: null,
      newItems: [],
      quantityUpdates: [],
    };
  }

  const existingById = new Map(existingItems.map((item) => [item.id, item]));

  const newItems: DraftItem[] = parsed.data.newItems.map((item, idx) => ({
    tempId: `draft-${idx + 1}-${Math.random().toString(36).slice(2, 7)}`,
    name: item.name.trim().slice(0, 200),
    quantity: Math.max(1, Math.min(9999, Math.round(item.quantity ?? 1))),
    category: item.category ? item.category.trim().slice(0, 80) : null,
    tags: (item.tags ?? [])
      .map((t) => t.trim().toLowerCase().slice(0, 40))
      .filter(Boolean)
      .slice(0, 8),
    notes: item.notes ? item.notes.trim().slice(0, 1000) : null,
    bbox: sanitizeBBox(item.bbox),
    source: "ai",
  }));

  const quantityUpdates: QuantityUpdate[] = [];
  for (const upd of parsed.data.quantityUpdates) {
    const existing = existingById.get(upd.existingItemId);
    if (!existing) continue;
    const suggestedQuantity = Math.max(1, Math.min(9999, Math.round(upd.suggestedQuantity)));
    if (suggestedQuantity === existing.quantity) continue;
    quantityUpdates.push({
      existingItemId: existing.id,
      name: existing.name,
      previousQuantity: existing.quantity,
      suggestedQuantity,
      reason: upd.reason?.trim().slice(0, 300),
    });
  }

  return {
    suggestedContainerName: parsed.data.suggestedContainerName
      ? parsed.data.suggestedContainerName.trim().slice(0, 160)
      : null,
    newItems,
    quantityUpdates,
  };
}

function mimeToImageFormat(mimeType: string): ImageFormat {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  return "jpeg";
}

const EXTRACT_TOOL: Tool = {
  toolSpec: {
    name: "extract_container_items",
    description:
      "Return structured household storage container items visible in the photo with normalized 0..1000 bounding boxes.",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          suggestedContainerName: {
            type: "string",
            description: "Concise label for this container, e.g. Camping Gear or Holiday Lights",
          },
          newItems: {
            type: "array",
            description: "Distinct items visible in this photo that are NOT already in existingItems.",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                quantity: { type: "integer", minimum: 1 },
                category: { type: "string" },
                tags: { type: "array", items: { type: "string" } },
                notes: { type: "string" },
                bbox: {
                  type: "object",
                  description: "Normalized bounding box coordinates in 0..1000 relative to image width/height.",
                  properties: {
                    x1: { type: "number" },
                    y1: { type: "number" },
                    x2: { type: "number" },
                    y2: { type: "number" },
                  },
                  required: ["x1", "y1", "x2", "y2"],
                },
              },
              required: ["name", "quantity"],
            },
          },
          quantityUpdates: {
            type: "array",
            description:
              "Updates when this photo clearly shows additional copies of an item already listed in existingItems.",
            items: {
              type: "object",
              properties: {
                existingItemId: { type: "string" },
                suggestedQuantity: { type: "integer", minimum: 1 },
                reason: { type: "string" },
              },
              required: ["existingItemId", "suggestedQuantity"],
            },
          },
        },
        required: ["newItems", "quantityUpdates"],
      },
    },
  },
};

const ASK_HOUSE_TOOL: Tool = {
  toolSpec: {
    name: "answer_house_question",
    description:
      "Answer the user's question about their home inventory strictly using the provided matching items, citing exact itemIds.",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          answer: {
            type: "string",
            description:
              "Concise, helpful answer mentioning container names, locations, label codes, quantities, and checkout status.",
          },
          citedItemIds: {
            type: "array",
            description: "Exact itemId values from the provided context that support the answer.",
            items: { type: "string" },
          },
        },
        required: ["answer", "citedItemIds"],
      },
    },
  },
};

const RawAskOutputSchema = z.object({
  answer: z.string().min(1),
  citedItemIds: z.array(z.string()).default([]),
});

// Client initialized outside Lambda handler for container reuse
const bedrockClient = new BedrockRuntimeClient({
  region: process.env.AWS_REGION ?? "us-east-1",
  maxAttempts: 5,
  retryMode: "adaptive",
});

export class BedrockAiProvider implements AiProvider {
  private readonly visionModelId: string;
  private readonly embedModelId: string;

  constructor(options?: { visionModelId?: string; embedModelId?: string }) {
    this.visionModelId =
      options?.visionModelId ?? process.env.BEDROCK_VISION_MODEL_ID ?? "us.amazon.nova-pro-v1:0";
    this.embedModelId =
      options?.embedModelId ?? process.env.BEDROCK_EMBED_MODEL_ID ?? "amazon.titan-embed-text-v2:0";
  }

  async analyzeContainerPhoto(input: AnalyzePhotoInput): Promise<AnalyzePhotoResult> {
    const existingListText =
      input.existingItems.length > 0
        ? `Already cataloged items in this container (do NOT duplicate these in newItems; only return quantityUpdates if clearly more copies are visible):\n${JSON.stringify(input.existingItems)}`
        : "This is the first photo of the container. Catalog every distinct item visible.";

    const prompt = [
      "You are an expert home organization inventory assistant.",
      "Inspect the storage container photo and call the extract_container_items tool.",
      "For each item, provide a concise human-friendly name, estimated quantity, category, helpful search tags, and a normalized bounding box (x1, y1, x2, y2 on a 0..1000 scale).",
      existingListText,
    ].join("\n\n");

    const response = await bedrockClient.send(
      new ConverseCommand({
        modelId: this.visionModelId,
        messages: [
          {
            role: "user",
            content: [
              {
                image: {
                  format: mimeToImageFormat(input.mimeType),
                  source: { bytes: input.imageBytes },
                },
              },
              { text: prompt },
            ],
          },
        ],
        inferenceConfig: {
          maxTokens: 2048,
          temperature: 0.1,
        },
        toolConfig: {
          tools: [EXTRACT_TOOL],
          toolChoice: {
            tool: { name: "extract_container_items" },
          },
        },
      }),
    );

    const contentBlocks = response.output?.message?.content ?? [];
    const toolUseBlock = contentBlocks.find((block) => block.toolUse)?.toolUse;
    const rawPayload = toolUseBlock?.input ?? {};
    const parsed = parseBedrockToolOutput(rawPayload, input.existingItems);

    return {
      modelId: this.visionModelId,
      rawPayload,
      ...parsed,
    };
  }

  async embedText(text: string): Promise<number[]> {
    const body = JSON.stringify({
      inputText: text.slice(0, 8000),
      dimensions: 512,
      normalize: true,
    });

    const response = await bedrockClient.send(
      new InvokeModelCommand({
        modelId: this.embedModelId,
        contentType: "application/json",
        accept: "application/json",
        body,
      }),
    );

    const jsonText = new TextDecoder().decode(response.body);
    const parsed = JSON.parse(jsonText) as { embedding?: unknown };
    if (!Array.isArray(parsed.embedding) || parsed.embedding.length !== 512) {
      throw new Error("Unexpected embedding response shape from Titan Embeddings V2.");
    }
    return parsed.embedding.map((n) => Number(n));
  }

  async answerHouseQuestion(input: AskHouseAiInput): Promise<AskHouseAiResult> {
    if (input.contextItems.length === 0) {
      return {
        answer:
          "I did not find any matching items in your inventory for that question. Try adding more containers or searching with a broader term.",
        citedItemIds: [],
        modelId: this.visionModelId,
      };
    }

    const compactContext = input.contextItems.map((it) => ({
      itemId: it.itemId,
      name: it.itemName,
      quantity: it.quantity,
      category: it.category,
      tags: it.tags,
      containerName: it.containerName,
      labelCode: it.labelCode,
      locationPath: it.locationPath,
      checkedOutTo: it.checkedOutTo,
    }));

    const prompt = [
      "You are Smart Labels, a concise home inventory assistant.",
      "Answer the user's question strictly using ONLY the matching inventory items below.",
      "Always mention the exact container name, label code (if present), location path (if present), and quantity for relevant items.",
      "If a relevant item has checkedOutTo set, explicitly mention who currently has it.",
      "If none of the provided items answer the question, say clearly that you did not find it in the catalog.",
      "Call the answer_house_question tool with your answer and citedItemIds.",
      `Question: ${input.question}`,
      `Matching inventory items:\n${JSON.stringify(compactContext)}`,
    ].join("\n\n");

    const response = await bedrockClient.send(
      new ConverseCommand({
        modelId: this.visionModelId,
        messages: [
          {
            role: "user",
            content: [{ text: prompt }],
          },
        ],
        inferenceConfig: {
          maxTokens: 1024,
          temperature: 0.2,
        },
        toolConfig: {
          tools: [ASK_HOUSE_TOOL],
          toolChoice: {
            tool: { name: "answer_house_question" },
          },
        },
      }),
    );

    const contentBlocks = response.output?.message?.content ?? [];
    const toolUseBlock = contentBlocks.find((block) => block.toolUse)?.toolUse;
    const parsed = RawAskOutputSchema.safeParse(toolUseBlock?.input ?? {});
    const validIds = new Set(input.contextItems.map((it) => it.itemId));

    if (!parsed.success) {
      const top = input.contextItems[0]!;
      return {
        answer: `Found ${top.itemName} (x${top.quantity}) in ${top.containerName}${top.labelCode ? ` [${top.labelCode}]` : ""}.`,
        citedItemIds: [top.itemId],
        modelId: this.visionModelId,
      };
    }

    return {
      answer: parsed.data.answer.trim(),
      citedItemIds: parsed.data.citedItemIds.filter((id) => validIds.has(id)),
      modelId: this.visionModelId,
    };
  }
}

/**
 * Deterministic bag-of-trigrams normalized 512-dim embedding for offline dev and tests.
 */
export function computeLocalEmbedding(text: string): number[] {
  const vec = new Float64Array(512);
  const normalized = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!normalized) return Array.from(vec);

  const tokens = normalized.split(/\s+/).filter(Boolean);
  const features: string[] = [...tokens];
  for (const token of tokens) {
    const padded = `^${token}$`;
    for (let i = 0; i <= padded.length - 3; i += 1) {
      features.push(padded.slice(i, i + 3));
    }
  }

  for (const feat of features) {
    let hash = 2166136261;
    for (let i = 0; i < feat.length; i += 1) {
      hash ^= feat.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % 512;
    vec[idx] = (vec[idx] ?? 0) + 1;
  }

  let normSq = 0;
  for (let i = 0; i < 512; i += 1) {
    const v = vec[i] ?? 0;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < 512; i += 1) {
      vec[i] = (vec[i] ?? 0) / norm;
    }
  }
  return Array.from(vec);
}

/**
 * Deterministic mock AI provider used only when LOCAL_MOCK_AI=true in local dev/tests.
 */
export class MockAiProvider implements AiProvider {
  async analyzeContainerPhoto(input: AnalyzePhotoInput): Promise<AnalyzePhotoResult> {
    if (input.existingItems.length === 0) {
      const items: DraftItem[] = [
        {
          tempId: "mock-1",
          name: "LED Headlamp",
          quantity: 1,
          category: "Lighting",
          tags: ["camping", "hiking", "battery", "light"],
          notes: "Black strap, front-left corner",
          bbox: { x1: 110, y1: 190, x2: 370, y2: 430 },
          source: "ai",
        },
        {
          tempId: "mock-2",
          name: "Aluminum Tent Stakes",
          quantity: 8,
          category: "Camping",
          tags: ["tent", "outdoor", "shelter", "stakes"],
          notes: "Bundled with orange cord",
          bbox: { x1: 420, y1: 170, x2: 730, y2: 460 },
          source: "ai",
        },
        {
          tempId: "mock-3",
          name: "USB-C Charging Cable",
          quantity: 2,
          category: "Electronics",
          tags: ["cable", "charger", "power", "tech"],
          notes: "Coiled braided cable",
          bbox: { x1: 160, y1: 520, x2: 490, y2: 810 },
          source: "ai",
        },
        {
          tempId: "mock-4",
          name: "Camp Stove Fuel Canister",
          quantity: 1,
          category: "Cooking",
          tags: ["camping", "stove", "fuel", "kitchen"],
          notes: "Isobutane canister",
          bbox: { x1: 580, y1: 500, x2: 880, y2: 820 },
          source: "ai",
        },
      ];
      return {
        modelId: "local-mock-nova-pro",
        suggestedContainerName: "Camping & Outdoor Gear",
        newItems: items,
        quantityUpdates: [],
        rawPayload: { mock: true, photoPass: 1 },
      };
    }

    // Subsequent photo pass: propose only new items + optional quantity update without duplicating
    const firstExisting = input.existingItems[0];
    const quantityUpdates: QuantityUpdate[] = firstExisting
      ? [
          {
            existingItemId: firstExisting.id,
            name: firstExisting.name,
            previousQuantity: firstExisting.quantity,
            suggestedQuantity: firstExisting.quantity + 1,
            reason: "Second matching item visible in follow-up photo",
          },
        ]
      : [];

    return {
      modelId: "local-mock-nova-pro",
      suggestedContainerName: null,
      newItems: [
        {
          tempId: "mock-extra-1",
          name: "Compact First Aid Kit",
          quantity: 1,
          category: "Safety",
          tags: ["medical", "bandages", "camping", "emergency"],
          notes: "Red zip pouch underneath top layer",
          bbox: { x1: 240, y1: 250, x2: 680, y2: 720 },
          source: "ai",
        },
      ],
      quantityUpdates,
      rawPayload: { mock: true, photoPass: 2 },
    };
  }

  async embedText(text: string): Promise<number[]> {
    return computeLocalEmbedding(text);
  }

  async answerHouseQuestion(input: AskHouseAiInput): Promise<AskHouseAiResult> {
    if (input.contextItems.length === 0) {
      return {
        answer: "I did not find any matching items in your inventory for that question.",
        citedItemIds: [],
        modelId: "local-mock-nova-pro",
      };
    }
    const top = input.contextItems.slice(0, 3);
    const lines = top.map((it) => {
      const loc = it.locationPath ? ` (${it.locationPath})` : "";
      const code = it.labelCode ? ` [${it.labelCode}]` : "";
      const out = it.checkedOutTo ? ` - currently checked out to ${it.checkedOutTo}` : "";
      return `${it.itemName} (x${it.quantity}) in "${it.containerName}"${code}${loc}${out}`;
    });
    return {
      answer: `Based on your catalog, I found: ${lines.join("; ")}.`,
      citedItemIds: top.map((it) => it.itemId),
      modelId: "local-mock-nova-pro",
    };
  }
}
