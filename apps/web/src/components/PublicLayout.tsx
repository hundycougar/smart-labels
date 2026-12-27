import { Link, NavLink, Outlet } from "react-router-dom";
import { QrCode } from "lucide-react";

export function PublicLayout() {
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">
              <QrCode size={16} strokeWidth={2.4} />
            </span>
            <span>TagMyBins</span>
          </Link>
          <nav className="nav-links" aria-label="Legal and account navigation">
            <NavLink
              to="/privacy"
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              Privacy
            </NavLink>
            <NavLink
              to="/terms"
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              Terms
            </NavLink>
            <NavLink
              to="/delete-account"
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              Delete Account
            </NavLink>
            <Link to="/studio" className="btn btn-primary btn-sm" style={{ marginLeft: 4 }}>
              Open App
            </Link>
          </nav>
        </div>
      </header>
      <main className="main-container" style={{ maxWidth: 820 }}>
        <Outlet />
      </main>
      <footer
        style={{
          borderTop: "1px solid var(--border)",
          padding: "18px 20px",
          fontSize: 13,
          color: "var(--ink-muted)",
        }}
      >
        <div
          style={{
            maxWidth: 820,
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
            <Link to="/privacy">Privacy Policy</Link>
            <Link to="/terms">Terms of Service</Link>
            <Link to="/delete-account">Delete Account</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
