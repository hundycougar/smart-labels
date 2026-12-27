import type {
  AdminReportResponse,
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
  UploadPhotoUrlResponse,
  UsageQuotaResponse,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
} from "@smartlabels/shared";
import { getIdToken } from "./auth";

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:8787";
const WS_STORAGE_KEY = "smartlabels_workspace_id";

export function getActiveWorkspaceId(): string | null {
  try {
    return window.localStorage.getItem(WS_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setActiveWorkspaceId(workspaceId: string | null): void {
  try {
    if (workspaceId) {
      window.localStorage.setItem(WS_STORAGE_KEY, workspaceId);
    } else {
      window.localStorage.removeItem(WS_STORAGE_KEY);
    }
    window.dispatchEvent(new Event("smartlabels-workspace-change"));
  } catch {
    // ignore storage errors
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getIdToken();
  const wsId = getActiveWorkspaceId();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (wsId) {
    headers["X-Workspace-Id"] = wsId;
  }
  const res = await fetch(`${API_BASE.replace(/\/+$/, "")}${path}`, {
    ...init,
    headers: {
      ...headers,
      ...((init?.headers as Record<string, string> | undefined) ?? {}),
    },
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(
      typeof (errBody as { error?: unknown }).error === "string"
        ? (errBody as { error: string }).error
        : `Request failed (${res.status})`,
    );
  }
  return res.json() as Promise<T>;
}

export const api = {
  baseUrl: API_BASE,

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

  createLabelBatch(payload: CreateLabelBatchRequest): Promise<CreateLabelBatchResponse> {
    return request("/labels/batches", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  lookupLabel(shortCode: string): Promise<LabelLookupResponse> {
    return request(`/labels/${encodeURIComponent(shortCode)}`);
  },

  unlinkLabel(shortCode: string): Promise<{ label: unknown }> {
    return request(`/labels/${encodeURIComponent(shortCode)}/unlink`, { method: "POST" });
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

  requestPhotoUploadUrl(
    containerId: string,
    contentType: "image/jpeg" | "image/png" | "image/webp",
  ): Promise<UploadPhotoUrlResponse> {
    return request(`/containers/${encodeURIComponent(containerId)}/photos/upload-url`, {
      method: "POST",
      body: JSON.stringify({ contentType }),
    });
  },

  async uploadFileToPresignedUrl(url: string, file: Blob, contentType: string): Promise<void> {
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: file,
    });
    if (!res.ok) {
      throw new Error(`Upload failed (${res.status})`);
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

  getAdminStatus(): Promise<{ isAdmin: boolean; email: string | null }> {
    return request("/admin/me");
  },

  getAdminReport(days: number): Promise<AdminReportResponse> {
    return request(`/admin/report?days=${encodeURIComponent(String(days))}`);
  },
};
