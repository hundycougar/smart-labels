import { describe, expect, it } from "vitest";
import {
  BBoxNormSchema,
  LABEL_TEMPLATES,
  buildLabelUrl,
  generateShortCode,
  getBBoxCenter,
  getLabelTemplate,
  normalizeShortCode,
  parseLabelCodeFromInput,
} from "../src/index.js";

describe("short codes", () => {
  it("generates Crockford Base32 XXXX-XXXX codes without I/L/O/U", () => {
    for (let i = 0; i < 50; i += 1) {
      const code = generateShortCode();
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(code).not.toMatch(/[ILOU]/);
    }
  });

  it("normalizes lowercase, missing hyphens, and visual confusions", () => {
    expect(normalizeShortCode("7k9m2p4x")).toBe("7K9M-2P4X");
    expect(normalizeShortCode("7k9m-2p4x")).toBe("7K9M-2P4X");
    expect(normalizeShortCode("io1l-abcd")).toBe("1011-ABCD");
  });

  it("rejects invalid short codes", () => {
    expect(() => normalizeShortCode("SHORT")).toThrow();
    expect(() => normalizeShortCode("1234-567!")).toThrow();
    expect(() => normalizeShortCode("ABCD-EFGU")).toThrow();
  });

  it("builds and parses canonical label URLs", () => {
    const url = buildLabelUrl("https://labels.example.com/", "7k9m2p4x");
    expect(url).toBe("https://labels.example.com/l/7K9M-2P4X");
    expect(parseLabelCodeFromInput(url)).toBe("7K9M-2P4X");
    expect(parseLabelCodeFromInput("https://labels.example.com/l/7k9m2p4x?src=cam")).toBe("7K9M-2P4X");
    expect(parseLabelCodeFromInput("7k9m 2p4x")).toBe("7K9M-2P4X");
    expect(parseLabelCodeFromInput("not-valid-code!")).toBeNull();
  });
});

describe("label templates", () => {
  it("keeps every label cell within page bounds without overlap", () => {
    const epsilon = 0.005;
    for (const tpl of LABEL_TEMPLATES) {
      expect(tpl.labelsPerPage).toBe(tpl.columns * tpl.rows);
      const totalWidth =
        tpl.marginLeftIn + tpl.columns * tpl.labelWidthIn + (tpl.columns - 1) * tpl.gapXIn;
      const totalHeight =
        tpl.marginTopIn + tpl.rows * tpl.labelHeightIn + (tpl.rows - 1) * tpl.gapYIn;

      expect(totalWidth).toBeLessThanOrEqual(tpl.pageWidthIn + epsilon);
      expect(totalHeight).toBeLessThanOrEqual(tpl.pageHeightIn + epsilon);
      expect(tpl.gapXIn).toBeGreaterThanOrEqual(0);
      expect(tpl.gapYIn).toBeGreaterThanOrEqual(0);
    }
  });

  it("looks up templates by id", () => {
    const avery5163 = getLabelTemplate("avery_5163");
    expect(avery5163.labelsPerPage).toBe(10);
    const thermal = getLabelTemplate("thermal_4x6");
    expect(thermal.kind).toBe("thermal");
  });
});

describe("bounding box schema", () => {
  it("validates normalized boxes and computes centers", () => {
    const bbox = BBoxNormSchema.parse({ x1: 100, y1: 200, x2: 500, y2: 600 });
    expect(getBBoxCenter(bbox)).toEqual({ cx: 300, cy: 400 });
  });

  it("rejects inverted or out-of-range boxes", () => {
    expect(BBoxNormSchema.safeParse({ x1: 500, y1: 200, x2: 100, y2: 600 }).success).toBe(false);
    expect(BBoxNormSchema.safeParse({ x1: -1, y1: 0, x2: 200, y2: 200 }).success).toBe(false);
    expect(BBoxNormSchema.safeParse({ x1: 0, y1: 0, x2: 1001, y2: 200 }).success).toBe(false);
  });
});
