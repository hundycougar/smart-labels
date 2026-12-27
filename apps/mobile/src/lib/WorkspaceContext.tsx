import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Workspace } from "@smartlabels/shared";
import { mobileApi, setActiveWorkspaceId } from "./api";
import { useAuth } from "./AuthContext";

const WS_STORAGE_KEY = "sl_active_workspace_id";

interface WorkspaceContextValue {
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  activeWorkspaceId: string;
  refreshWorkspaces: (selectId?: string) => Promise<void>;
  selectWorkspace: (wsId: string) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { session, devBypass } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeId, setActiveId] = useState<string>("");

  const selectWorkspace = useCallback(async (wsId: string) => {
    setActiveId(wsId);
    setActiveWorkspaceId(wsId || null);
    if (wsId) {
      await AsyncStorage.setItem(WS_STORAGE_KEY, wsId).catch(() => undefined);
    } else {
      await AsyncStorage.removeItem(WS_STORAGE_KEY).catch(() => undefined);
    }
  }, []);

  const refreshWorkspaces = useCallback(
    async (selectId?: string) => {
      if (!session && !devBypass) return;
      try {
        const stored = selectId ?? (await AsyncStorage.getItem(WS_STORAGE_KEY).catch(() => null));
        const res = await mobileApi.listWorkspaces();
        setWorkspaces(res.workspaces);
        const target =
          res.workspaces.find((w) => w.id === stored) ?? res.workspaces[0] ?? null;
        if (target) {
          await selectWorkspace(target.id);
        }
      } catch {
        // Offline: keep last active workspace id from storage
        const stored = await AsyncStorage.getItem(WS_STORAGE_KEY).catch(() => null);
        if (stored) {
          setActiveId(stored);
          setActiveWorkspaceId(stored);
        }
      }
    },
    [session, devBypass, selectWorkspace],
  );

  useEffect(() => {
    if (!session && !devBypass) {
      setWorkspaces([]);
      setActiveId("");
      setActiveWorkspaceId(null);
      return;
    }
    void refreshWorkspaces();
  }, [session, devBypass, refreshWorkspaces]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeId) ?? workspaces[0] ?? null,
    [workspaces, activeId],
  );

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      workspaces,
      activeWorkspace,
      activeWorkspaceId: activeId || activeWorkspace?.id || "default",
      refreshWorkspaces,
      selectWorkspace,
    }),
    [workspaces, activeWorkspace, activeId, refreshWorkspaces, selectWorkspace],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used inside WorkspaceProvider.");
  }
  return ctx;
}
