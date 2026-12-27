import { useEffect, useState, type FormEvent } from "react";
import { Copy, Plus, Trash2, UserPlus, Users, X } from "lucide-react";
import type {
  UsageQuotaResponse,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
} from "@smartlabels/shared";
import { api, setActiveWorkspaceId } from "../lib/api";
import { deleteCognitoUser, getAccessToken, isCognitoConfigured, signOut } from "../lib/auth";

interface HouseholdModalProps {
  activeWorkspace: Workspace | null;
  workspaces: Workspace[];
  onClose: () => void;
  onRefreshWorkspaces: (selectId?: string) => Promise<void>;
}

export function HouseholdModal({
  activeWorkspace,
  workspaces,
  onClose,
  onRefreshWorkspaces,
}: HouseholdModalProps) {
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [newWsName, setNewWsName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [inviteRole, setInviteRole] = useState<"editor" | "viewer">("editor");
  const [invite, setInvite] = useState<WorkspaceInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [quota, setQuota] = useState<UsageQuotaResponse | null>(null);

  useEffect(() => {
    api
      .getUsageQuota()
      .then((res) => setQuota(res))
      .catch(() => setQuota(null));
  }, []);

  useEffect(() => {
    if (!activeWorkspace) return;
    api
      .listWorkspaceMembers(activeWorkspace.id)
      .then((res) => setMembers(res.members))
      .catch(() => setMembers([]));
  }, [activeWorkspace]);

  const handleSelectWorkspace = (wsId: string) => {
    setActiveWorkspaceId(wsId);
    window.location.reload();
  };

  const handleCreateWorkspace = async (e: FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.createWorkspace(newWsName.trim());
      setNewWsName("");
      await onRefreshWorkspaces(res.workspace.id);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workspace.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvite = async () => {
    if (!activeWorkspace) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.createWorkspaceInvite(activeWorkspace.id, {
        role: inviteRole,
        maxUses: 5,
      });
      setInvite(res.invite);
      setCopied(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create invite code.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async () => {
    if (!invite) return;
    await navigator.clipboard?.writeText(invite.inviteCode);
    setCopied(true);
  };

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.joinWorkspace(joinCode.trim());
      setJoinCode("");
      await onRefreshWorkspaces(res.workspace.id);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to join household.");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (memberUserId: string) => {
    if (!activeWorkspace) return;
    setBusy(true);
    setError(null);
    try {
      await api.removeWorkspaceMember(activeWorkspace.id, memberUserId);
      const res = await api.listWorkspaceMembers(activeWorkspace.id);
      setMembers(res.members);
      await onRefreshWorkspaces();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteText.trim().toUpperCase() !== "DELETE") {
      setError("Type DELETE to permanently delete your account.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount();
      if (isCognitoConfigured()) {
        const accessToken = getAccessToken();
        if (accessToken) {
          await deleteCognitoUser(accessToken);
        }
      }
      setActiveWorkspaceId(null);
      signOut();
      window.location.href = "/";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete account.");
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        background: "rgba(17,24,39,0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="card card-pad"
        style={{ width: "100%", maxWidth: 520, maxHeight: "90vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
          <strong style={{ fontSize: 18, display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Users size={18} />
            Household &amp; Spaces
          </strong>
          <button type="button" className="btn btn-outline btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <div className="label-field">Switch Space</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
          {workspaces.map((ws) => {
            const active = ws.id === activeWorkspace?.id;
            return (
              <button
                key={ws.id}
                type="button"
                className={`btn btn-sm ${active ? "btn-dark" : "btn-outline"}`}
                onClick={() => handleSelectWorkspace(ws.id)}
              >
                <span>{ws.name}</span>
                <span className="badge badge-muted" style={{ marginLeft: 4 }}>
                  {ws.role}
                </span>
              </button>
            );
          })}
        </div>

        {activeWorkspace && (
          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14, marginBottom: 16 }}>
            <div className="label-field">
              Members of {activeWorkspace.name} ({members.length})
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
              {members.map((m) => (
                <div
                  key={m.userId}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "var(--bg-paper)",
                    border: "1px solid var(--border)",
                    fontSize: 13,
                  }}
                >
                  <span>{m.email || m.userId}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="badge badge-teal">{m.role}</span>
                    {activeWorkspace.role === "owner" && m.role !== "owner" && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ padding: "4px 6px" }}
                        onClick={() => handleRemoveMember(m.userId)}
                        disabled={busy}
                        aria-label="Remove member"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {activeWorkspace.role === "owner" && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <select
                  className="select"
                  style={{ width: 130 }}
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as "editor" | "viewer")}
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleCreateInvite}
                  disabled={busy}
                >
                  <UserPlus size={14} />
                  <span>Create Invite Code</span>
                </button>
              </div>
            )}

            {invite && (
              <div className="batch-result" style={{ marginTop: 10 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, color: "var(--teal)", fontWeight: 700 }}>
                      Share this {invite.role} invite code (expires in 7 days)
                    </div>
                    <div className="mono" style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>
                      {invite.inviteCode}
                    </div>
                  </div>
                  <button type="button" className="btn btn-dark btn-sm" onClick={handleCopyCode}>
                    <Copy size={13} />
                    <span>{copied ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleJoin} style={{ borderTop: "1px solid var(--border)", paddingTop: 14, marginBottom: 14 }}>
          <label className="label-field" htmlFor="join-invite-code">
            Join a Shared Household
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              id="join-invite-code"
              className="input mono"
              placeholder="Enter code (e.g., 7K9M-2P4X)"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
            />
            <button type="submit" className="btn btn-dark btn-sm" disabled={busy}>
              Join
            </button>
          </div>
        </form>

        <form onSubmit={handleCreateWorkspace} style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
          <label className="label-field" htmlFor="new-ws-name">
            Create Another Space
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              id="new-ws-name"
              className="input"
              placeholder="e.g., Storage Unit"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
            />
            <button type="submit" className="btn btn-outline btn-sm" disabled={busy}>
              <Plus size={14} />
              <span>Create</span>
            </button>
          </div>
        </form>

        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14, marginTop: 16 }}>
          {quota && (
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                background: "var(--bg-paper)",
                border: "1px solid var(--border)",
                fontSize: 12,
                color: "var(--ink-muted)",
                marginBottom: 12,
                display: "flex",
                justifyContent: "space-between",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <span>
                AI Scans:{" "}
                <strong style={{ color: "var(--ink)" }}>
                  {quota.visionScansLimit === null
                    ? `${quota.visionScansUsed} (Unlimited)`
                    : `${quota.visionScansUsed} / ${quota.visionScansLimit}`}
                </strong>
              </span>
              <span>
                Ask AI:{" "}
                <strong style={{ color: "var(--ink)" }}>
                  {quota.askQueriesLimit === null
                    ? `${quota.askQueriesUsed} (Unlimited)`
                    : `${quota.askQueriesUsed} / ${quota.askQueriesLimit}`}
                </strong>
              </span>
            </div>
          )}
          <div className="label-field" style={{ color: "#b91c1c" }}>
            Account &amp; Privacy
          </div>
          {!confirmDelete ? (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={{ borderColor: "#fecaca", color: "#b91c1c" }}
              onClick={() => setConfirmDelete(true)}
            >
              Delete Account
            </button>
          ) : (
            <div style={{ padding: 12, borderRadius: 8, background: "#fef2f2", border: "1px solid #fecaca" }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#b91c1c", marginBottom: 8 }}>
                This permanently deletes your owned spaces, containers, labels, and login. Type DELETE to confirm.
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="input mono"
                  placeholder="DELETE"
                  value={deleteText}
                  onChange={(e) => setDeleteText(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ background: "#b91c1c", color: "#fff" }}
                  onClick={handleDeleteAccount}
                  disabled={busy}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setConfirmDelete(false);
                    setDeleteText("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
