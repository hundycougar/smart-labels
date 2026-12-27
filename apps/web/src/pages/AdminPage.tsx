import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Database,
  Download,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import type { AdminReportResponse, AdminUserRow, DailyActivityPoint } from "@smartlabels/shared";
import { api } from "../lib/api";

type UserCohort = "all" | "dau" | "wau" | "mau";

const COHORT_META: Record<UserCohort, { label: string; title: string; windowMs: number | null }> = {
  all: { label: "All Registered", title: "Registered Users", windowMs: null },
  dau: { label: "DAU (24h)", title: "Active Users (Last 24 Hours)", windowMs: 1 * 86_400_000 },
  wau: { label: "WAU (7d)", title: "Active Users (Last 7 Days)", windowMs: 7 * 86_400_000 },
  mau: { label: "MAU (30d)", title: "Active Users (Last 30 Days)", windowMs: 30 * 86_400_000 },
};

const AI_COMPONENTS = new Set(["bedrock_vision", "bedrock_ask", "bedrock_embed"]);

function parseUtcMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Normalize RDS Data API timestamps like "2026-12-27 02:44:41.199" to UTC ISO
  const normalized =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed) && !/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)
      ? `${trimmed.replace(" ", "T")}Z`
      : trimmed;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function formatUserDisplayName(email: string | null, userId: string): string {
  if (!email) return userId;
  const localPart = email.split("@")[0] ?? email;
  const cleaned = localPart
    .split("+")[0]!
    .replace(/[._-]+/g, " ")
    .trim();
  if (!cleaned) return email;
  return cleaned
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function userMatchesCohort(u: AdminUserRow, cohort: UserCohort, nowMs: number): boolean {
  const winMs = COHORT_META[cohort].windowMs;
  if (winMs === null) return true;
  const lastMs = parseUtcMs(u.lastActiveAt);
  return lastMs !== null && nowMs - lastMs <= winMs;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(2)} ${units[idx]}`;
}

function formatUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "-";
  return iso.slice(0, 10);
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "Never";
  const parsedMs = parseUtcMs(iso);
  if (parsedMs === null) return iso.slice(0, 10);
  const ms = Date.now() - parsedMs;
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return iso.slice(0, 10);
}

function ActivityTrendChart({ points }: { points: DailyActivityPoint[] }) {
  const maxEvents = Math.max(1, ...points.map((p) => p.totalEvents));
  const width = 680;
  const height = 210;
  const padLeft = 36;
  const padRight = 12;
  const padTop = 16;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / Math.max(1, points.length);
  const barW = Math.max(2, Math.min(18, slotW * 0.68));
  const labelEvery = Math.max(1, Math.ceil(points.length / 8));

  const ticks = [0, 0.5, 1].map((t) => Math.round(maxEvents * t));

  return (
    <div style={{ width: "100%", overflowX: "auto" }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", minWidth: 320, height: "auto", display: "block" }}
        role="img"
        aria-label="Daily activity and AI calls trend"
      >
        {ticks.map((tick) => {
          const y = padTop + plotH - (tick / maxEvents) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#e5dfd3"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="#5e5950"
                fontFamily="IBM Plex Mono, monospace"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {points.map((pt, idx) => {
          const cx = padLeft + idx * slotW + slotW / 2;
          const totalH = (pt.totalEvents / maxEvents) * plotH;
          const aiH = (pt.aiEvents / maxEvents) * plotH;
          const x = cx - barW / 2;
          const yTotal = padTop + plotH - totalH;
          const yAi = padTop + plotH - aiH;
          return (
            <g key={pt.date}>
              <title>
                {`${pt.date}: ${pt.totalEvents} events, ${pt.aiEvents} AI calls, ${pt.activeUsers} active user(s)`}
              </title>
              {totalH > 0 && (
                <rect
                  x={x}
                  y={yTotal}
                  width={barW}
                  height={Math.max(2, totalH)}
                  rx={2}
                  fill="#275966"
                />
              )}
              {aiH > 0 && (
                <rect
                  x={x}
                  y={yAi}
                  width={barW}
                  height={Math.max(2, aiH)}
                  rx={2}
                  fill="#c34f2b"
                />
              )}
              {idx % labelEvery === 0 && (
                <text
                  x={cx}
                  y={height - 10}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#5e5950"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {pt.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div style={{ display: "flex", gap: 16, marginTop: 8, fontSize: 12, color: "var(--ink-muted)" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: "var(--teal)" }} />
          Total Events
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: "var(--accent)" }} />
          AWS AI Calls (Bedrock)
        </span>
      </div>
    </div>
  );
}

function UsersTable({
  users,
  windowDays,
}: {
  users: AdminUserRow[];
  windowDays: number;
}) {
  return (
    <div className="table-scroll">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Name / Email</th>
            <th>Status</th>
            <th>Spaces</th>
            <th>Containers</th>
            <th>Items</th>
            <th>AI Scans</th>
            <th>Events ({windowDays}d)</th>
            <th>Last Active</th>
            <th>Joined</th>
          </tr>
        </thead>
        <tbody>
          {users.length === 0 ? (
            <tr>
              <td colSpan={9} style={{ textAlign: "center", color: "var(--ink-muted)", padding: 20 }}>
                No users match this view.
              </td>
            </tr>
          ) : (
            users.map((u) => {
              const displayName = formatUserDisplayName(u.email, u.userId);
              return (
                <tr key={u.userId}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{displayName}</div>
                    <div className="mono" style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                      {u.email ? `${u.email} · ${u.userId.slice(0, 8)}` : u.userId}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        u.status === "CONFIRMED" || u.status === "ACTIVE"
                          ? "badge-teal"
                          : "badge-muted"
                      }`}
                    >
                      {u.status}
                    </span>
                  </td>
                  <td className="mono">{u.workspaceCount}</td>
                  <td className="mono">{u.containerCount}</td>
                  <td className="mono">{u.itemCount}</td>
                  <td className="mono">{u.aiScans}</td>
                  <td className="mono">{u.eventsInWindow}</td>
                  <td style={{ color: "var(--ink-muted)" }}>{formatRelativeTime(u.lastActiveAt)}</td>
                  <td className="mono" style={{ color: "var(--ink-muted)" }}>
                    {formatShortDate(u.createdAt)}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

export function AdminPage() {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [report, setReport] = useState<AdminReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [userFilter, setUserFilter] = useState("");
  const [tableCohort, setTableCohort] = useState<UserCohort>("all");
  const [modalCohort, setModalCohort] = useState<UserCohort | null>(null);
  const [modalFilter, setModalFilter] = useState("");

  const loadReport = useCallback(async (windowDays: number) => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const data = await api.getAdminReport(windowDays);
      setReport(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load admin report.";
      if (msg.toLowerCase().includes("forbidden") || msg.toLowerCase().includes("403")) {
        setForbidden(true);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(days);
  }, [days, loadReport]);

  useEffect(() => {
    if (!modalCohort) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalCohort(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalCohort]);

  const refNowMs = useMemo(
    () => (report ? (parseUtcMs(report.generatedAt) ?? Date.now()) : Date.now()),
    [report],
  );

  const cohortCounts = useMemo(() => {
    const users = report?.users ?? [];
    return {
      all: users.length,
      dau: users.filter((u) => userMatchesCohort(u, "dau", refNowMs)).length,
      wau: users.filter((u) => userMatchesCohort(u, "wau", refNowMs)).length,
      mau: users.filter((u) => userMatchesCohort(u, "mau", refNowMs)).length,
    };
  }, [report, refNowMs]);

  const filteredUsers = useMemo(() => {
    if (!report) return [];
    const q = userFilter.trim().toLowerCase();
    return report.users.filter((u) => {
      if (!userMatchesCohort(u, tableCohort, refNowMs)) return false;
      if (!q) return true;
      return (
        formatUserDisplayName(u.email, u.userId).toLowerCase().includes(q) ||
        (u.email ?? "").toLowerCase().includes(q) ||
        u.userId.toLowerCase().includes(q) ||
        u.status.toLowerCase().includes(q)
      );
    });
  }, [report, userFilter, tableCohort, refNowMs]);

  const modalUsers = useMemo(() => {
    if (!report || !modalCohort) return [];
    const q = modalFilter.trim().toLowerCase();
    return report.users.filter((u) => {
      if (!userMatchesCohort(u, modalCohort, refNowMs)) return false;
      if (!q) return true;
      return (
        formatUserDisplayName(u.email, u.userId).toLowerCase().includes(q) ||
        (u.email ?? "").toLowerCase().includes(q) ||
        u.userId.toLowerCase().includes(q) ||
        u.status.toLowerCase().includes(q)
      );
    });
  }, [report, modalCohort, modalFilter, refNowMs]);

  const openUserModal = (cohort: UserCohort) => {
    setModalFilter("");
    setModalCohort(cohort);
  };

  const maxCompEvents = useMemo(
    () => Math.max(1, ...(report?.components.map((c) => c.events) ?? [1])),
    [report],
  );

  const handleExportCsv = () => {
    if (!report) return;
    const esc = (v: unknown) => {
      let s = v === null || v === undefined ? "" : String(v);
      if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) {
        s = `'${s}`;
      }
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      `Smart Labels Admin Report,Window Days,${report.windowDays},Generated At,${report.generatedAt}`,
      "",
      "COMPONENT USAGE",
      "Component,Label,Events,Units,UniqueUsers,AvgDurationMs,Errors,LastUsedAt",
      ...report.components.map((c) =>
        [
          esc(c.component),
          esc(c.label),
          c.events,
          c.units,
          c.uniqueUsers,
          c.avgDurationMs ?? "",
          c.errors,
          esc(c.lastUsedAt ?? ""),
        ].join(","),
      ),
      "",
      "USERS",
      "UserId,Email,Status,Workspaces,Containers,Items,AiScans,EventsInWindow,LastActiveAt,CreatedAt",
      ...report.users.map((u) =>
        [
          esc(u.userId),
          esc(u.email ?? ""),
          esc(u.status),
          u.workspaceCount,
          u.containerCount,
          u.itemCount,
          u.aiScans,
          u.eventsInWindow,
          esc(u.lastActiveAt ?? ""),
          esc(u.createdAt ?? ""),
        ].join(","),
      ),
    ];

    const blob = new Blob([`${lines.join("\r\n")}\r\n`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `smart-labels-admin-report-${report.windowDays}d-${report.generatedAt.slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (forbidden) {
    return (
      <div className="card card-pad" style={{ maxWidth: 520, margin: "40px auto", textAlign: "center" }}>
        <ShieldAlert size={36} color="#842514" style={{ marginBottom: 10 }} />
        <h1 className="page-title" style={{ fontSize: 22 }}>Admin access required</h1>
        <p className="page-subtitle" style={{ margin: "8px auto 0" }}>
          This reporting page is restricted to Smart Labels administrators. Sign in with an admin
          email to view user activity and system usage metrics.
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">System Operations &amp; Telemetry</div>
          <h1 className="page-title">Admin Reporting</h1>
          <p className="page-subtitle">
            Registered users, daily/weekly/monthly active users, AWS Bedrock &amp; API usage by
            component, and Aurora + S3 storage footprint.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {([7, 30, 90] as const).map((w) => (
            <button
              key={w}
              type="button"
              className={`btn btn-sm ${days === w ? "btn-dark" : "btn-outline"}`}
              onClick={() => setDays(w)}
            >
              {w}d
            </button>
          ))}
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => void loadReport(days)}
            disabled={loading}
          >
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleExportCsv}
            disabled={!report}
          >
            <Download size={14} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {loading && !report ? (
        <div className="card card-pad" style={{ color: "var(--ink-muted)" }}>
          Loading system metrics...
        </div>
      ) : report ? (
        <>
          {/* KPI Summary */}
          <section className="kpi-grid">
            <button
              type="button"
              className="card kpi-card kpi-card-clickable"
              onClick={() => openUserModal("all")}
            >
              <div className="kpi-label">Registered Users</div>
              <div className="kpi-value">{report.summary.totalUsers}</div>
              <div className="kpi-meta">
                <span>
                  {report.summary.totalUsers > 0
                    ? `${Math.round((report.summary.mau / report.summary.totalUsers) * 100)}% active in 30d`
                    : "No users yet"}
                </span>
              </div>
              <div className="kpi-card-action">View user list &rarr;</div>
            </button>

            <div
              role="button"
              tabIndex={0}
              className="card kpi-card kpi-card-clickable"
              onClick={() => openUserModal("dau")}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openUserModal("dau");
                }
              }}
            >
              <div className="kpi-label">Active Users (DAU)</div>
              <div className="kpi-value">{report.summary.dau}</div>
              <div className="kpi-meta">
                <button
                  type="button"
                  className="badge badge-teal kpi-badge-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    openUserModal("wau");
                  }}
                >
                  WAU: {report.summary.wau}
                </button>
                <button
                  type="button"
                  className="badge badge-muted kpi-badge-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    openUserModal("mau");
                  }}
                >
                  MAU: {report.summary.mau}
                </button>
              </div>
              <div className="kpi-card-action">View active users &rarr;</div>
            </div>

            <div className="card kpi-card">
              <div className="kpi-label">Events ({report.windowDays}d)</div>
              <div className="kpi-value">{report.summary.totalEventsInWindow.toLocaleString()}</div>
              <div className="kpi-meta">
                <span className="badge badge-accent">
                  AI: {report.summary.aiEventsInWindow.toLocaleString()}
                </span>
                {report.summary.errorEventsInWindow > 0 && (
                  <span className="badge" style={{ background: "#fbeae7", color: "#842514" }}>
                    Errors: {report.summary.errorEventsInWindow}
                  </span>
                )}
              </div>
            </div>

            <div className="card kpi-card">
              <div className="kpi-label">Catalog &amp; Storage</div>
              <div className="kpi-value">{formatBytes(report.storage.totalBytes)}</div>
              <div className="kpi-meta">
                <span>{report.footprint.containers} bins</span>
                <span>{report.footprint.items} items</span>
                <span>{report.storage.totalObjects} objects</span>
              </div>
            </div>
          </section>

          {/* Daily Trend + Footprint */}
          <div className="admin-two-col">
            <section className="card card-pad">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 8 }}>
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 15 }}>
                  <Activity size={16} color="var(--teal)" />
                  Daily Activity ({report.windowDays}d)
                </strong>
                <span className="badge badge-muted">UTC</span>
              </div>
              <ActivityTrendChart points={report.dailyActivity} />
            </section>

            <section className="card card-pad">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 15 }}>
                  <Database size={16} color="var(--accent)" />
                  Infrastructure Footprint
                </strong>
              </div>
              <div className="footprint-grid">
                <div className="footprint-tile">
                  <div className="footprint-tile-label">Workspaces</div>
                  <div className="footprint-tile-val">{report.footprint.workspaces}</div>
                </div>
                <div className="footprint-tile">
                  <div className="footprint-tile-label">QR Labels</div>
                  <div className="footprint-tile-val">
                    {report.footprint.labelsClaimed} / {report.footprint.labelsTotal}
                  </div>
                </div>
                <div className="footprint-tile">
                  <div className="footprint-tile-label">AI Photos</div>
                  <div className="footprint-tile-val">
                    {report.footprint.photosCompleted} / {report.footprint.photosTotal}
                    {report.footprint.photosFailed > 0 ? (
                      <span style={{ fontSize: 12, color: "#842514", marginLeft: 6 }}>
                        ({report.footprint.photosFailed} fail)
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="footprint-tile">
                  <div className="footprint-tile-label">Checked Out</div>
                  <div className="footprint-tile-val">{report.footprint.checkedOutItems}</div>
                </div>
                <div className="footprint-tile">
                  <div className="footprint-tile-label">Insured Value</div>
                  <div className="footprint-tile-val">
                    {formatUsd(report.footprint.totalInsuredValueCents)}
                  </div>
                </div>
                <div className="footprint-tile">
                  <div className="footprint-tile-label">S3 Breakdown</div>
                  <div style={{ fontSize: 12, color: "var(--ink)", marginTop: 4, lineHeight: 1.45 }}>
                    <div>Full: {formatBytes(report.storage.photoFullBytes)}</div>
                    <div>Thumbs: {formatBytes(report.storage.photoThumbBytes)}</div>
                    <div>Temp PDF/CSV: {formatBytes(report.storage.tempExportBytes)}</div>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Component Usage Table */}
          <section className="card card-pad" style={{ marginBottom: 20 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
              <strong style={{ fontSize: 15 }}>System Usage by Component ({report.windowDays}d)</strong>
              <span className="badge badge-muted">
                Updated {formatRelativeTime(report.generatedAt)}
              </span>
            </div>
            <div className="table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Component</th>
                    <th>Requests</th>
                    <th>Units</th>
                    <th>Unique Users</th>
                    <th>Avg Latency</th>
                    <th>Errors</th>
                    <th>Last Used</th>
                  </tr>
                </thead>
                <tbody>
                  {report.components.map((c) => {
                    const isAi = AI_COMPONENTS.has(c.component);
                    const pct = Math.round((c.events / maxCompEvents) * 100);
                    return (
                      <tr key={c.component}>
                        <td>
                          <span style={{ fontWeight: 700 }}>{c.label}</span>
                          {isAi && (
                            <span className="badge badge-accent" style={{ marginLeft: 6 }}>
                              AI
                            </span>
                          )}
                          <span className="usage-bar-track" aria-hidden="true">
                            <span
                              className={`usage-bar-fill${isAi ? " ai" : ""}`}
                              style={{ width: `${c.events > 0 ? Math.max(4, pct) : 0}%` }}
                            />
                          </span>
                        </td>
                        <td className="mono">{c.events.toLocaleString()}</td>
                        <td className="mono">{c.units.toLocaleString()}</td>
                        <td className="mono">{c.uniqueUsers}</td>
                        <td className="mono">
                          {c.avgDurationMs !== null ? `${c.avgDurationMs} ms` : "-"}
                        </td>
                        <td>
                          {c.errors > 0 ? (
                            <span className="badge" style={{ background: "#fbeae7", color: "#842514" }}>
                              {c.errors}
                            </span>
                          ) : (
                            <span className="mono" style={{ color: "var(--ink-muted)" }}>0</span>
                          )}
                        </td>
                        <td style={{ color: "var(--ink-muted)" }}>
                          {formatRelativeTime(c.lastUsedAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Registered & Active Users Directory */}
          <section className="card card-pad">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 15 }}>
                  <Users size={16} color="var(--teal)" />
                  Users ({filteredUsers.length})
                </strong>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {(["all", "dau", "wau", "mau"] as const).map((cohort) => (
                    <button
                      key={cohort}
                      type="button"
                      className={`btn btn-sm ${tableCohort === cohort ? "btn-dark" : "btn-outline"}`}
                      onClick={() => setTableCohort(cohort)}
                      style={{ padding: "4px 9px", fontSize: 12 }}
                    >
                      {COHORT_META[cohort].label} ({cohortCounts[cohort]})
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ position: "relative", minWidth: 220 }}>
                <Search
                  size={15}
                  style={{
                    position: "absolute",
                    left: 10,
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--ink-muted)",
                    pointerEvents: "none",
                  }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 32, paddingTop: 6, paddingBottom: 6, fontSize: 13 }}
                  placeholder="Filter by name, email, or status..."
                  value={userFilter}
                  onChange={(e) => setUserFilter(e.target.value)}
                />
              </div>
            </div>
            <UsersTable users={filteredUsers} windowDays={report.windowDays} />
          </section>

          {modalCohort && (
            <div
              className="admin-modal-backdrop"
              onClick={() => setModalCohort(null)}
              role="dialog"
              aria-modal="true"
              aria-label={COHORT_META[modalCohort].title}
            >
              <div
                className="card card-pad admin-modal-card"
                onClick={(e) => e.stopPropagation()}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <strong style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 18 }}>
                    <Users size={18} color="var(--teal)" />
                    <span>{COHORT_META[modalCohort].title}</span>
                  </strong>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setModalCohort(null)}
                    aria-label="Close user list"
                  >
                    <X size={15} />
                  </button>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {(["all", "dau", "wau", "mau"] as const).map((cohort) => (
                      <button
                        key={cohort}
                        type="button"
                        className={`btn btn-sm ${modalCohort === cohort ? "btn-dark" : "btn-outline"}`}
                        onClick={() => setModalCohort(cohort)}
                      >
                        {COHORT_META[cohort].label} ({cohortCounts[cohort]})
                      </button>
                    ))}
                  </div>
                  <div style={{ position: "relative", minWidth: 220, flex: "0 1 260px" }}>
                    <Search
                      size={15}
                      style={{
                        position: "absolute",
                        left: 10,
                        top: "50%",
                        transform: "translateY(-50%)",
                        color: "var(--ink-muted)",
                        pointerEvents: "none",
                      }}
                    />
                    <input
                      className="input"
                      style={{ paddingLeft: 32, paddingTop: 6, paddingBottom: 6, fontSize: 13 }}
                      placeholder="Filter by name, email, or status..."
                      value={modalFilter}
                      onChange={(e) => setModalFilter(e.target.value)}
                    />
                  </div>
                </div>

                <UsersTable users={modalUsers} windowDays={report.windowDays} />
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
