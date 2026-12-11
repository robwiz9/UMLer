/**
 * Typst page presets and diagram-to-page fitting.
 *
 * Scene coordinates and Typst lengths are both points. The serializer never
 * uses CSS pixels; the browser camera zoom is deliberately not part of this
 * module.
 */

export type PagePreset = "a4-portrait" | "a4-landscape" | "custom";
export type PageUnit = "mm" | "pt";
export type ExportAlign = "left" | "center" | "right";
export type ExportScope = "diagram" | "selection";
export type ExportRotation = 0 | 90 | 180 | 270;
/** Output language of the code export: Typst/CeTZ or LaTeX/TikZ. */
export type ExportLanguage = "typst" | "tikz";

/** ISO A4 in Typst points (210mm × 297mm). */
export const A4_WIDTH_PT = 595.2756;
export const A4_HEIGHT_PT = 841.8898;

export const PAGE_PRESET_LABELS: Record<PagePreset, string> = {
  "a4-portrait": "A4 vertical",
  "a4-landscape": "A4 horizontal",
  custom: "Custom",
};

/**
 * Margins are entered in the same unit as the custom page size. They describe
 * the host document's page margins, not a page the exporter writes itself.
 */
export interface PageMargins {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface PageSpec {
  readonly preset: PagePreset;
  /** Custom width/height are entered by the user in `unit`. */
  readonly customWidth: number;
  readonly customHeight: number;
  readonly unit: PageUnit;
  readonly margins: PageMargins;
}

export interface PageSize {
  readonly widthPt: number;
  readonly heightPt: number;
}

export const ZERO_MARGINS: PageMargins = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

export const normalizeRotation = (value?: number): ExportRotation => {
  if (value === 90 || value === 180 || value === 270) return value;
  return 0;
};

export const DEFAULT_PAGE: PageSpec = {
  preset: "a4-portrait",
  customWidth: 210,
  customHeight: 297,
  unit: "mm",
  margins: {...ZERO_MARGINS, left: 25, right: 25},
};

/** Supports older persisted settings that predate the margin fields. */
export const normalizePageSpec = (spec?: Partial<PageSpec>): PageSpec => ({
  preset: spec?.preset ?? DEFAULT_PAGE.preset,
  customWidth: spec?.customWidth ?? DEFAULT_PAGE.customWidth,
  customHeight: spec?.customHeight ?? DEFAULT_PAGE.customHeight,
  unit: spec?.unit ?? DEFAULT_PAGE.unit,
  margins: {
    ...ZERO_MARGINS,
    ...(spec?.margins ?? {}),
  },
});

export const MM_TO_PT = 72 / 25.4;

export const unitToPt = (value: number, unit: PageUnit): number =>
  unit === "mm" ? value * MM_TO_PT : value;

export const ptToUnit = (value: number, unit: PageUnit): number =>
  unit === "mm" ? value / MM_TO_PT : value;

/** A4 dimensions are exact constants so the generated page never drifts. */
export const pageSize = (spec: PageSpec): PageSize => {
  if (spec.preset === "a4-portrait") {
    return { widthPt: A4_WIDTH_PT, heightPt: A4_HEIGHT_PT };
  }
  if (spec.preset === "a4-landscape") {
    return { widthPt: A4_HEIGHT_PT, heightPt: A4_WIDTH_PT };
  }
  const widthPt = Math.max(1, unitToPt(spec.customWidth, spec.unit));
  const heightPt = Math.max(1, unitToPt(spec.customHeight, spec.unit));
  return { widthPt, heightPt };
};

export interface PageMarginsPt {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export const pageMarginsPt = (spec: PageSpec): PageMarginsPt => ({
  top: unitToPt(spec.margins.top, spec.unit),
  right: unitToPt(spec.margins.right, spec.unit),
  bottom: unitToPt(spec.margins.bottom, spec.unit),
  left: unitToPt(spec.margins.left, spec.unit),
});

/** Room reserved below the canvas for a one-line figure caption. */
export const CAPTION_RESERVE_PT = 22;

export interface FitResult {
  /** Multiplier applied to every scene coordinate, font size and stroke width. */
  readonly scale: number;
  /** Largest scale the page allows; may exceed 1 on a very large page. */
  readonly fitLimit: number;
  /** The user's requested document zoom. */
  readonly requested: number;
  /** True when the requested zoom had to be reduced to fit the page. */
  readonly fitReduced: boolean;
  readonly diagramWidthPt: number;
  readonly diagramHeightPt: number;
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  /** Available page area after reserving the caption band. */
  readonly availableWidthPt: number;
  readonly availableHeightPt: number;
}

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * The diagram keeps its natural size at 100% even on a huge page: it is never
 * stretched merely because the page is larger. A user zoom above 100% is an
 * explicit request to enlarge, so it is honoured until the page limit.
 */
export const fitDiagramToPage = (
  naturalWidthPt: number,
  naturalHeightPt: number,
  page: PageSize,
  requestedZoom: number,
  hasCaption: boolean,
  margins: PageMargins = ZERO_MARGINS,
): FitResult => {
  const width = Math.max(0.01, naturalWidthPt);
  const height = Math.max(0.01, naturalHeightPt);
  const requested = clamp(Number.isFinite(requestedZoom) ? requestedZoom : 1, 0.05, 4);
  const reserve = hasCaption ? CAPTION_RESERVE_PT : 0;
  // The snippet is pasted into the host's content area, so the page margins
  // are unavailable space for fitting. Supporting per-side margins matters for
  // asymmetric documents (e.g. a wide binding margin).
  const availableWidthPt = Math.max(1, page.widthPt - margins.left - margins.right);
  const availableHeightPt = Math.max(
    1,
    page.heightPt - margins.top - margins.bottom - reserve,
  );
  const fitLimit = Math.min(
    availableWidthPt / width,
    availableHeightPt / height,
  );
  // Extremely small custom pages may need a factor below 5%; the only hard
  // lower bound is a positive canvas (CeTZ rejects zero-sized content).
  const scale = Math.max(0.001, Math.min(requested, fitLimit));
  return {
    scale,
    fitLimit,
    requested,
    fitReduced: scale + 1e-6 < requested,
    diagramWidthPt: width * scale,
    diagramHeightPt: height * scale,
    pageWidthPt: page.widthPt,
    pageHeightPt: page.heightPt,
    availableWidthPt,
    availableHeightPt,
  };
};

/** A frame around the diagram canvas. The figure caption stays outside it. */
export interface BorderSettings {
  readonly enabled: boolean;
  readonly color: string;
  /** Stroke width in scene points. */
  readonly width: number;
  /** Gap from the diagram content to the inside edge of the border. */
  readonly padding: number;
}

export const DEFAULT_BORDER: BorderSettings = {
  enabled: false,
  color: "#111111",
  width: 0.75,
  padding: 6,
};

export interface ExportSettings {
  readonly page: PageSpec;
  readonly zoom: number;
  readonly scope: ExportScope;
  readonly align: ExportAlign;
  /** Clockwise rotation of the diagram canvas; the caption stays upright. */
  readonly rotation?: ExportRotation;
  readonly border: BorderSettings;
  /** Output language of the code export. */
  readonly language: ExportLanguage;
  /**
   * Caption text. `undefined` means "use the scene name"; an empty or
   * whitespace-only string deliberately means "no label".
   */
  readonly label?: string;
  readonly diagramId: string;
  readonly resourceFolder: string;
  /** Omit reference point nodes from the generated Typst code. */
  readonly excludeReferencePoints: boolean;
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  page: DEFAULT_PAGE,
  zoom: 1,
  scope: "diagram",
  align: "center",
  rotation: 0,
  border: DEFAULT_BORDER,
  language: "typst",
  diagramId: "",
  resourceFolder: "assets",
  excludeReferencePoints: false,
};

/** Supports older persisted settings that predate the border fields. */
export const normalizeBorder = (border?: Partial<BorderSettings>): BorderSettings => ({
  ...DEFAULT_BORDER,
  ...(border ?? {}),
});

export interface ExportSettingsPatch {
  readonly page?: Partial<PageSpec>;
  readonly zoom?: number;
  readonly scope?: ExportScope;
  readonly align?: ExportAlign;
  readonly rotation?: ExportRotation;
  readonly border?: Partial<BorderSettings>;
  readonly language?: ExportLanguage;
  readonly label?: string;
  readonly diagramId?: string;
  readonly resourceFolder?: string;
  readonly excludeReferencePoints?: boolean;
}

export const mergeExportSettings = (
  base: ExportSettings,
  patch: ExportSettingsPatch,
): ExportSettings => ({
  ...base,
  ...patch,
  rotation: normalizeRotation(patch.rotation ?? base.rotation),
  page: {
    ...base.page,
    ...patch.page,
    margins: {
      ...base.page.margins,
      ...(patch.page?.margins ?? {}),
    },
  },
  border: {
    ...base.border,
    ...(patch.border ?? {}),
  },
});

/** Normalizes settings loaded from a project file or legacy storage. */
export const normalizeExportSettings = (
  value?: Partial<ExportSettings>,
  fallback: ExportSettings = DEFAULT_EXPORT_SETTINGS,
): ExportSettings => {
  const zoom =
    typeof value?.zoom === "number" && Number.isFinite(value.zoom)
      ? clamp(value.zoom, 0.05, 4)
      : fallback.zoom;
  const pageValue = value?.page;
  const marginsValue =
    pageValue !== null && typeof pageValue === "object" ? pageValue.margins : undefined;
  const borderValue = value?.border;
  return {
    page: normalizePageSpec(
      pageValue !== null && typeof pageValue === "object"
        ? {
            ...fallback.page,
            ...pageValue,
            margins:
              marginsValue !== null && typeof marginsValue === "object"
                ? { ...fallback.page.margins, ...marginsValue }
                : fallback.page.margins,
          }
        : fallback.page,
    ),
    zoom,
    scope: value?.scope === "selection" ? "selection" : "diagram",
    align:
      value?.align === "left" || value?.align === "right"
        ? value.align
        : fallback.align,
    rotation: normalizeRotation(value?.rotation ?? fallback.rotation),
    border:
      borderValue !== null && typeof borderValue === "object"
        ? normalizeBorder(borderValue)
        : normalizeBorder(fallback.border),
    language:
      value?.language === "tikz" ? "tikz" : fallback.language === "tikz" ? "tikz" : "typst",
    ...(typeof value?.label === "string"
      ? { label: value.label }
      : fallback.label !== undefined
        ? { label: fallback.label }
        : {}),
    diagramId:
      typeof value?.diagramId === "string" ? value.diagramId : fallback.diagramId,
    resourceFolder:
      typeof value?.resourceFolder === "string"
        ? value.resourceFolder
        : fallback.resourceFolder,
    excludeReferencePoints:
      typeof value?.excludeReferencePoints === "boolean"
        ? value.excludeReferencePoints
        : fallback.excludeReferencePoints,
  };
};

/**
 * Whitelisted settings that may enter a project file. Selection-scoped
 * exports are intentionally normalized to the whole diagram: the selection
 * itself is transient and must not become part of the saved project. The
 * explicit field list also keeps filesystem handles and other local state out.
 */
export const persistableExportSettings = (
  settings: ExportSettings,
): ExportSettings => {
  const normalized = normalizeExportSettings(settings, settings);
  return {
    page: normalized.page,
    zoom: normalized.zoom,
    scope: "diagram",
    align: normalized.align,
    rotation: normalized.rotation,
    border: normalized.border,
    language: normalized.language,
    ...(normalized.label !== undefined ? { label: normalized.label } : {}),
    diagramId: normalized.diagramId,
    resourceFolder: normalized.resourceFolder,
    excludeReferencePoints: normalized.excludeReferencePoints,
  };
};

/**
 * Typst labels accept a conservative ASCII subset. The editor prefixes the
 * generated label with `fig-` when the user has not already done so, which
 * keeps a bare scene title from producing a confusing reference name.
 */
export const toDiagramLabel = (value: string): string => {
  const stem = value
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  const safe = stem.length > 0 ? stem : "diagram";
  return safe.startsWith("fig-") ? safe : `fig-${safe}`;
};

export const defaultDiagramId = (title: string): string => toDiagramLabel(title);

/** Resource folders are emitted as a Typst path; keep them relative. */
export const normalizeResourceFolder = (value: string): string =>
  value
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\/{2,}/g, "/");
