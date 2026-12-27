import { PDFDocument, StandardFonts, rgb, type PDFImage, type PDFPage } from "pdf-lib";
import type { Item } from "@smartlabels/shared";

export interface ExportContainerEntry {
  id: string;
  name: string;
  labelCode: string | null;
  locationPath: string | null;
  notes: string | null;
  coverThumbS3Key: string | null;
  items: Item[];
}

export interface InventoryExportBundle {
  workspaceName: string;
  generatedAt: string;
  containers: ExportContainerEntry[];
}

function sanitizePdfText(value: string): string {
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Neutralize spreadsheet formula injection on non-numeric strings
  if (typeof value !== "number" && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function computeBundleTotals(bundle: InventoryExportBundle): {
  containerCount: number;
  itemCount: number;
  checkedOutCount: number;
  totalValueCents: number;
} {
  let itemCount = 0;
  let checkedOutCount = 0;
  let totalValueCents = 0;
  for (const c of bundle.containers) {
    itemCount += c.items.length;
    for (const it of c.items) {
      if (it.checkedOutTo) checkedOutCount += 1;
      totalValueCents += it.estimatedValueCents ?? 0;
    }
  }
  return {
    containerCount: bundle.containers.length,
    itemCount,
    checkedOutCount,
    totalValueCents,
  };
}

export function generateInventoryCsv(bundle: InventoryExportBundle): Uint8Array {
  const header = [
    "Container",
    "LabelCode",
    "Location",
    "ItemName",
    "Quantity",
    "Category",
    "EstimatedValueUSD",
    "PurchaseDate",
    "SerialNumber",
    "CheckedOutTo",
    "Notes",
  ].join(",");

  const rows: string[] = [header];
  for (const c of bundle.containers) {
    if (c.items.length === 0) {
      rows.push(
        [
          csvEscape(c.name),
          csvEscape(c.labelCode),
          csvEscape(c.locationPath),
          csvEscape(""),
          csvEscape(""),
          csvEscape(""),
          csvEscape(""),
          csvEscape(""),
          csvEscape(""),
          csvEscape(""),
          csvEscape(c.notes),
        ].join(","),
      );
      continue;
    }

    for (const it of c.items) {
      const valueUsd =
        it.estimatedValueCents !== null ? (it.estimatedValueCents / 100).toFixed(2) : "";
      rows.push(
        [
          csvEscape(c.name),
          csvEscape(c.labelCode),
          csvEscape(c.locationPath),
          csvEscape(it.name),
          csvEscape(it.quantity),
          csvEscape(it.category),
          csvEscape(valueUsd),
          csvEscape(it.purchaseDate),
          csvEscape(it.serialNumber),
          csvEscape(it.checkedOutTo),
          csvEscape(it.notes),
        ].join(","),
      );
    }
  }

  return new TextEncoder().encode(`${rows.join("\r\n")}\r\n`);
}

function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function truncateText(text: string, maxLen: number): string {
  const clean = sanitizePdfText(text);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3))}...`;
}

export async function generateInventoryPdf(
  bundle: InventoryExportBundle,
  fetchThumbBytes?: (s3Key: string) => Promise<Uint8Array | null>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Smart Labels Insurance Report - ${sanitizePdfText(bundle.workspaceName)}`);
  doc.setCreator("Smart Labels");

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);

  const pageW = 612; // US Letter width (pt)
  const pageH = 792; // US Letter height (pt)
  const marginX = 42;
  const contentW = pageW - marginX * 2;
  const bottomLimit = 66;

  const ink = rgb(0.1, 0.09, 0.08);
  const muted = rgb(0.42, 0.4, 0.36);
  const accent = rgb(0.76, 0.31, 0.17);
  const teal = rgb(0.18, 0.39, 0.46);
  const border = rgb(0.84, 0.81, 0.76);
  const panelBg = rgb(0.96, 0.95, 0.92);

  const totals = computeBundleTotals(bundle);
  const generatedLabel = sanitizePdfText(bundle.generatedAt.slice(0, 10));

  const pages: PDFPage[] = [];
  const addPage = (): PDFPage => {
    const p = doc.addPage([pageW, pageH]);
    pages.push(p);
    return p;
  };

  let page = addPage();
  let y = pageH - 46;

  // Report Header
  page.drawRectangle({ x: marginX, y: y - 4, width: 42, height: 4, color: accent });
  y -= 26;
  page.drawText("HOME INVENTORY & INSURANCE VALUATION REPORT", {
    x: marginX,
    y,
    size: 16,
    font: fontBold,
    color: ink,
  });
  y -= 18;
  page.drawText(
    `Space: ${truncateText(bundle.workspaceName, 48)}   |   Generated: ${generatedLabel}`,
    { x: marginX, y, size: 10, font: fontRegular, color: muted },
  );
  y -= 24;

  // Summary Box
  const boxH = 58;
  page.drawRectangle({
    x: marginX,
    y: y - boxH,
    width: contentW,
    height: boxH,
    color: panelBg,
    borderColor: border,
    borderWidth: 1,
  });

  const statCols = [
    { label: "CONTAINERS", value: String(totals.containerCount) },
    { label: "TOTAL ITEMS", value: String(totals.itemCount) },
    { label: "CHECKED OUT", value: String(totals.checkedOutCount) },
    { label: "TOTAL INSURED VALUE", value: formatUsd(totals.totalValueCents) },
  ];
  const statW = contentW / statCols.length;
  statCols.forEach((stat, idx) => {
    const sx = marginX + idx * statW + 14;
    page.drawText(stat.label, {
      x: sx,
      y: y - 19,
      size: 7.5,
      font: fontBold,
      color: muted,
    });
    page.drawText(stat.value, {
      x: sx,
      y: y - 40,
      size: idx === 3 ? 14 : 15,
      font: fontBold,
      color: idx === 3 ? accent : ink,
    });
  });

  y -= boxH + 26;

  const ensureSpace = (needed: number) => {
    if (y - needed < bottomLimit) {
      page = addPage();
      y = pageH - 48;
    }
  };

  if (bundle.containers.length === 0) {
    page.drawText("No containers recorded in this workspace yet.", {
      x: marginX,
      y,
      size: 11,
      font: fontRegular,
      color: muted,
    });
  }

  for (const container of bundle.containers) {
    const containerTotal = container.items.reduce(
      (sum, it) => sum + (it.estimatedValueCents ?? 0),
      0,
    );

    let embeddedImg: PDFImage | null = null;
    if (container.coverThumbS3Key && fetchThumbBytes) {
      try {
        const bytes = await fetchThumbBytes(container.coverThumbS3Key);
        if (bytes && bytes.length > 0) {
          if (isJpegBytes(bytes)) {
            embeddedImg = await doc.embedJpg(bytes);
          } else if (isPngBytes(bytes)) {
            embeddedImg = await doc.embedPng(bytes);
          }
        }
      } catch {
        embeddedImg = null;
      }
    }

    const headerHeight = embeddedImg ? 56 : 42;
    ensureSpace(headerHeight + 36);

    // Container section header band
    page.drawRectangle({
      x: marginX,
      y: y - headerHeight,
      width: contentW,
      height: headerHeight,
      color: rgb(0.98, 0.97, 0.95),
      borderColor: border,
      borderWidth: 0.75,
    });

    let textX = marginX + 12;
    if (embeddedImg) {
      const boxSize = 42;
      const scale = Math.min(boxSize / embeddedImg.width, boxSize / embeddedImg.height);
      const drawW = embeddedImg.width * scale;
      const drawH = embeddedImg.height * scale;
      page.drawImage(embeddedImg, {
        x: marginX + 8 + (boxSize - drawW) / 2,
        y: y - headerHeight + 7 + (boxSize - drawH) / 2,
        width: drawW,
        height: drawH,
      });
      textX = marginX + 60;
    }

    page.drawText(truncateText(container.name, 46), {
      x: textX,
      y: y - 19,
      size: 12.5,
      font: fontBold,
      color: ink,
    });

    const metaParts: string[] = [];
    if (container.labelCode) metaParts.push(`Code: ${container.labelCode}`);
    if (container.locationPath) metaParts.push(`Location: ${container.locationPath}`);
    metaParts.push(`${container.items.length} items`);
    page.drawText(truncateText(metaParts.join("   |   "), 76), {
      x: textX,
      y: y - 35,
      size: 8.5,
      font: fontRegular,
      color: teal,
    });

    const subText = formatUsd(containerTotal);
    const subWidth = fontBold.widthOfTextAtSize(subText, 11);
    page.drawText(subText, {
      x: marginX + contentW - 12 - subWidth,
      y: y - 24,
      size: 11,
      font: fontBold,
      color: containerTotal > 0 ? ink : muted,
    });

    y -= headerHeight + 6;

    // Table column headers
    const colItem = marginX + 8;
    const colQty = marginX + 240;
    const colSerial = marginX + 278;
    const colStatus = marginX + 388;
    const colValRight = marginX + contentW - 8;

    page.drawText("ITEM", { x: colItem, y: y - 10, size: 7.5, font: fontBold, color: muted });
    page.drawText("QTY", { x: colQty, y: y - 10, size: 7.5, font: fontBold, color: muted });
    page.drawText("SERIAL / PURCHASED", {
      x: colSerial,
      y: y - 10,
      size: 7.5,
      font: fontBold,
      color: muted,
    });
    page.drawText("STATUS", { x: colStatus, y: y - 10, size: 7.5, font: fontBold, color: muted });
    const valHeader = "VALUE";
    page.drawText(valHeader, {
      x: colValRight - fontBold.widthOfTextAtSize(valHeader, 7.5),
      y: y - 10,
      size: 7.5,
      font: fontBold,
      color: muted,
    });
    y -= 15;
    page.drawLine({
      start: { x: marginX, y },
      end: { x: marginX + contentW, y },
      thickness: 0.5,
      color: border,
    });

    if (container.items.length === 0) {
      y -= 16;
      page.drawText("No items cataloged in this container.", {
        x: colItem,
        y,
        size: 9,
        font: fontRegular,
        color: muted,
      });
      y -= 16;
    } else {
      for (const it of container.items) {
        ensureSpace(20);
        y -= 15;
        page.drawText(truncateText(it.name, 38), {
          x: colItem,
          y,
          size: 9,
          font: fontRegular,
          color: ink,
        });
        page.drawText(`x${it.quantity}`, {
          x: colQty,
          y,
          size: 9,
          font: fontRegular,
          color: ink,
        });
        const serialMeta = [it.serialNumber, it.purchaseDate].filter(Boolean).join(" / ") || "-";
        page.drawText(truncateText(serialMeta, 22), {
          x: colSerial,
          y,
          size: 8.2,
          font: fontRegular,
          color: muted,
        });
        const statusText = it.checkedOutTo ? `Out: ${it.checkedOutTo}` : "Stored";
        page.drawText(truncateText(statusText, 18), {
          x: colStatus,
          y,
          size: 8.2,
          font: it.checkedOutTo ? fontBold : fontRegular,
          color: it.checkedOutTo ? accent : teal,
        });
        const valText =
          it.estimatedValueCents !== null ? formatUsd(it.estimatedValueCents) : "-";
        const vw = fontRegular.widthOfTextAtSize(valText, 9);
        page.drawText(valText, {
          x: colValRight - vw,
          y,
          size: 9,
          font: it.estimatedValueCents !== null ? fontBold : fontRegular,
          color: it.estimatedValueCents !== null ? ink : muted,
        });

        y -= 5;
        page.drawLine({
          start: { x: marginX, y },
          end: { x: marginX + contentW, y },
          thickness: 0.35,
          color: rgb(0.9, 0.88, 0.84),
        });
      }
      y -= 16;
    }
  }

  // Page numbers & disclaimer footer
  const pageCount = pages.length;
  const disclaimer =
    "DISCLAIMER: Item lists, quantities, and valuations are user-provided or AI-assisted estimates for organization only, not certified appraisals.";
  const disclaimerWidth = fontRegular.widthOfTextAtSize(disclaimer, 6.75);
  pages.forEach((p, idx) => {
    p.drawText(disclaimer, {
      x: (pageW - disclaimerWidth) / 2,
      y: 36,
      size: 6.75,
      font: fontRegular,
      color: muted,
    });
    const footer = `Smart Labels Home Inventory Report   |   Page ${idx + 1} of ${pageCount}`;
    const fw = fontRegular.widthOfTextAtSize(footer, 8);
    p.drawText(footer, {
      x: (pageW - fw) / 2,
      y: 22,
      size: 8,
      font: fontRegular,
      color: muted,
    });
  });

  return doc.save();
}
