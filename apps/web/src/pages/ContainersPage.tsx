import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Box,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  MapPin,
  Plus,
  QrCode,
  Search,
  Sparkles,
} from "lucide-react";
import type {
  AskHouseResponse,
  CheckedOutItem,
  Container,
  Location,
  SearchHit,
} from "@smartlabels/shared";
import { api } from "../lib/api";

function formatUsdCompact(cents: number): string {
  const dollars = cents / 100;
  return dollars % 1 === 0
    ? `$${dollars.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
    : `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function ContainersPage() {
  const navigate = useNavigate();
  const [containers, setContainers] = useState<Container[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [checkedOutItems, setCheckedOutItems] = useState<CheckedOutItem[]>([]);
  const [filterMode, setFilterMode] = useState<"all" | "checked-out">("all");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState<"pdf" | "csv" | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Ask Your House state
  const [askInput, setAskInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [askResult, setAskResult] = useState<AskHouseResponse | null>(null);

  const [newName, setNewName] = useState("");
  const [newLabelCode, setNewLabelCode] = useState("");
  const [newLocationId, setNewLocationId] = useState("");
  const [creating, setCreating] = useState(false);

  const refreshAll = useCallback(async () => {
    const [cRes, lRes, coRes] = await Promise.all([
      api.listContainers(),
      api.listLocations(),
      api.listCheckedOutItems(),
    ]);
    setContainers(cRes.containers);
    setLocations(lRes.locations);
    setCheckedOutItems(coRes.items);
  }, []);

  useEffect(() => {
    refreshAll()
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load inventory."))
      .finally(() => setLoading(false));
  }, [refreshAll]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      return;
    }
    const timer = setTimeout(() => {
      api
        .search(trimmed)
        .then((res) => setHits(res.hits))
        .catch(() => setHits([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await api.createContainer({
        name: newName.trim(),
        labelCode: newLabelCode.trim() || undefined,
        locationId: newLocationId || null,
      });
      navigate(`/containers/${res.container.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create container.");
    } finally {
      setCreating(false);
    }
  };

  const handleAsk = async (e: FormEvent) => {
    e.preventDefault();
    const q = askInput.trim();
    if (q.length < 2) return;
    setAsking(true);
    setError(null);
    try {
      const res = await api.askHouse(q);
      setAskResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ask Your House failed.");
    } finally {
      setAsking(false);
    }
  };

  const handleExport = async (format: "pdf" | "csv") => {
    setExporting(format);
    setError(null);
    setExportNotice(null);
    try {
      const res = await api.exportInventory(format);
      setExportNotice(
        `Prepared ${format.toUpperCase()} (${res.itemCount} items, ${formatUsdCompact(res.totalValueCents)} insured value).`,
      );
      window.open(res.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to export ${format.toUpperCase()}.`);
    } finally {
      setExporting(null);
    }
  };

  const handleCheckIn = async (item: CheckedOutItem) => {
    setError(null);
    try {
      await api.checkoutItem(item.containerId, item.itemId, null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to check item back in.");
    }
  };

  const totalInsuredCents = containers.reduce((sum, c) => sum + (c.totalValueCents ?? 0), 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Inventory &amp; Hybrid Search</div>
          <h1 className="page-title">Containers</h1>
          <p className="page-subtitle">
            Search semantically, ask natural-language questions with Amazon Nova, track checked-out
            items, and export insurance reports.
            {totalInsuredCents > 0 ? ` Total insured value: ${formatUsdCompact(totalInsuredCents)}.` : ""}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => handleExport("pdf")}
            disabled={exporting !== null}
          >
            <FileText size={14} />
            <span>{exporting === "pdf" ? "Building..." : "Insurance PDF"}</span>
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => handleExport("csv")}
            disabled={exporting !== null}
          >
            <FileSpreadsheet size={14} />
            <span>{exporting === "csv" ? "Building..." : "CSV"}</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowCreate((v) => !v)}
          >
            <Plus size={16} />
            <span>{showCreate ? "Close" : "New Container"}</span>
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {exportNotice && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: 8,
            background: "var(--teal-soft)",
            border: "1px solid #bbf7d0",
            color: "var(--teal)",
            fontSize: 13,
            fontWeight: 600,
            marginBottom: 16,
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Download size={14} />
          <span>{exportNotice}</span>
        </div>
      )}

      {showCreate && (
        <form className="card card-pad" style={{ marginBottom: 22 }} onSubmit={handleCreate}>
          <div className="form-row-2" style={{ marginBottom: 12 }}>
            <div>
              <label className="label-field" htmlFor="new-container-name">
                Container Name
              </label>
              <input
                id="new-container-name"
                className="input"
                placeholder="e.g., Winter Coats"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>
            <div>
              <label className="label-field" htmlFor="new-container-label">
                Label Code (Optional)
              </label>
              <input
                id="new-container-label"
                className="input mono"
                placeholder="DEMO-0001"
                value={newLabelCode}
                onChange={(e) => setNewLabelCode(e.target.value)}
              />
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <label className="label-field" htmlFor="new-container-location">
                Location
              </label>
              <select
                id="new-container-location"
                className="select"
                value={newLocationId}
                onChange={(e) => setNewLocationId(e.target.value)}
              >
                <option value="">No location assigned</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="btn btn-dark" disabled={creating}>
              {creating ? "Creating..." : "Create Container"}
            </button>
          </div>
        </form>
      )}

      {/* Ask Your House AI Q&A */}
      <form
        className="card card-pad"
        onSubmit={handleAsk}
        style={{ marginBottom: 16, background: "var(--bg-paper)" }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginBottom: 8,
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: "0.05em",
            textTransform: "uppercase",
            color: "var(--teal)",
          }}
        >
          <Sparkles size={14} />
          <span>Ask Your House</span>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 220, background: "#fff" }}
            placeholder='Ask e.g. "Do we have a 10ft HDMI cable or camping gear?"'
            value={askInput}
            onChange={(e) => setAskInput(e.target.value)}
          />
          <button type="submit" className="btn btn-dark" disabled={asking}>
            <Sparkles size={14} />
            <span>{asking ? "Thinking..." : "Ask AI"}</span>
          </button>
        </div>
        {askResult && (
          <div
            style={{
              marginTop: 12,
              padding: 12,
              borderRadius: 8,
              background: "#fff",
              border: "1px solid var(--border)",
            }}
          >
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--ink)" }}>
              {askResult.answer}
            </p>
            {askResult.citations.length > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
                {askResult.citations.map((cit) => (
                  <Link
                    key={`${cit.containerId}-${cit.itemId}`}
                    to={`/containers/${cit.containerId}`}
                    className="badge badge-teal"
                  >
                    {cit.itemName} (x{cit.quantity}) in {cit.containerName}
                    {cit.labelCode ? ` [${cit.labelCode}]` : ""}
                    {cit.checkedOutTo ? ` · Out: ${cit.checkedOutTo}` : ""}
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}
      </form>

      <div className="search-bar-wrap">
        <Search size={18} />
        <input
          className="input search-input"
          placeholder="Search items, categories, or label codes (try 'camping', 'headlmp', or 'hdmi')..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {/* Filter pills */}
      {!query.trim() && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          <button
            type="button"
            className={`btn btn-sm ${filterMode === "all" ? "btn-dark" : "btn-outline"}`}
            onClick={() => setFilterMode("all")}
          >
            All Containers ({containers.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${filterMode === "checked-out" ? "btn-dark" : "btn-outline"}`}
            onClick={() => setFilterMode("checked-out")}
          >
            Checked Out ({checkedOutItems.length})
          </button>
        </div>
      )}

      {query.trim() && (
        <section style={{ marginBottom: 28 }}>
          <div className="page-eyebrow" style={{ marginBottom: 10 }}>
            Search Results ({hits.length})
          </div>
          {hits.length === 0 ? (
            <div className="card card-pad" style={{ color: "var(--ink-muted)", fontSize: 14 }}>
              No matching items found for &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            <div className="search-hits">
              {hits.map((hit) => (
                <Link
                  key={hit.itemId}
                  to={`/containers/${hit.containerId}`}
                  className="card search-hit"
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong>{hit.itemName}</strong>
                      <span className="badge badge-muted">x{hit.quantity}</span>
                      <span className="badge badge-teal">{hit.matchReason}</span>
                      {hit.checkedOutTo && (
                        <span className="badge badge-accent">Out: {hit.checkedOutTo}</span>
                      )}
                    </div>
                    <div style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 3 }}>
                      {hit.containerName}
                      {hit.locationPath ? ` · ${hit.locationPath}` : ""}
                    </div>
                  </div>
                  {hit.labelCode && (
                    <span className="badge badge-ink">
                      <QrCode size={11} />
                      {hit.labelCode}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {loading ? (
        <div style={{ color: "var(--ink-muted)", fontSize: 14 }}>Loading containers...</div>
      ) : filterMode === "checked-out" ? (
        checkedOutItems.length === 0 ? (
          <div className="card card-pad" style={{ color: "var(--ink-muted)", fontSize: 14 }}>
            Nothing is currently checked out. Open any container to lend or check out an item.
          </div>
        ) : (
          <div className="search-hits">
            {checkedOutItems.map((it) => (
              <div key={it.itemId} className="card search-hit">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Link to={`/containers/${it.containerId}`} style={{ fontWeight: 700, color: "var(--ink)" }}>
                      {it.itemName}
                    </Link>
                    <span className="badge badge-muted">x{it.quantity}</span>
                    <span className="badge badge-accent">Out: {it.checkedOutTo}</span>
                    {it.estimatedValueCents !== null && (
                      <span className="badge badge-teal">
                        {formatUsdCompact(it.estimatedValueCents)}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 3 }}>
                    {it.containerName}
                    {it.labelCode ? ` [${it.labelCode}]` : ""}
                    {it.locationPath ? ` · ${it.locationPath}` : ""}
                    {it.checkedOutAt ? ` · Since ${it.checkedOutAt.slice(0, 10)}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => handleCheckIn(it)}
                >
                  <CheckCircle2 size={14} />
                  <span>Check In</span>
                </button>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="containers-grid">
          {containers.map((c) => (
            <Link key={c.id} to={`/containers/${c.id}`} className="card container-card">
              <div className="container-thumb">
                {c.coverThumbUrl ? (
                  <img src={c.coverThumbUrl} alt={c.name} />
                ) : (
                  <Box size={32} color="#71717a" />
                )}
              </div>
              <div className="container-body">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <strong style={{ fontSize: 16 }}>{c.name}</strong>
                  {c.labelCode && <span className="badge badge-ink">{c.labelCode}</span>}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "var(--ink-muted)", flexWrap: "wrap" }}>
                  <span>{c.itemCount} items</span>
                  <span>{c.photoCount} photos</span>
                  {c.totalValueCents > 0 && (
                    <span className="badge badge-teal">
                      {formatUsdCompact(c.totalValueCents)}
                    </span>
                  )}
                  {c.checkedOutCount > 0 && (
                    <span className="badge badge-accent">{c.checkedOutCount} out</span>
                  )}
                </div>
                {c.locationPath && (
                  <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "var(--teal)", fontWeight: 600 }}>
                    <MapPin size={13} />
                    <span>{c.locationPath}</span>
                  </div>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
