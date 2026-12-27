import type { LabelTemplate } from "@smartlabels/shared";

interface LabelPreviewSvgProps {
  template: LabelTemplate;
  count: number;
  prefix?: string;
}

export function LabelPreviewSvg({ template, count, prefix }: LabelPreviewSvgProps) {
  const scale = 100;
  const pageW = template.pageWidthIn * scale;
  const pageH = template.pageHeightIn * scale;
  const labelW = template.labelWidthIn * scale;
  const labelH = template.labelHeightIn * scale;
  const marginL = template.marginLeftIn * scale;
  const marginT = template.marginTopIn * scale;
  const gapX = template.gapXIn * scale;
  const gapY = template.gapYIn * scale;

  const visibleCount = Math.min(count, template.labelsPerPage);
  const header = (prefix?.trim() || "SMART LABEL").toUpperCase();

  return (
    <svg
      className="paper-preview"
      viewBox={`0 0 ${pageW} ${pageH}`}
      role="img"
      aria-label={`Preview of ${template.name} layout`}
    >
      <rect x={0} y={0} width={pageW} height={pageH} fill="#ffffff" />
      {Array.from({ length: template.labelsPerPage }).map((_, idx) => {
        const col = idx % template.columns;
        const row = Math.floor(idx / template.columns);
        const x = marginL + col * (labelW + gapX);
        const y = marginT + row * (labelH + gapY);
        const active = idx < visibleCount;
        const sampleCode = `7K9M-${String(1000 + idx).slice(-4)}`;
        const pad = Math.min(labelW, labelH) * 0.09;
        const isWide = labelW >= labelH * 1.5;

        const qrSize = isWide
          ? Math.min(labelH - pad * 2, labelW * 0.36)
          : Math.min(labelW - pad * 2, labelH * 0.54);
        const qrX = isWide ? x + pad : x + (labelW - qrSize) / 2;
        const qrY = isWide ? y + (labelH - qrSize) / 2 : y + pad + Math.min(18, labelH * 0.09);

        return (
          <g key={idx} opacity={active ? 1 : 0.25}>
            <rect
              x={x}
              y={y}
              width={labelW}
              height={labelH}
              rx={template.cornerRadiusIn * scale}
              fill={active ? "#ffffff" : "#f8fafc"}
              stroke={template.showCutGuides ? "#a1a1aa" : "#d4d4d8"}
              strokeWidth={template.showCutGuides ? 1.5 : 1.2}
              strokeDasharray={template.showCutGuides ? "6 4" : undefined}
            />
            {active && (
              <>
                {/* Stylized QR finder preview */}
                <rect
                  x={qrX}
                  y={qrY}
                  width={qrSize}
                  height={qrSize}
                  fill="#ffffff"
                  stroke="#e4e4e7"
                  strokeWidth={1}
                />
                <rect
                  x={qrX + qrSize * 0.08}
                  y={qrY + qrSize * 0.08}
                  width={qrSize * 0.28}
                  height={qrSize * 0.28}
                  fill="none"
                  stroke="#111827"
                  strokeWidth={Math.max(1.6, qrSize * 0.055)}
                />
                <rect
                  x={qrX + qrSize * 0.64}
                  y={qrY + qrSize * 0.08}
                  width={qrSize * 0.28}
                  height={qrSize * 0.28}
                  fill="none"
                  stroke="#111827"
                  strokeWidth={Math.max(1.6, qrSize * 0.055)}
                />
                <rect
                  x={qrX + qrSize * 0.08}
                  y={qrY + qrSize * 0.64}
                  width={qrSize * 0.28}
                  height={qrSize * 0.28}
                  fill="none"
                  stroke="#111827"
                  strokeWidth={Math.max(1.6, qrSize * 0.055)}
                />
                <rect
                  x={qrX + qrSize * 0.44}
                  y={qrY + qrSize * 0.44}
                  width={qrSize * 0.14}
                  height={qrSize * 0.14}
                  fill="#111827"
                />
                <rect
                  x={qrX + qrSize * 0.66}
                  y={qrY + qrSize * 0.62}
                  width={qrSize * 0.14}
                  height={qrSize * 0.14}
                  fill="#15803d"
                />

                {isWide ? (
                  <>
                    <rect
                      x={qrX + qrSize + pad}
                      y={y + pad + 4}
                      width={Math.min(36, labelW * 0.16)}
                      height={3.5}
                      fill="#15803d"
                    />
                    <text
                      x={qrX + qrSize + pad}
                      y={y + pad + Math.max(16, labelH * 0.18)}
                      fontSize={Math.max(7, Math.min(13, labelH * 0.095))}
                      fontFamily="IBM Plex Mono, monospace"
                      fontWeight={600}
                      fill="#52525b"
                    >
                      {header}
                    </text>
                    <text
                      x={qrX + qrSize + pad}
                      y={y + labelH * 0.56}
                      fontSize={Math.max(11, Math.min(24, labelH * 0.19))}
                      fontFamily="IBM Plex Mono, monospace"
                      fontWeight={700}
                      fill="#111827"
                    >
                      {sampleCode}
                    </text>
                    {template.showWriteInLine && (
                      <line
                        x1={qrX + qrSize + pad}
                        y1={y + labelH - pad - 10}
                        x2={x + labelW - pad}
                        y2={y + labelH - pad - 10}
                        stroke="#d4d4d8"
                        strokeWidth={1.2}
                      />
                    )}
                  </>
                ) : (
                  <>
                    <text
                      x={x + labelW / 2}
                      y={y + pad + Math.min(12, labelH * 0.06)}
                      textAnchor="middle"
                      fontSize={Math.max(7, Math.min(14, labelW * 0.055))}
                      fontFamily="IBM Plex Mono, monospace"
                      fontWeight={700}
                      fill="#15803d"
                    >
                      {header}
                    </text>
                    <text
                      x={x + labelW / 2}
                      y={qrY + qrSize + Math.max(14, labelH * 0.08)}
                      textAnchor="middle"
                      fontSize={Math.max(10, Math.min(28, labelW * 0.105))}
                      fontFamily="IBM Plex Mono, monospace"
                      fontWeight={700}
                      fill="#111827"
                    >
                      {sampleCode}
                    </text>
                    {template.showWriteInLine && (
                      <line
                        x1={x + pad * 1.4}
                        y1={y + labelH - pad * 1.1}
                        x2={x + labelW - pad * 1.4}
                        y2={y + labelH - pad * 1.1}
                        stroke="#d4d4d8"
                        strokeWidth={1.4}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}
