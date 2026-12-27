import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, setActiveWorkspaceId } from "../lib/api";
import {
  deleteCognitoUser,
  getAccessToken,
  getSession,
  isCognitoConfigured,
  signIn,
  signOut,
  type AuthSession,
} from "../lib/auth";

export function DeleteAccountPage() {
  const cognitoEnabled = isCognitoConfigured();
  const [session, setSession] = useState<AuthSession | null>(() =>
    cognitoEnabled ? getSession() : null,
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletedDone, setDeletedDone] = useState(false);

  useEffect(() => {
    if (!cognitoEnabled) return;
    const sync = () => setSession(getSession());
    window.addEventListener("smartlabels-auth-change", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("smartlabels-auth-change", sync);
      window.removeEventListener("storage", sync);
    };
  }, [cognitoEnabled]);

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await signIn(email.trim(), password);
      setSession(next);
      setPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (e: FormEvent) => {
    e.preventDefault();
    if (confirmText.trim().toUpperCase() !== "DELETE") {
      setError("Type DELETE to permanently delete your account.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount();
      if (cognitoEnabled) {
        const accessToken = getAccessToken();
        if (accessToken) {
          await deleteCognitoUser(accessToken);
        }
      }
      setActiveWorkspaceId(null);
      signOut();
      setSession(null);
      setConfirmText("");
      setDeletedDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete account.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="card card-pad" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <header style={{ borderBottom: "1px solid var(--border)", paddingBottom: 14 }}>
        <div className="page-eyebrow">Account &amp; Privacy</div>
        <h1 className="page-title" style={{ fontSize: 28 }}>
          Delete Your Smart Labels Account
        </h1>
        <p className="page-subtitle">
          Permanently remove your login and owned home inventory data from Smart Labels.
        </p>
      </header>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>What gets deleted immediately</h2>
        <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7, color: "var(--ink-muted)" }}>
          <li>Your Smart Labels authentication account and email address in Amazon Cognito.</li>
          <li>Every workspace you own, including all containers, locations, and QR label batches.</li>
          <li>All uploaded container photos, thumbnails, and cataloged items stored in those owned workspaces.</li>
          <li>All workspace invite codes created for your owned workspaces.</li>
        </ul>
      </section>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>What happens to shared spaces</h2>
        <p style={{ margin: 0, lineHeight: 1.65, color: "var(--ink-muted)" }}>
          If you joined someone else&apos;s shared household workspace as an Editor or Viewer, your
          membership is removed while the owner&apos;s workspace remains intact.
        </p>
      </section>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Delete from the Android app</h2>
        <p style={{ margin: 0, lineHeight: 1.65, color: "var(--ink-muted)" }}>
          Open Smart Labels on Android, tap your workspace pill at the top of the Home screen to
          open <strong>Household &amp; Spaces</strong>, scroll to{" "}
          <strong>Account &amp; Privacy</strong>, and tap <strong>Delete Account</strong>.
        </p>
      </section>

      <section
        style={{
          borderTop: "1px solid var(--border)",
          paddingTop: 16,
        }}
      >
        <h2 style={{ margin: "0 0 10px", fontSize: 18 }}>Delete your account on the web</h2>

        {deletedDone && (
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 8,
              background: "var(--teal-soft)",
              border: "1px solid #b6cfd6",
              color: "var(--teal)",
              fontSize: 14,
              fontWeight: 600,
              marginBottom: 14,
            }}
          >
            Your account and all owned workspace data have been permanently deleted.{" "}
            <Link to="/" style={{ textDecoration: "underline" }}>
              Return home
            </Link>
          </div>
        )}

        {error && <div className="error-banner">{error}</div>}

        {session || !cognitoEnabled ? (
          <form
            onSubmit={handleDelete}
            style={{
              padding: 16,
              borderRadius: 10,
              background: "#fbeae7",
              border: "1px solid #e6a89c",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 700, color: "#842514" }}>
              {session
                ? `Signed in as ${session.email}. This action cannot be undone.`
                : "Local development mode: this deletes the active local test account data."}
            </div>
            <label className="label-field" htmlFor="confirm-delete-input" style={{ color: "#842514" }}>
              Type DELETE to confirm permanent deletion
            </label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                id="confirm-delete-input"
                className="input mono"
                placeholder="DELETE"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                style={{ flex: "1 1 200px" }}
              />
              <button
                type="submit"
                className="btn"
                style={{ background: "#842514", color: "#fff" }}
                disabled={busy}
              >
                {busy ? "Deleting..." : "Permanently Delete Account"}
              </button>
            </div>
          </form>
        ) : (
          <form
            onSubmit={handleSignIn}
            style={{
              padding: 16,
              borderRadius: 10,
              background: "var(--bg-paper)",
              border: "1px solid var(--border)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              maxWidth: 420,
            }}
          >
            <p style={{ margin: 0, fontSize: 13, color: "var(--ink-muted)" }}>
              Sign in below to verify ownership and delete your account immediately.
            </p>
            <div>
              <label className="label-field" htmlFor="del-email">
                Email
              </label>
              <input
                id="del-email"
                className="input"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="label-field" htmlFor="del-password">
                Password
              </label>
              <input
                id="del-password"
                className="input"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="submit" className="btn btn-dark" disabled={busy}>
                {busy ? "Signing in..." : "Sign In to Delete"}
              </button>
              <Link to="/" className="btn btn-outline">
                Go to App Sign In
              </Link>
            </div>
          </form>
        )}
      </section>
    </article>
  );
}
