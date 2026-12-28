import Constants from "expo-constants";
import type {
  AnalyzePhotoResponse,
  AskHouseResponse,
  BatchSaveItemsRequest,
  CheckedOutItem,
  Container,
  ContainerDetail,
  CreateContainerRequest,
  CreateInviteRequest,
  CreateLabelBatchRequest,
  CreateLabelBatchResponse,
  ExportInventoryResponse,
  Item,
  LabelLookupResponse,
  Location,
  SearchResponse,
  UpdateContainerRequest,
  UploadPhotoUrlResponse,
  UsageQuotaResponse,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
} from "@smartlabels/shared";
import { getValidIdToken } from "./auth";

const extra = (Constants.expoConfig?.extra ?? {}) as {
  apiUrl?: string;
};

const API_BASE =
  process.env.EXPO_PUBLIC_API_URL?.trim() ||
  extra.apiUrl ||
  "http://localhost:8787";

const DEV_BYPASS_AUTH = process.env.EXPO_PUBLIC_DEV_BYPASS_AUTH === "true";

let currentWorkspaceId: string | null = null;

export function setActiveWorkspaceId(workspaceId: string | null): void {
  currentWorkspaceId = workspaceId;
}

function retryDelayMsFromHeader(headerValue: string | null): number {
  const sec = headerValue ? Number.parseFloat(headerValue) : Number.NaN;
  if (Number.isFinite(sec) && sec > 0) {
    return Math.min(6_000, Math.max(1_500, Math.round(sec * 1_000)));
  }
  return 2_500;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (DEV_BYPASS_AUTH) {
    headers["x-dev-user-id"] = "dev-user";
  } else {
    const token = await getValidIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  if (currentWorkspaceId) {
    headers["X-Workspace-Id"] = currentWorkspaceId;
  }

  const method = (init?.method ?? "GET").toUpperCase();
  const isIdempotent = method === "GET" || method === "HEAD";
  const url = `${API_BASE.replace(/\/+$/, "")}${path}`;
  const reqHeaders = {
    ...headers,
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };

  for (let attempt = 0; attempt <= 2; attempt += 1) {
    const res = await fetch(url, {
      ...init,
      headers: reqHeaders,
    });

    if (res.ok) {
      return res.json() as Promise<T>;
    }

    const errBody = await res.json().catch(() => ({})) as { error?: unknown; code?: unknown };
    const isDbResuming = res.status === 503 && errBody.code === "DATABASE_RESUMING";
    const isTransientGateway =
      isIdempotent && (res.status === 502 || res.status === 503 || res.status === 504);

    if (attempt < 2 && (isDbResuming || isTransientGateway)) {
      const waitMs = retryDelayMsFromHeader(res.headers.get("Retry-After"));
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }

    throw new Error(
      typeof errBody.error === "string"
        ? errBody.error
        : `API request failed (${res.status})`,
    );
  }

  throw new Error("API request failed after retries");
}

export const mobileApi = {
  baseUrl: API_BASE,
  devBypassAuth: DEV_BYPASS_AUTH,

  listWorkspaces(): Promise<{ workspaces: Workspace[] }> {
    return request("/workspaces");
  },

  createWorkspace(name: string): Promise<{ workspace: Workspace }> {
    return request("/workspaces", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  listWorkspaceMembers(workspaceId: string): Promise<{ members: WorkspaceMember[] }> {
    return request(`/workspaces/${encodeURIComponent(workspaceId)}/members`);
  },

  removeWorkspaceMember(workspaceId: string, userId: string): Promise<{ removed: boolean }> {
    return request(
      `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
      { method: "DELETE" },
    );
  },

  createWorkspaceInvite(
    workspaceId: string,
    payload: CreateInviteRequest,
  ): Promise<{ invite: WorkspaceInvite }> {
    return request(`/workspaces/${encodeURIComponent(workspaceId)}/invites`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  joinWorkspace(inviteCode: string): Promise<{ workspace: Workspace }> {
    return request("/workspaces/join", {
      method: "POST",
      body: JSON.stringify({ inviteCode }),
    });
  },

  listLocations(): Promise<{ locations: Location[] }> {
    return request("/locations");
  },

  createLocation(name: string, parentId?: string | null): Promise<{ location: Location }> {
    return request("/locations", {
      method: "POST",
      body: JSON.stringify({ name, parentId: parentId ?? null }),
    });
  },

  listContainers(): Promise<{ containers: Container[] }> {
    return request("/containers");
  },

  createContainer(payload: CreateContainerRequest): Promise<{ container: ContainerDetail }> {
    return request("/containers", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getContainer(id: string): Promise<{ container: ContainerDetail }> {
    return request(`/containers/${encodeURIComponent(id)}`);
  },

  updateContainer(
    id: string,
    payload: UpdateContainerRequest,
  ): Promise<{ container: ContainerDetail }> {
    return request(`/containers/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  deleteContainer(id: string): Promise<{ deleted: boolean }> {
    return request(`/containers/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  lookupLabel(shortCode: string): Promise<LabelLookupResponse> {
    return request(`/labels/${encodeURIComponent(shortCode)}`);
  },

  unlinkLabel(shortCode: string): Promise<{ label: unknown }> {
    return request(`/labels/${encodeURIComponent(shortCode)}/unlink`, {
      method: "POST",
    });
  },

  createLabelBatch(payload: CreateLabelBatchRequest): Promise<CreateLabelBatchResponse> {
    return request("/labels/batches", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  requestPhotoUploadUrl(
    containerId: string,
    width?: number,
    height?: number,
  ): Promise<UploadPhotoUrlResponse> {
    return request(`/containers/${encodeURIComponent(containerId)}/photos/upload-url`, {
      method: "POST",
      body: JSON.stringify({ contentType: "image/jpeg", width, height }),
    });
  },

  async uploadLocalFile(uploadUrl: string, localUri: string): Promise<void> {
    const response = await fetch(localUri);
    const blob = await response.blob();
    const putRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: blob,
    });
    if (!putRes.ok) {
      throw new Error(`Photo upload failed (${putRes.status})`);
    }
  },

  analyzePhoto(containerId: string, photoId: string): Promise<AnalyzePhotoResponse> {
    return request(
      `/containers/${encodeURIComponent(containerId)}/photos/${encodeURIComponent(photoId)}/analyze`,
      { method: "POST" },
    );
  },

  saveItemsBatch(
    containerId: string,
    payload: BatchSaveItemsRequest,
  ): Promise<{ items: Item[] }> {
    return request(`/containers/${encodeURIComponent(containerId)}/items/batch`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  search(query: string): Promise<SearchResponse> {
    return request(`/search?q=${encodeURIComponent(query)}`);
  },

  checkoutItem(
    containerId: string,
    itemId: string,
    checkedOutTo: string | null,
  ): Promise<{ item: Item }> {
    return request(
      `/containers/${encodeURIComponent(containerId)}/items/${encodeURIComponent(itemId)}/checkout`,
      {
        method: "POST",
        body: JSON.stringify({ checkedOutTo }),
      },
    );
  },

  listCheckedOutItems(): Promise<{ items: CheckedOutItem[] }> {
    return request("/items/checked-out");
  },

  askHouse(question: string): Promise<AskHouseResponse> {
    return request("/ask", {
      method: "POST",
      body: JSON.stringify({ question }),
    });
  },

  exportInventory(format: "pdf" | "csv"): Promise<ExportInventoryResponse> {
    return request("/exports/inventory", {
      method: "POST",
      body: JSON.stringify({ format }),
    });
  },

  deleteAccount(): Promise<{ deleted: boolean }> {
    return request("/account", { method: "DELETE" });
  },

  getUsageQuota(): Promise<UsageQuotaResponse> {
    return request("/usage/quota");
  },
};
