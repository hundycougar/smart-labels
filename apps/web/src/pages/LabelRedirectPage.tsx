import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { QrCode } from "lucide-react";
import type { LabelLookupResponse } from "@smartlabels/shared";
import { api } from "../lib/api";

export function LabelRedirectPage() {
  const { shortCode } = useParams<{ shortCode: string }>();
  const navigate = useNavigate();
  const [lookup, setLookup] = useState<LabelLookupResponse | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);

  useEffect(() => {
    if (!shortCode) return;
    api
      .lookupLabel(shortCode)
      .then((res) => {
        if (res.status === "claimed") {
          navigate(`/containers/${res.container.id}`, { replace: true });
          return;
        }
        setLookup(res);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not resolve label."));
  }, [shortCode, navigate]);

  const handleClaim = async (e: FormEvent) => {
    e.preventDefault();
    if (!shortCode || !name.trim()) return;
    setClaiming(true);
    setError(null);
    try {
      const res = await api.createContainer({
        name: name.trim(),
        labelCode: shortCode,
      });
      navigate(`/containers/${res.container.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to claim label.");
    } finally {
      setClaiming(false);
    }
  };

  if (error) {
    return <div className="error-banner">{error}</div>;
  }

  if (!lookup) {
    return <div style={{ color: "var(--ink-muted)" }}>Resolving smart label {shortCode}...</div>;
  }

  return (
    <div className="card card-pad" style={{ maxWidth: 460, margin: "40px auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <span className="badge badge-ink">
          <QrCode size={13} />
          {lookup.label.shortCode}
        </span>
        <span className="badge badge-accent">{lookup.status}</span>
      </div>
      <h1 className="page-title" style={{ fontSize: 22 }}>
        Unclaimed Smart Label
      </h1>
      <p className="page-subtitle" style={{ marginBottom: 18 }}>
        Open this link on your Android phone with the Smart Labels app installed to scan and pack,
        or claim it here on the web.
      </p>
      <form className="form-grid" onSubmit={handleClaim}>
        <div>
          <label className="label-field" htmlFor="claim-name">
            Container Name
          </label>
          <input
            id="claim-name"
            className="input"
            placeholder="e.g., Holiday Lights"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={claiming}>
          {claiming ? "Claiming..." : "Claim & Open Container"}
        </button>
      </form>
    </div>
  );
}
