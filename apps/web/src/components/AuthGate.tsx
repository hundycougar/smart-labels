import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { QrCode } from "lucide-react";
import {
  confirmForgotPassword,
  confirmSignUp,
  forgotPassword,
  getSession,
  isCognitoConfigured,
  signIn,
  signUp,
  type AuthSession,
} from "../lib/auth";

type AuthMode = "signin" | "signup" | "confirm" | "forgot" | "reset";

export function AuthGate({ children }: { children: ReactNode }) {
  const enabled = isCognitoConfigured();
  const [session, setSession] = useState<AuthSession | null>(() => (enabled ? getSession() : null));
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const sync = () => setSession(getSession());
    window.addEventListener("smartlabels-auth-change", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("smartlabels-auth-change", sync);
      window.removeEventListener("storage", sync);
    };
  }, [enabled]);

  if (!enabled || session) {
    return <>{children}</>;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === "signin") {
        const next = await signIn(email.trim(), password);
        setSession(next);
      } else if (mode === "signup") {
        const res = await signUp(email.trim(), password);
        if (res.userConfirmed) {
          const next = await signIn(email.trim(), password);
          setSession(next);
        } else {
          setMode("confirm");
          setNotice("Check your email for the 6-digit verification code.");
        }
      } else if (mode === "confirm") {
        await confirmSignUp(email.trim(), code);
        setMode("signin");
        setCode("");
        setNotice("Email verified. You can sign in now.");
      } else if (mode === "forgot") {
        await forgotPassword(email.trim());
        setMode("reset");
        setPassword("");
        setCode("");
        setNotice("Reset code sent. Check your email and choose a new password.");
      } else {
        await confirmForgotPassword(email.trim(), code, password);
        setMode("signin");
        setCode("");
        setNotice("Password updated. You can sign in with your new password.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="app-shell" style={{ justifyContent: "center", padding: "24px 16px" }}>
      <div className="card card-pad" style={{ width: "100%", maxWidth: 420, margin: "0 auto" }}>
        <div className="brand" style={{ marginBottom: 18 }}>
          <span className="brand-mark">
            <QrCode size={16} strokeWidth={2.4} />
          </span>
          <span>Smart Labels</span>
        </div>

        <h1 className="page-title" style={{ fontSize: 22 }}>
          {mode === "signin"
            ? "Sign in"
            : mode === "signup"
              ? "Create account"
              : mode === "confirm"
                ? "Verify email"
                : mode === "forgot"
                  ? "Reset password"
                  : "Set new password"}
        </h1>
        <p className="page-subtitle" style={{ marginBottom: 18 }}>
          {mode === "confirm"
            ? `Enter the verification code sent to ${email}.`
            : mode === "forgot"
              ? "Enter your account email and we will send a 6-digit password reset code."
              : mode === "reset"
                ? `Enter the reset code sent to ${email} and your new password.`
                : "Access your printable QR stickers, container photos, and AI-indexed inventory."}
        </p>

        {error && <div className="error-banner">{error}</div>}
        {notice && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 6,
              background: "var(--teal-soft)",
              border: "1px solid #b6cfd6",
              color: "var(--teal)",
              fontSize: 13,
              fontWeight: 600,
              marginBottom: 14,
            }}
          >
            {notice}
          </div>
        )}

        <form className="form-grid" onSubmit={handleSubmit}>
          <div>
            <label className="label-field" htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              className="input"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          {(mode === "confirm" || mode === "reset") && (
            <div>
              <label className="label-field" htmlFor="auth-code">
                {mode === "reset" ? "Reset Code" : "Verification Code"}
              </label>
              <input
                id="auth-code"
                className="input mono"
                required
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
          )}

          {mode !== "confirm" && mode !== "forgot" && (
            <div>
              <label className="label-field" htmlFor="auth-password">
                {mode === "reset" ? "New Password" : "Password"}
              </label>
              <input
                id="auth-password"
                className="input"
                type="password"
                required
                minLength={8}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting
              ? "Please wait..."
              : mode === "signin"
                ? "Sign In"
                : mode === "signup"
                  ? "Create Account"
                  : mode === "confirm"
                    ? "Verify Email"
                    : mode === "forgot"
                      ? "Send Reset Code"
                      : "Update Password"}
          </button>
        </form>

        <div style={{ marginTop: 16, fontSize: 13, color: "var(--ink-muted)", display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          {mode === "signin" ? (
            <>
              <button
                type="button"
                style={{ background: "none", border: 0, color: "var(--accent)", fontWeight: 700, cursor: "pointer", padding: 0 }}
                onClick={() => {
                  setMode("signup");
                  setError(null);
                  setNotice(null);
                }}
              >
                Create an account
              </button>
              <button
                type="button"
                style={{ background: "none", border: 0, color: "var(--ink-muted)", fontWeight: 600, cursor: "pointer", padding: 0 }}
                onClick={() => {
                  setMode("forgot");
                  setError(null);
                  setNotice(null);
                }}
              >
                Forgot password?
              </button>
              <button
                type="button"
                style={{ background: "none", border: 0, color: "var(--ink-muted)", fontWeight: 600, cursor: "pointer", padding: 0 }}
                onClick={() => {
                  setMode("confirm");
                  setError(null);
                  setNotice(null);
                }}
              >
                Have a code?
              </button>
            </>
          ) : (
            <button
              type="button"
              style={{ background: "none", border: 0, color: "var(--accent)", fontWeight: 700, cursor: "pointer", padding: 0 }}
              onClick={() => {
                setMode("signin");
                setError(null);
                setNotice(null);
              }}
            >
              Back to sign in
            </button>
          )}
        </div>
      </div>
      <div
        style={{
          marginTop: 14,
          display: "flex",
          justifyContent: "center",
          gap: 16,
          flexWrap: "wrap",
          fontSize: 12,
          color: "var(--ink-muted)",
        }}
      >
        <Link to="/privacy">Privacy Policy</Link>
        <Link to="/terms">Terms of Service</Link>
        <Link to="/delete-account">Delete Account</Link>
      </div>
    </div>
  );
}
