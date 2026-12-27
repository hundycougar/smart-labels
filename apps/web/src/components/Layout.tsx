import { useCallback, useEffect, useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { BarChart3, Box, LogOut, Printer, QrCode, Users } from "lucide-react";
import type { Workspace } from "@smartlabels/shared";
import { api, getActiveWorkspaceId, setActiveWorkspaceId } from "../lib/api";
import { getSession, isCognitoConfigured, signOut, type AuthSession } from "../lib/auth";
import { HouseholdModal } from "./HouseholdModal";

export function Layout() {
  const cognitoEnabled = isCognitoConfigured();
  const [session, setSession] = useState<AuthSession | null>(() =>
    cognitoEnabled ? getSession() : null,
  );
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [showHousehold, setShowHousehold] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const loadWorkspaces = useCallback(async (selectId?: string) => {
    try {
      const [res, adminRes] = await Promise.all([
        api.listWorkspaces(),
        api.getAdminStatus().catch(() => ({ isAdmin: false, email: null })),
      ]);
      setIsAdmin(adminRes.isAdmin);
      setWorkspaces(res.workspaces);
      const preferred = selectId ?? getActiveWorkspaceId();
      const found =
        res.workspaces.find((w) => w.id === preferred) ?? res.workspaces[0] ?? null;
      setActiveWorkspace(found);
      if (found && found.id !== getActiveWorkspaceId()) {
        setActiveWorkspaceId(found.id);
      }
    } catch {
      // Ignore if unauthenticated or API offline
    }
  }, []);

  useEffect(() => {
    if (!cognitoEnabled) {
      void loadWorkspaces();
      return;
    }
    const sync = () => {
      const next = getSession();
      setSession(next);
      if (next) void loadWorkspaces();
    };
    if (session) void loadWorkspaces();
    window.addEventListener("smartlabels-auth-change", sync);
    return () => window.removeEventListener("smartlabels-auth-change", sync);
  }, [cognitoEnabled, loadWorkspaces]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand">
            <span className="brand-mark">
              <QrCode size={16} strokeWidth={2.4} />
            </span>
            <span>TagMyBins</span>
          </NavLink>
          <nav className="nav-links" aria-label="Primary">
            <NavLink
              to="/studio"
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              <Printer size={15} />
              <span>Print Studio</span>
            </NavLink>
            <NavLink
              to="/containers"
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              <Box size={15} />
              <span>Containers</span>
            </NavLink>
            {isAdmin && (
              <NavLink
                to="/admin"
                className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
              >
                <BarChart3 size={15} />
                <span>Admin</span>
              </NavLink>
            )}
            {activeWorkspace && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setShowHousehold(true)}
                style={{ marginLeft: 4 }}
              >
                <Users size={13} />
                <span>{activeWorkspace.name}</span>
              </button>
            )}
            {session && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={signOut}
                title={`Signed in as ${session.email}`}
                style={{ marginLeft: 4 }}
              >
                <LogOut size={13} />
                <span>Sign Out</span>
              </button>
            )}
          </nav>
        </div>
      </header>
      <main className="main-container">
        <Outlet />
      </main>
      <footer
        style={{
          borderTop: "1px solid var(--border)",
          padding: "16px 20px",
          fontSize: 12,
          color: "var(--ink-muted)",
        }}
      >
        <div
          style={{
            maxWidth: 1280,
            margin: "0 auto",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <span>TagMyBins — Printable QR Labels &amp; Home Inventory</span>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <a href="/downloads/tagmybins-latest.apk?v=1.3.1" download="TagMyBins-v1.3.1.apk">
              Android App
            </a>
            <Link to="/privacy">Privacy Policy</Link>
            <Link to="/terms">Terms of Service</Link>
            <Link to="/delete-account">Delete Account</Link>
          </div>
        </div>
      </footer>
      {showHousehold && (
        <HouseholdModal
          activeWorkspace={activeWorkspace}
          workspaces={workspaces}
          onClose={() => setShowHousehold(false)}
          onRefreshWorkspaces={loadWorkspaces}
        />
      )}
    </div>
  );
}
