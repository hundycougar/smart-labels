export const POINTS_PER_INCH = 72;

export type LabelTemplateKind = "sheet" | "thermal";

export type LabelTemplateId =
  | "avery_5163"
  | "avery_5160"
  | "avery_22806"
  | "letter_grid_12"
  | "thermal_4x6"
  | "thermal_3x2"
  | "thermal_2_25x1_25"
  | "thermal_2x1";

export interface LabelTemplate {
  id: LabelTemplateId;
  name: string;
  description: string;
  kind: LabelTemplateKind;
  pageWidthIn: number;
  pageHeightIn: number;
  labelWidthIn: number;
  labelHeightIn: number;
  columns: number;
  rows: number;
  labelsPerPage: number;
  marginLeftIn: number;
  marginTopIn: number;
  gapXIn: number;
  gapYIn: number;
  cornerRadiusIn: number;
  showCutGuides: boolean;
  showWriteInLine: boolean;
}

export function inToPt(inches: number): number {
  return inches * POINTS_PER_INCH;
}

export const LABEL_TEMPLATES: readonly LabelTemplate[] = [
  {
    id: "avery_5163",
    name: "Avery 5163",
    description: '2" x 4" Shipping Labels (10 per US Letter sheet)',
    kind: "sheet",
    pageWidthIn: 8.5,
    pageHeightIn: 11,
    labelWidthIn: 4,
    labelHeightIn: 2,
    columns: 2,
    rows: 5,
    labelsPerPage: 10,
    marginLeftIn: 0.15625,
    marginTopIn: 0.5,
    gapXIn: 0.1875,
    gapYIn: 0,
    cornerRadiusIn: 0.12,
    showCutGuides: false,
    showWriteInLine: true,
  },
  {
    id: "avery_5160",
    name: "Avery 5160",
    description: '1" x 2.625" Address Labels (30 per US Letter sheet)',
    kind: "sheet",
    pageWidthIn: 8.5,
    pageHeightIn: 11,
    labelWidthIn: 2.625,
    labelHeightIn: 1,
    columns: 3,
    rows: 10,
    labelsPerPage: 30,
    marginLeftIn: 0.1875,
    marginTopIn: 0.5,
    gapXIn: 0.125,
    gapYIn: 0,
    cornerRadiusIn: 0.08,
    showCutGuides: false,
    showWriteInLine: false,
  },
  {
    id: "avery_22806",
    name: "Avery 22806",
    description: '2" x 2" Square Labels (12 per US Letter sheet)',
    kind: "sheet",
    pageWidthIn: 8.5,
    pageHeightIn: 11,
    labelWidthIn: 2,
    labelHeightIn: 2,
    columns: 3,
    rows: 4,
    labelsPerPage: 12,
    marginLeftIn: 0.75,
    marginTopIn: 0.75,
    gapXIn: 0.5,
    gapYIn: 0.5,
    cornerRadiusIn: 0.1,
    showCutGuides: false,
    showWriteInLine: false,
  },
  {
    id: "letter_grid_12",
    name: "Letter Cut Grid",
    description: '2.25" x 2.25" Plain Paper Grid with dashed cut marks (12/sheet)',
    kind: "sheet",
    pageWidthIn: 8.5,
    pageHeightIn: 11,
    labelWidthIn: 2.25,
    labelHeightIn: 2.25,
    columns: 3,
    rows: 4,
    labelsPerPage: 12,
    marginLeftIn: 0.625,
    marginTopIn: 0.75,
    gapXIn: 0.25,
    gapYIn: 0.1667,
    cornerRadiusIn: 0,
    showCutGuides: true,
    showWriteInLine: true,
  },
  {
    id: "thermal_4x6",
    name: 'Thermal 4" x 6"',
    description: "Standard shipping roll label (1 per page)",
    kind: "thermal",
    pageWidthIn: 4,
    pageHeightIn: 6,
    labelWidthIn: 4,
    labelHeightIn: 6,
    columns: 1,
    rows: 1,
    labelsPerPage: 1,
    marginLeftIn: 0,
    marginTopIn: 0,
    gapXIn: 0,
    gapYIn: 0,
    cornerRadiusIn: 0,
    showCutGuides: false,
    showWriteInLine: true,
  },
  {
    id: "thermal_3x2",
    name: 'Thermal 3" x 2"',
    description: "Medium storage tote roll label (1 per page)",
    kind: "thermal",
    pageWidthIn: 3,
    pageHeightIn: 2,
    labelWidthIn: 3,
    labelHeightIn: 2,
    columns: 1,
    rows: 1,
    labelsPerPage: 1,
    marginLeftIn: 0,
    marginTopIn: 0,
    gapXIn: 0,
    gapYIn: 0,
    cornerRadiusIn: 0,
    showCutGuides: false,
    showWriteInLine: true,
  },
  {
    id: "thermal_2_25x1_25",
    name: 'Thermal 2.25" x 1.25"',
    description: "Compact barcode roll label (1 per page)",
    kind: "thermal",
    pageWidthIn: 2.25,
    pageHeightIn: 1.25,
    labelWidthIn: 2.25,
    labelHeightIn: 1.25,
    columns: 1,
    rows: 1,
    labelsPerPage: 1,
    marginLeftIn: 0,
    marginTopIn: 0,
    gapXIn: 0,
    gapYIn: 0,
    cornerRadiusIn: 0,
    showCutGuides: false,
    showWriteInLine: false,
  },
  {
    id: "thermal_2x1",
    name: 'Thermal 2" x 1"',
    description: "Small bin / drawer roll label (1 per page)",
    kind: "thermal",
    pageWidthIn: 2,
    pageHeightIn: 1,
    labelWidthIn: 2,
    labelHeightIn: 1,
    columns: 1,
    rows: 1,
    labelsPerPage: 1,
    marginLeftIn: 0,
    marginTopIn: 0,
    gapXIn: 0,
    gapYIn: 0,
    cornerRadiusIn: 0,
    showCutGuides: false,
    showWriteInLine: false,
  },
];

const TEMPLATE_MAP = new Map<LabelTemplateId, LabelTemplate>(
  LABEL_TEMPLATES.map((t) => [t.id, t]),
);

export function getLabelTemplate(id: LabelTemplateId): LabelTemplate {
  const tpl = TEMPLATE_MAP.get(id);
  if (!tpl) {
    throw new Error(`Unknown label template: ${id}`);
  }
  return tpl;
}
