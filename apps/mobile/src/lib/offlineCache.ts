import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system";
import type {
  Container,
  ContainerDetail,
  Location,
  SaveItemInput,
  SearchHit,
} from "@smartlabels/shared";

interface WorkspaceCacheSnapshot {
  updatedAt: string;
  containers: Container[];
  locations: Location[];
  labelIndex: Record<string, string>;
  details: Record<string, ContainerDetail>;
}

export type PendingSyncAction =
  | {
      id: string;
      type: "add_manual_item";
      workspaceId: string;
      containerId: string;
      item: SaveItemInput;
      createdAt: string;
    }
  | {
      id: string;
      type: "upload_analyze_photo";
      workspaceId: string;
      containerId: string;
      fullUri: string;
      thumbUri: string;
      width: number;
      height: number;
      createdAt: string;
    };

const cacheKey = (wsId: string) => `sl_cache_v1_${wsId}`;
const queueKey = (wsId: string) => `sl_queue_v1_${wsId}`;
const THUMB_DIR = `${FileSystem.cacheDirectory ?? ""}sl_thumbs/`;
const QUEUE_DIR = `${FileSystem.documentDirectory ?? ""}sl_offline_queue/`;

export function isLikelyNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("network request failed") ||
    msg.includes("failed to fetch") ||
    msg.includes("timeout") ||
    msg.includes("offline") ||
    msg.includes("unable to resolve host") ||
    msg.includes("connection")
  );
}

async function readSnapshot(wsId: string): Promise<WorkspaceCacheSnapshot> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey(wsId));
    if (!raw) {
      return { updatedAt: "", containers: [], locations: [], labelIndex: {}, details: {} };
    }
    return JSON.parse(raw) as WorkspaceCacheSnapshot;
  } catch {
    return { updatedAt: "", containers: [], locations: [], labelIndex: {}, details: {} };
  }
}

async function writeSnapshot(wsId: string, snap: WorkspaceCacheSnapshot): Promise<void> {
  snap.updatedAt = new Date().toISOString();
  await AsyncStorage.setItem(cacheKey(wsId), JSON.stringify(snap)).catch(() => undefined);
}

async function cacheRemoteImage(url: string, key: string): Promise<string | null> {
  if (!FileSystem.cacheDirectory) return null;
  try {
    await FileSystem.makeDirectoryAsync(THUMB_DIR, { intermediates: true });
    const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, "_");
    const target = `${THUMB_DIR}${safeKey}.jpg`;
    const info = await FileSystem.getInfoAsync(target);
    if (info.exists) return target;
    const downloaded = await FileSystem.downloadAsync(url, target);
    return downloaded.uri;
  } catch {
    return null;
  }
}

export async function saveWorkspaceListCache(
  wsId: string,
  containers: Container[],
  locations: Location[],
): Promise<void> {
  const snap = await readSnapshot(wsId);
  const labelIndex: Record<string, string> = { ...snap.labelIndex };

  const cachedContainers = await Promise.all(
    containers.map(async (c) => {
      if (c.labelCode) {
        labelIndex[c.labelCode.toUpperCase()] = c.id;
      }
      if (c.coverThumbUrl && c.coverPhotoId && c.coverThumbUrl.startsWith("http")) {
        const local = await cacheRemoteImage(c.coverThumbUrl, `thumb_${c.coverPhotoId}`);
        if (local) return { ...c, coverThumbUrl: local };
      }
      return c;
    }),
  );

  snap.containers = cachedContainers;
  snap.locations = locations;
  snap.labelIndex = labelIndex;
  await writeSnapshot(wsId, snap);
}

export async function getCachedWorkspaceList(wsId: string): Promise<{
  containers: Container[];
  locations: Location[];
  updatedAt: string;
}> {
  const snap = await readSnapshot(wsId);
  return {
    containers: snap.containers,
    locations: snap.locations,
    updatedAt: snap.updatedAt,
  };
}

export async function saveContainerDetailCache(
  wsId: string,
  detail: ContainerDetail,
): Promise<void> {
  const snap = await readSnapshot(wsId);
  if (detail.labelCode) {
    snap.labelIndex[detail.labelCode.toUpperCase()] = detail.id;
  }

  const cachedPhotos = await Promise.all(
    detail.photos.map(async (p) => {
      let localUrl = p.url;
      let localThumb = p.thumbUrl;
      if (p.url.startsWith("http")) {
        const dl = await cacheRemoteImage(p.url, `full_${p.id}`);
        if (dl) localUrl = dl;
      }
      if (p.thumbUrl.startsWith("http")) {
        const dl = await cacheRemoteImage(p.thumbUrl, `thumb_${p.id}`);
        if (dl) localThumb = dl;
      }
      return { ...p, url: localUrl, thumbUrl: localThumb };
    }),
  );

  snap.details[detail.id] = {
    ...detail,
    photos: cachedPhotos,
  };
  await writeSnapshot(wsId, snap);
}

export async function getCachedContainerDetail(
  wsId: string,
  containerId: string,
): Promise<ContainerDetail | null> {
  const snap = await readSnapshot(wsId);
  return snap.details[containerId] ?? null;
}

export async function lookupCachedLabelContainerId(
  wsId: string,
  shortCode: string,
): Promise<string | null> {
  const snap = await readSnapshot(wsId);
  return snap.labelIndex[shortCode.toUpperCase()] ?? null;
}

function trigrams(text: string): Set<string> {
  const set = new Set<string>();
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const w of words) {
    const padded = `  ${w} `;
    for (let i = 0; i <= padded.length - 3; i += 1) {
      set.add(padded.slice(i, i + 3));
    }
  }
  return set;
}

function trigramScore(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let hits = 0;
  for (const g of ta) if (tb.has(g)) hits += 1;
  return hits / (ta.size + tb.size - hits);
}

export async function searchCachedWorkspace(
  wsId: string,
  query: string,
): Promise<SearchHit[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const snap = await readSnapshot(wsId);
  const scored: Array<{ score: number; hit: SearchHit }> = [];

  for (const detail of Object.values(snap.details)) {
    for (const it of detail.items) {
      const text = [
        it.name,
        it.category ?? "",
        it.tags.join(" "),
        it.notes ?? "",
        detail.name,
        detail.labelCode ?? "",
      ]
        .join(" ")
        .toLowerCase();

      const exact =
        (detail.labelCode && detail.labelCode.toLowerCase() === q) ||
        it.name.toLowerCase().includes(q) ||
        detail.name.toLowerCase().includes(q) ||
        it.tags.some((t) => t.toLowerCase().includes(q))
          ? 1
          : 0;
      const fuzzy = trigramScore(text, q);
      const score = exact * 0.6 + fuzzy * 0.4;
      if (exact === 0 && fuzzy < 0.14) continue;

      scored.push({
        score,
        hit: {
          itemId: it.id,
          itemName: it.name,
          quantity: it.quantity,
          category: it.category,
          tags: it.tags,
          containerId: detail.id,
          containerName: detail.name,
          labelCode: detail.labelCode,
          locationPath: detail.locationPath,
          sourcePhotoId: it.sourcePhotoId,
          coverThumbUrl: detail.coverThumbUrl,
          score: Number(score.toFixed(4)),
          matchReason: exact > 0 ? "exact" : "fuzzy",
        },
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 25)
    .map((s) => s.hit);
}

// ---- Pending Offline Sync Queue ----
export async function getPendingQueue(wsId: string): Promise<PendingSyncAction[]> {
  try {
    const raw = await AsyncStorage.getItem(queueKey(wsId));
    if (!raw) return [];
    return JSON.parse(raw) as PendingSyncAction[];
  } catch {
    return [];
  }
}

async function savePendingQueue(wsId: string, queue: PendingSyncAction[]): Promise<void> {
  await AsyncStorage.setItem(queueKey(wsId), JSON.stringify(queue));
}

export async function enqueueManualItem(
  wsId: string,
  containerId: string,
  item: SaveItemInput,
): Promise<PendingSyncAction> {
  const action: PendingSyncAction = {
    id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type: "add_manual_item",
    workspaceId: wsId,
    containerId,
    item,
    createdAt: new Date().toISOString(),
  };
  const queue = await getPendingQueue(wsId);
  queue.push(action);
  await savePendingQueue(wsId, queue);

  // Optimistically update cached container detail so user immediately sees it offline
  const cached = await getCachedContainerDetail(wsId, containerId);
  if (cached) {
    const now = new Date().toISOString();
    cached.items.push({
      id: action.id,
      workspaceId: wsId,
      containerId,
      sourcePhotoId: item.sourcePhotoId ?? null,
      name: item.name,
      quantity: item.quantity ?? 1,
      category: item.category ?? null,
      tags: item.tags ?? [],
      notes: item.notes ?? "Pending offline sync",
      source: "manual",
      bbox: item.bbox ?? null,
      estimatedValueCents: item.estimatedValueCents ?? null,
      purchaseDate: item.purchaseDate ?? null,
      serialNumber: item.serialNumber ?? null,
      checkedOutTo: null,
      checkedOutAt: null,
      createdAt: now,
      updatedAt: now,
    });
    cached.itemCount = cached.items.length;
    await saveContainerDetailCache(wsId, cached);
  }
  return action;
}

export async function enqueueOfflinePhoto(
  wsId: string,
  containerId: string,
  sourceFullUri: string,
  sourceThumbUri: string,
  width: number,
  height: number,
): Promise<PendingSyncAction> {
  await FileSystem.makeDirectoryAsync(QUEUE_DIR, { intermediates: true });
  const id = `qp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const destFull = `${QUEUE_DIR}${id}_full.jpg`;
  const destThumb = `${QUEUE_DIR}${id}_thumb.jpg`;
  await FileSystem.copyAsync({ from: sourceFullUri, to: destFull });
  await FileSystem.copyAsync({ from: sourceThumbUri, to: destThumb });

  const action: PendingSyncAction = {
    id,
    type: "upload_analyze_photo",
    workspaceId: wsId,
    containerId,
    fullUri: destFull,
    thumbUri: destThumb,
    width,
    height,
    createdAt: new Date().toISOString(),
  };
  const queue = await getPendingQueue(wsId);
  queue.push(action);
  await savePendingQueue(wsId, queue);
  return action;
}

export interface SyncApiAdapter {
  saveItemsBatch: (
    containerId: string,
    payload: { mode: "upsert"; items: SaveItemInput[] },
  ) => Promise<unknown>;
  requestPhotoUploadUrl: (
    containerId: string,
    width?: number,
    height?: number,
  ) => Promise<{ photoId: string; fullUploadUrl: string; thumbUploadUrl: string }>;
  uploadLocalFile: (url: string, localUri: string) => Promise<void>;
  analyzePhoto: (
    containerId: string,
    photoId: string,
  ) => Promise<{
    newItems: Array<{
      name: string;
      quantity: number;
      category: string | null;
      tags: string[];
      notes: string | null;
      bbox: SaveItemInput["bbox"];
    }>;
  }>;
}

export async function flushPendingQueue(
  wsId: string,
  api: SyncApiAdapter,
): Promise<{ synced: number; remaining: number }> {
  const queue = await getPendingQueue(wsId);
  if (queue.length === 0) return { synced: 0, remaining: 0 };

  const remaining: PendingSyncAction[] = [];
  let synced = 0;

  for (const action of queue) {
    try {
      if (action.type === "add_manual_item") {
        await api.saveItemsBatch(action.containerId, {
          mode: "upsert",
          items: [action.item],
        });
        synced += 1;
      } else {
        const upload = await api.requestPhotoUploadUrl(
          action.containerId,
          action.width,
          action.height,
        );
        await Promise.all([
          api.uploadLocalFile(upload.fullUploadUrl, action.fullUri),
          api.uploadLocalFile(upload.thumbUploadUrl, action.thumbUri),
        ]);
        const analysis = await api.analyzePhoto(action.containerId, upload.photoId);
        if (analysis.newItems.length > 0) {
          await api.saveItemsBatch(action.containerId, {
            mode: "upsert",
            items: analysis.newItems.map((d) => ({
              sourcePhotoId: upload.photoId,
              name: d.name,
              quantity: d.quantity,
              category: d.category,
              tags: d.tags,
              notes: d.notes,
              source: "ai",
              bbox: d.bbox,
            })),
          });
        }
        await FileSystem.deleteAsync(action.fullUri, { idempotent: true }).catch(() => undefined);
        await FileSystem.deleteAsync(action.thumbUri, { idempotent: true }).catch(() => undefined);
        synced += 1;
      }
    } catch {
      remaining.push(action);
    }
  }

  await savePendingQueue(wsId, remaining);
  return { synced, remaining: remaining.length };
}
