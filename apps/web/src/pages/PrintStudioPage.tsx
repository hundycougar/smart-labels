import { useMemo, useState } from "react";
import { Download, Printer, Sparkles } from "lucide-react";
import {
  LABEL_TEMPLATES,
  type CreateLabelBatchResponse,
  type LabelTemplateId,
  type LabelTemplateKind,
} from "@smartlabels/shared";
import { LabelPreviewSvg } from "../components/LabelPreviewSvg";
import { api } from "../lib/api";

export function PrintStudioPage() {
  const [kind, setKind] = useState<LabelTemplateKind>("sheet");
  const [templateId, setTemplateId] = useState<LabelTemplateId>("avery_5163");
  const [count, setCount] = useState<number>(10);
  const [prefix, setPrefix] = useState<string>("GARAGE");
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateLabelBatchResponse | null>(null);

  const visibleTemplates = useMemo(
    () => LABEL_TEMPLATES.filter((t) => t.kind === kind),
    [kind],
  );

  const activeTemplate = useMemo(
    () => LABEL_TEMPLATES.find((t) => t.id === templateId) ?? LABEL_TEMPLATES[0]!,
    [templateId],
  );

  const handleKindChange = (nextKind: LabelTemplateKind) => {
    setKind(nextKind);
    const first = LABEL_TEMPLATES.find((t) => t.kind === nextKind);
    if (first) {
      setTemplateId(first.id);
      setCount(nextKind === "sheet" ? first.labelsPerPage : 4);
    }
  };

  const handleGenerate = async () => {
    setIsGenerating(true);
    setError(null);
    try {
      const response = await api.createLabelBatch({
        templateId: activeTemplate.id,
        count,
        prefix: prefix.trim() || undefined,
      });
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate PDF batch.");
    } finally {
      setIsGenerating(false);
    }
  };

  const pageCount = Math.ceil(count / activeTemplate.labelsPerPage);

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Desktop Print Studio</div>
          <h1 className="page-title">Print Smart Labels</h1>
          <p className="page-subtitle">
            Generate millimeter-accurate PDF batches for Avery sticker sheets or thermal label
            rolls. Stick them on containers now and claim each QR code from your Android phone as
            you pack.
          </p>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="studio-grid">
        <section className="card card-pad">
          <div className="segment-control" role="tablist" aria-label="Label media type">
            <button
              type="button"
              role="tab"
              aria-selected={kind === "sheet"}
              className={`segment-btn${kind === "sheet" ? " active" : ""}`}
              onClick={() => handleKindChange("sheet")}
            >
              Sticker Sheets
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={kind === "thermal"}
              className={`segment-btn${kind === "thermal" ? " active" : ""}`}
              onClick={() => handleKindChange("thermal")}
            >
              Thermal Rolls
            </button>
          </div>

          <div className="template-list">
            {visibleTemplates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className={`template-option${tpl.id === activeTemplate.id ? " active" : ""}`}
                onClick={() => {
                  setTemplateId(tpl.id);
                  setCount(tpl.kind === "sheet" ? tpl.labelsPerPage : 4);
                }}
              >
                <div className="template-option-title">
                  <span>{tpl.name}</span>
                  <span className="badge badge-muted">
                    {tpl.labelsPerPage}/pg
                  </span>
                </div>
                <div className="template-option-desc">{tpl.description}</div>
              </button>
            ))}
          </div>

          <div className="form-grid">
            <div className="form-row-2">
              <div>
                <label className="label-field" htmlFor="label-count">
                  Label Count
                </label>
                <input
                  id="label-count"
                  className="input"
                  type="number"
                  min={1}
                  max={60}
                  value={count}
                  onChange={(e) => setCount(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                />
              </div>
              <div>
                <label className="label-field" htmlFor="label-prefix">
                  Header Text
                </label>
                <input
                  id="label-prefix"
                  className="input"
                  maxLength={24}
                  placeholder="SMART LABEL"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                />
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary"
              onClick={handleGenerate}
              disabled={isGenerating}
            >
              <Printer size={16} />
              <span>
                {isGenerating
                  ? "Generating PDF..."
                  : `Generate ${count} Labels (${pageCount} ${pageCount === 1 ? "page" : "pages"})`}
              </span>
            </button>
          </div>

          {result && (
            <div className="batch-result">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <strong style={{ fontSize: 14 }}>
                  Batch ready ({result.labels.length} unclaimed stickers)
                </strong>
                <a
                  href={result.pdfUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-dark btn-sm"
                >
                  <Download size={14} />
                  <span>Open PDF</span>
                </a>
              </div>
              <div className="code-chip-grid">
                {result.labels.slice(0, 12).map((lbl) => (
                  <span key={lbl.id} className="badge badge-ink">
                    {lbl.shortCode}
                  </span>
                ))}
                {result.labels.length > 12 && (
                  <span className="badge badge-muted">+{result.labels.length - 12} more</span>
                )}
              </div>
            </div>
          )}
        </section>

        <section className="blueprint-stage">
          <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", maxWidth: 480, justifyContent: "space-between" }}>
            <span className="badge badge-ink">{activeTemplate.name}</span>
            <span className="badge badge-accent">
              <Sparkles size={12} />
              {activeTemplate.pageWidthIn}&quot; x {activeTemplate.pageHeightIn}&quot; exact scale
            </span>
          </div>
          <LabelPreviewSvg template={activeTemplate} count={count} prefix={prefix} />
          <p style={{ margin: 0, fontSize: 12, color: "var(--ink-muted)", textAlign: "center" }}>
            Print at 100% scale (Actual Size). QR error correction level Q handles garage scuffs
            and curved totes.
          </p>
        </section>
      </div>
    </div>
  );
}
