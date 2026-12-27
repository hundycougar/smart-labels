import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { inToPt } from "@smartlabels/shared";
import { generateLabelsPdf } from "../src/services/pdf.js";

describe("PDF label generation", () => {
  it("generates a valid multi-page Avery 5163 PDF with exact US Letter dimensions", async () => {
    const codes = Array.from({ length: 12 }, (_, i) => `7K9M-2P${String(i).padStart(2, "0")}`);
    const bytes = await generateLabelsPdf({
      templateId: "avery_5163",
      shortCodes: codes,
      appBaseUrl: "https://labels.example.com",
      prefix: "Garage",
    });

    const header = new TextDecoder().decode(bytes.slice(0, 5));
    expect(header).toBe("%PDF-");

    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    const page0 = doc.getPage(0);
    expect(page0.getWidth()).toBeCloseTo(inToPt(8.5), 1);
    expect(page0.getHeight()).toBeCloseTo(inToPt(11), 1);
  });

  it("generates one page per label for Thermal 4x6 rolls", async () => {
    const bytes = await generateLabelsPdf({
      templateId: "thermal_4x6",
      shortCodes: ["ABCD-1234", "EFGH-5678", "JKLM-9012"],
      appBaseUrl: "https://labels.example.com",
    });

    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(3);
    const page0 = doc.getPage(0);
    expect(page0.getWidth()).toBeCloseTo(inToPt(4), 1);
    expect(page0.getHeight()).toBeCloseTo(inToPt(6), 1);
  });
});
