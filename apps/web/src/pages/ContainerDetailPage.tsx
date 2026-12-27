import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  MapPin,
  Pencil,
  Plus,
  QrCode,
  Sparkles,
  Trash2,
  UserCheck,
} from "lucide-react";
import type {
  BBoxNorm,
  ContainerDetail,
  DraftItem,
  Item,
} from "@smartlabels/shared";
import { InteractivePhotoCanvas } from "../components/InteractivePhotoCanvas";
import { api } from "../lib/api";

function formatUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function parseDollarsToCents(raw: string): number | null {
  const clean = raw.replace(/[$,\s]/g, "");
  if (!clean) return null;
  const num = Number(clean);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function ContainerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [container, setContainer] = useState<ContainerDetail | null>(null);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Manual add / edit / pin drop state
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [pendingPin, setPendingPin] = useState<BBoxNorm | null>(null);
  const [manualName, setManualName] = useState("");
  const [manualQty, setManualQty] = useState(1);
  const [manualCategory, setManualCategory] = useState("");
  const [manualValueUsd, setManualValueUsd] = useState("");
  const [manualSerial, setManualSerial] = useState("");
  const [manualPurchaseDate, setManualPurchaseDate] = useState("");
  const [saving, setSaving] = useState(false);

  // Check out prompt state
  const [checkoutItemId, setCheckoutItemId] = useState<string | null>(null);
  const [checkoutTarget, setCheckoutTarget] = useState("");

  // AI photo scan state
  const [scanning, setScanning] = useState(false);
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [draftPhotoId, setDraftPhotoId] = useState<string | null>(null);

  const loadContainer = async (containerId: string) => {
    const res = await api.getContainer(containerId);
    setContainer(res.container);
    setActivePhotoId((prev) => prev ?? res.container.photos[0]?.id ?? null);
  };

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    loadContainer(id)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load container."))
      .finally(() => setLoading(false));
  }, [id]);

  const activePhoto = useMemo(
    () => container?.photos.find((p) => p.id === activePhotoId) ?? container?.photos[0] ?? null,
    [container, activePhotoId],
  );

  const numberedItems = useMemo(() => {
    let pin = 1;
    return (container?.items ?? []).map((it) => {
      const hasPinOnActive =
        Boolean(it.bbox) &&
        (!activePhoto || !it.sourcePhotoId || it.sourcePhotoId === activePhoto.id);
      return {
        ...it,
        pinNumber: hasPinOnActive ? pin++ : 0,
      };
    });
  }, [container, activePhoto]);

  const activePhotoItems = useMemo(
    () => numberedItems.filter((it) => it.pinNumber > 0),
    [numberedItems],
  );

  const persistItems = async (nextItems: Item[]) => {
    if (!container) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveItemsBatch(container.id, {
        mode: "replace",
        items: nextItems.map((it) => ({
          id: it.id,
          sourcePhotoId: it.sourcePhotoId,
          name: it.name,
          quantity: it.quantity,
          category: it.category,
          tags: it.tags,
          notes: it.notes,
          source: it.source,
          bbox: it.bbox,
          estimatedValueCents: it.estimatedValueCents,
          purchaseDate: it.purchaseDate,
          serialNumber: it.serialNumber,
          checkedOutTo: it.checkedOutTo,
          checkedOutAt: it.checkedOutAt,
        })),
      });
      await loadContainer(container.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save items.");
    } finally {
      setSaving(false);
    }
  };

  const handleSelectItemRow = (item: Item) => {
    setSelectedItemId(item.id);
    if (item.sourcePhotoId && item.sourcePhotoId !== activePhotoId) {
      setActivePhotoId(item.sourcePhotoId);
    }
  };

  const resetItemForm = () => {
    setEditingItemId(null);
    setManualName("");
    setManualQty(1);
    setManualCategory("");
    setManualValueUsd("");
    setManualSerial("");
    setManualPurchaseDate("");
    setPendingPin(null);
    setShowAddForm(false);
  };

  const handleOpenEditItem = (item: Item) => {
    setEditingItemId(item.id);
    setPendingPin(item.bbox);
    setManualName(item.name);
    setManualQty(item.quantity);
    setManualCategory(item.category ?? "");
    setManualValueUsd(
      item.estimatedValueCents !== null ? (item.estimatedValueCents / 100).toFixed(2) : "",
    );
    setManualSerial(item.serialNumber ?? "");
    setManualPurchaseDate(item.purchaseDate ?? "");
    setShowAddForm(true);
  };

  const handleDropManualPin = (bbox: BBoxNorm) => {
    resetItemForm();
    setPendingPin(bbox);
    setSelectedItemId(null);
    setShowAddForm(true);
  };

  const handleAddManual = async (e: FormEvent) => {
    e.preventDefault();
    if (!container || !manualName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const existing = editingItemId
        ? container.items.find((it) => it.id === editingItemId)
        : null;
      const trimmedDate = manualPurchaseDate.trim();
      if (trimmedDate && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
        setError("Purchase date must use YYYY-MM-DD format.");
        setSaving(false);
        return;
      }
      await api.saveItemsBatch(container.id, {
        mode: "upsert",
        items: [
          {
            id: existing?.id,
            sourcePhotoId: existing
              ? existing.sourcePhotoId
              : pendingPin && activePhoto
                ? activePhoto.id
                : null,
            name: manualName.trim(),
            quantity: Math.max(1, manualQty),
            category: manualCategory.trim() || null,
            tags: existing?.tags ?? [],
            notes: existing?.notes ?? null,
            source: existing?.source ?? "manual",
            bbox: existing ? existing.bbox : pendingPin,
            estimatedValueCents: parseDollarsToCents(manualValueUsd),
            serialNumber: manualSerial.trim() || null,
            purchaseDate: trimmedDate || null,
          },
        ],
      });
      resetItemForm();
      await loadContainer(container.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save item.");
    } finally {
      setSaving(false);
    }
  };

  const handleCheckoutSubmit = async (itemId: string, borrower: string | null) => {
    if (!container) return;
    setSaving(true);
    setError(null);
    try {
      await api.checkoutItem(container.id, itemId, borrower);
      setCheckoutItemId(null);
      setCheckoutTarget("");
      await loadContainer(container.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update checkout status.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!container) return;
    await persistItems(container.items.filter((it) => it.id !== itemId));
    if (selectedItemId === itemId) setSelectedItemId(null);
  };

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !container) return;
    setScanning(true);
    setError(null);
    try {
      const contentType =
        file.type === "image/png" || file.type === "image/webp" || file.type === "image/svg+xml"
          ? file.type
          : "image/jpeg";
      const upload = await api.requestPhotoUploadUrl(container.id, contentType);
      await api.uploadFileToPresignedUrl(upload.fullUploadUrl, file, contentType);
      await api.uploadFileToPresignedUrl(upload.thumbUploadUrl, file, contentType);
      const analysis = await api.analyzePhoto(container.id, upload.photoId);
      setDraftPhotoId(upload.photoId);
      setDraftItems(analysis.newItems);
      await loadContainer(container.id);
      setActivePhotoId(upload.photoId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Photo upload or AI scan failed.");
    } finally {
      setScanning(false);
      e.target.value = "";
    }
  };

  const handleCommitDrafts = async () => {
    if (!container || draftItems.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveItemsBatch(container.id, {
        mode: "upsert",
        items: draftItems.map((d) => ({
          sourcePhotoId: draftPhotoId,
          name: d.name,
          quantity: d.quantity,
          category: d.category,
          tags: d.tags,
          notes: d.notes,
          source: "ai",
          bbox: d.bbox,
        })),
      });
      setDraftItems([]);
      setDraftPhotoId(null);
      await loadContainer(container.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save scanned items.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div style={{ color: "var(--ink-muted)" }}>Loading container...</div>;
  }

  if (!container) {
    return (
      <div className="card card-pad">
        <p style={{ marginTop: 0 }}>Container not found.</p>
        <Link to="/containers" className="btn btn-outline btn-sm">
          Back to Containers
        </Link>
      </div>
    );
  }

  return (
    <div>
      <div style={{ marginBottom: 14 }}>
        <Link
          to="/containers"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 13,
            fontWeight: 600,
            color: "var(--ink-muted)",
          }}
        >
          <ArrowLeft size={14} />
          <span>All Containers</span>
        </Link>
      </div>

      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h1 className="page-title">{container.name}</h1>
            {container.labelCode && (
              <span className="badge badge-ink">
                <QrCode size={12} />
                {container.labelCode}
              </span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 6, fontSize: 13, color: "var(--ink-muted)", flexWrap: "wrap" }}>
            {container.locationPath && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--teal)", fontWeight: 600 }}>
                <MapPin size={13} />
                {container.locationPath}
              </span>
            )}
            <span>{container.items.length} items</span>
            {container.totalValueCents > 0 && (
              <span className="badge badge-teal">
                Total value: {formatUsd(container.totalValueCents)}
              </span>
            )}
            {container.checkedOutCount > 0 && (
              <span className="badge badge-accent">
                {container.checkedOutCount} checked out
              </span>
            )}
            {container.notes && <span>{container.notes}</span>}
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <label className="btn btn-dark" style={{ cursor: scanning ? "not-allowed" : "pointer" }}>
            <Camera size={15} />
            <span>{scanning ? "Scanning with Nova..." : "Add Photo & AI Scan"}</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoUpload}
              disabled={scanning}
              style={{ display: "none" }}
            />
          </label>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              setPendingPin(null);
              setShowAddForm((v) => !v);
            }}
          >
            <Plus size={15} />
            <span>Add Manually</span>
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {draftItems.length > 0 && (
        <div className="batch-result" style={{ marginTop: 0, marginBottom: 20 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14 }}>
              <Sparkles size={15} />
              AI detected {draftItems.length} new items
            </strong>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setDraftItems([])}
              >
                Discard
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleCommitDrafts}
                disabled={saving}
              >
                Save All to Container
              </button>
            </div>
          </div>
          <div className="code-chip-grid">
            {draftItems.map((d) => (
              <span key={d.tempId} className="badge badge-ink">
                {d.name} x{d.quantity}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="detail-grid">
        <section className="card card-pad">
          {activePhoto ? (
            <>
              <InteractivePhotoCanvas
                imageUrl={activePhoto.url}
                alt={container.name}
                items={activePhotoItems}
                selectedItemId={selectedItemId}
                onSelectItem={(itemId) => setSelectedItemId(itemId)}
                onDropManualPin={handleDropManualPin}
                pendingPin={pendingPin}
              />
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                  Tap a numbered pin to highlight its box, or click an empty spot to drop a manual pin.
                </span>
                {container.photos.length > 1 && (
                  <div style={{ display: "flex", gap: 6 }}>
                    {container.photos.map((p, idx) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`btn btn-sm ${p.id === activePhoto.id ? "btn-dark" : "btn-outline"}`}
                        onClick={() => setActivePhotoId(p.id)}
                      >
                        Photo {idx + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div style={{ padding: "56px 20px", textAlign: "center", color: "var(--ink-muted)" }}>
              No photos yet. Upload a photo of the open container to let AI identify and pin items.
            </div>
          )}
        </section>

        <section className="card card-pad">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
            <strong style={{ fontSize: 15 }}>Contents ({numberedItems.length})</strong>
            <span className="badge badge-accent">Interactive Pins</span>
          </div>

          {showAddForm && (
            <form
              onSubmit={handleAddManual}
              style={{
                padding: 12,
                borderRadius: 10,
                background: "var(--bg-paper)",
                border: "1px solid var(--border)",
                marginBottom: 14,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8, color: pendingPin ? "var(--teal)" : "var(--ink)" }}>
                {editingItemId
                  ? "Edit item & valuation"
                  : pendingPin
                    ? "New item pinned on photo"
                    : "Add unpinned manual item"}
              </div>
              <div className="form-grid">
                <input
                  className="input"
                  placeholder="Item name"
                  required
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                />
                <div className="form-row-2">
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={9999}
                    value={manualQty}
                    onChange={(e) => setManualQty(Math.max(1, Number(e.target.value) || 1))}
                  />
                  <input
                    className="input"
                    placeholder="Category"
                    value={manualCategory}
                    onChange={(e) => setManualCategory(e.target.value)}
                  />
                </div>
                <div className="form-row-2">
                  <input
                    className="input"
                    placeholder="Est. value USD (e.g. 149.99)"
                    inputMode="decimal"
                    value={manualValueUsd}
                    onChange={(e) => setManualValueUsd(e.target.value)}
                  />
                  <input
                    className="input mono"
                    placeholder="Serial # (optional)"
                    value={manualSerial}
                    onChange={(e) => setManualSerial(e.target.value)}
                  />
                </div>
                <input
                  className="input mono"
                  placeholder="Purchase date YYYY-MM-DD (optional)"
                  value={manualPurchaseDate}
                  onChange={(e) => setManualPurchaseDate(e.target.value)}
                />
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={resetItemForm}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                    {editingItemId ? "Save Changes" : "Add Item"}
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="item-list">
            {numberedItems.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                No items cataloged yet.
              </div>
            ) : (
              numberedItems.map((it) => (
                <div
                  key={it.id}
                  className={`item-row${selectedItemId === it.id ? " selected" : ""}`}
                  style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}
                  onClick={() => handleSelectItemRow(it)}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span className={`item-pin-num${it.pinNumber === 0 ? " unpinned" : ""}`}>
                      {it.pinNumber > 0 ? it.pinNumber : "-"}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <strong style={{ fontSize: 14 }}>{it.name}</strong>
                        <span className="badge badge-muted">x{it.quantity}</span>
                        {it.source === "manual" && (
                          <span className="badge badge-teal">manual</span>
                        )}
                        {it.estimatedValueCents !== null && (
                          <span className="badge badge-ink">
                            {formatUsd(it.estimatedValueCents)}
                          </span>
                        )}
                        {it.checkedOutTo && (
                          <span className="badge badge-accent">Out: {it.checkedOutTo}</span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>
                        {[
                          it.category,
                          it.serialNumber ? `SN: ${it.serialNumber}` : null,
                          it.purchaseDate ? `Bought ${it.purchaseDate}` : null,
                          it.notes,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 4 }}>
                      {it.checkedOutTo ? (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          title="Check item back in"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleCheckoutSubmit(it.id, null);
                          }}
                          disabled={saving}
                          style={{ padding: "5px 7px" }}
                        >
                          <CheckCircle2 size={13} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          title="Check out / lend item"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCheckoutItemId(checkoutItemId === it.id ? null : it.id);
                            setCheckoutTarget("");
                          }}
                          disabled={saving}
                          style={{ padding: "5px 7px" }}
                        >
                          <UserCheck size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        aria-label={`Edit ${it.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenEditItem(it);
                        }}
                        disabled={saving}
                        style={{ padding: "5px 7px" }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        aria-label={`Remove ${it.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteItem(it.id);
                        }}
                        disabled={saving}
                        style={{ padding: "5px 7px" }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  {checkoutItemId === it.id && (
                    <div
                      style={{ display: "flex", gap: 6, paddingLeft: 34 }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        className="input"
                        style={{ flex: 1, padding: "6px 10px", fontSize: 13 }}
                        placeholder="Lent to / moved to (e.g. Neighbor Bob)"
                        value={checkoutTarget}
                        onChange={(e) => setCheckoutTarget(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={saving || !checkoutTarget.trim()}
                        onClick={() => void handleCheckoutSubmit(it.id, checkoutTarget.trim())}
                      >
                        Check Out
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
