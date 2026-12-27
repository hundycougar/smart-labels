import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFPage,
} from "pdf-lib";
import QRCode from "qrcode";
import {
  buildLabelUrl,
  getLabelTemplate,
  inToPt,
  type LabelTemplateId,
} from "@smartlabels/shared";

export interface LabelPdfInput {
  templateId: LabelTemplateId;
  shortCodes: string[];
  appBaseUrl: string;
  prefix?: string;
}

async function renderQrPng(url: string): Promise<Uint8Array> {
  const buf = await QRCode.toBuffer(url, {
    type: "png",
    errorCorrectionLevel: "Q",
    margin: 1,
    width: 320,
    color: {
      dark: "#141413",
      light: "#FFFFFF",
    },
  });
  return new Uint8Array(buf);
}

function drawCutGuides(page: PDFPage, x: number, y: number, w: number, h: number): void {
  const color = rgb(0.68, 0.67, 0.64);
  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    borderColor: color,
    borderWidth: 0.75,
    borderDashArray: [4, 3],
  });
}

/**
 * Generates an exact-dimension printable PDF for Avery sticker sheets or thermal rolls.
 * Runs purely in JS/TS (pdf-lib + qrcode) with zero native binary dependencies.
 */
export async function generateLabelsPdf(input: LabelPdfInput): Promise<Uint8Array> {
  const template = getLabelTemplate(input.templateId);
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Smart Labels - ${template.name}`);
  pdfDoc.setCreator("Smart Labels");

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const pageW = inToPt(template.pageWidthIn);
  const pageH = inToPt(template.pageHeightIn);
  const labelW = inToPt(template.labelWidthIn);
  const labelH = inToPt(template.labelHeightIn);
  const marginLeft = inToPt(template.marginLeftIn);
  const marginTop = inToPt(template.marginTopIn);
  const gapX = inToPt(template.gapXIn);
  const gapY = inToPt(template.gapYIn);

  const ink = rgb(0.08, 0.08, 0.07);
  const muted = rgb(0.42, 0.41, 0.38);
  const accent = rgb(0.76, 0.31, 0.17);
  const ruleColor = rgb(0.84, 0.82, 0.78);

  const qrImages = await Promise.all(
    input.shortCodes.map(async (code) => {
      const url = buildLabelUrl(input.appBaseUrl, code);
      const pngBytes = await renderQrPng(url);
      return pdfDoc.embedPng(pngBytes);
    }),
  );

  let page: PDFPage | null = null;

  for (let i = 0; i < input.shortCodes.length; i += 1) {
    const slotOnPage = i % template.labelsPerPage;
    if (slotOnPage === 0 || !page) {
      page = pdfDoc.addPage([pageW, pageH]);
    }

    const col = slotOnPage % template.columns;
    const row = Math.floor(slotOnPage / template.columns);

    const x = marginLeft + col * (labelW + gapX);
    // pdf-lib origin is bottom-left
    const topY = pageH - marginTop - row * (labelH + gapY);
    const y = topY - labelH;

    if (template.showCutGuides) {
      drawCutGuides(page, x, y, labelW, labelH);
    } else if (template.kind === "thermal") {
      page.drawRectangle({
        x: x + 4,
        y: y + 4,
        width: labelW - 8,
        height: labelH - 8,
        borderColor: ruleColor,
        borderWidth: 0.75,
      });
    }

    const qrImage = qrImages[i];
    const shortCode = input.shortCodes[i];
    if (!qrImage || !shortCode) continue;

    const pad = Math.min(labelW, labelH) * 0.08;
    const isTall = labelH >= labelW * 1.15;
    const isWide = labelW >= labelH * 1.5;
    const headerText = input.prefix ? input.prefix.toUpperCase() : "SMART LABEL";

    if (isWide) {
      // Horizontal layout: QR on left, code + optional write-in line on right
      const qrSize = Math.min(labelH - pad * 2, labelW * 0.42);
      const qrX = x + pad;
      const qrY = y + (labelH - qrSize) / 2;
      page.drawImage(qrImage, { x: qrX, y: qrY, width: qrSize, height: qrSize });

      const textX = qrX + qrSize + Math.max(8, pad * 0.9);
      const textAreaW = x + labelW - pad - textX;

      const headerSize = Math.max(5.5, Math.min(9, labelH * 0.08));
      const codeSize = Math.max(9, Math.min(18, textAreaW / 6.3, labelH * 0.16));

      // Top accent bar
      page.drawRectangle({
        x: textX,
        y: y + labelH - pad - 3,
        width: Math.min(28, textAreaW),
        height: 2.5,
        color: accent,
      });

      page.drawText(headerText, {
        x: textX,
        y: y + labelH - pad - headerSize - 8,
        size: headerSize,
        font: fontBold,
        color: muted,
        maxWidth: textAreaW,
      });

      const codeY = template.showWriteInLine
        ? y + labelH * 0.48
        : y + (labelH - codeSize) / 2 - headerSize * 0.4;

      page.drawText(shortCode, {
        x: textX,
        y: codeY,
        size: codeSize,
        font: fontBold,
        color: ink,
        maxWidth: textAreaW,
      });

      if (template.showWriteInLine) {
        const lineY = y + pad + Math.max(10, labelH * 0.14);
        page.drawLine({
          start: { x: textX, y: lineY },
          end: { x: x + labelW - pad, y: lineY },
          thickness: 0.75,
          color: ruleColor,
        });
        page.drawText("CONTENTS / ROOM", {
          x: textX,
          y: Math.max(y + 4, lineY - 8),
          size: Math.max(4.5, Math.min(6.5, labelH * 0.055)),
          font: fontRegular,
          color: muted,
        });
      }
    } else if (isTall) {
      // Tall thermal layout (e.g. 4x6): header, big centered QR, bold code, write-in area
      const headerSize = Math.min(11, labelW * 0.042);
      const headerW = fontBold.widthOfTextAtSize(headerText, headerSize);
      page.drawRectangle({
        x: x + pad,
        y: y + labelH - pad - 4,
        width: labelW - pad * 2,
        height: 3,
        color: accent,
      });
      page.drawText(headerText, {
        x: x + (labelW - headerW) / 2,
        y: y + labelH - pad - headerSize - 14,
        size: headerSize,
        font: fontBold,
        color: muted,
      });

      const qrSize = Math.min(labelW - pad * 2.4, labelH * 0.56);
      const qrX = x + (labelW - qrSize) / 2;
      const qrY = y + labelH - pad - headerSize - 26 - qrSize;
      page.drawImage(qrImage, { x: qrX, y: qrY, width: qrSize, height: qrSize });

      const codeSize = Math.min(26, labelW * 0.11);
      const codeW = fontBold.widthOfTextAtSize(shortCode, codeSize);
      const codeY = qrY - codeSize - 14;
      page.drawText(shortCode, {
        x: x + (labelW - codeW) / 2,
        y: codeY,
        size: codeSize,
        font: fontBold,
        color: ink,
      });

      const line1Y = Math.max(y + pad + 38, codeY - 36);
      const line2Y = Math.max(y + pad + 14, line1Y - 26);
      page.drawLine({
        start: { x: x + pad * 1.2, y: line1Y },
        end: { x: x + labelW - pad * 1.2, y: line1Y },
        thickness: 0.9,
        color: ruleColor,
      });
      page.drawLine({
        start: { x: x + pad * 1.2, y: line2Y },
        end: { x: x + labelW - pad * 1.2, y: line2Y },
        thickness: 0.9,
        color: ruleColor,
      });
      page.drawText("BIN NAME / LOCATION", {
        x: x + pad * 1.2,
        y: line2Y - 10,
        size: 7,
        font: fontRegular,
        color: muted,
      });
    } else {
      // Compact square layout (e.g. Avery 22806, Letter Cut Grid)
      const headerSize = Math.max(5.5, Math.min(7.5, labelH * 0.055));
      const codeSize = Math.max(8, Math.min(12, labelW * 0.088));
      const writeSpace = template.showWriteInLine ? 16 : 0;
      const qrSize = Math.min(
        labelW - pad * 2,
        labelH - pad * 2 - headerSize - codeSize - writeSpace - 10,
      );

      const qrX = x + (labelW - qrSize) / 2;
      const qrY = y + pad + codeSize + writeSpace + 6;
      page.drawImage(qrImage, { x: qrX, y: qrY, width: qrSize, height: qrSize });

      const headerW = fontBold.widthOfTextAtSize(headerText, headerSize);
      page.drawText(headerText, {
        x: x + (labelW - headerW) / 2,
        y: y + labelH - pad - headerSize,
        size: headerSize,
        font: fontBold,
        color: accent,
      });

      const codeW = fontBold.widthOfTextAtSize(shortCode, codeSize);
      page.drawText(shortCode, {
        x: x + (labelW - codeW) / 2,
        y: y + pad + writeSpace + 1,
        size: codeSize,
        font: fontBold,
        color: ink,
      });

      if (template.showWriteInLine) {
        page.drawLine({
          start: { x: x + pad, y: y + pad + 4 },
          end: { x: x + labelW - pad, y: y + pad + 4 },
          thickness: 0.65,
          color: ruleColor,
        });
      }
    }
  }

  return pdfDoc.save();
}
