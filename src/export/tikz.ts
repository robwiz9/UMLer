/**
 * TikZ / LaTeX serializer.
 *
 * This is a parallel to `cetz.ts`: it consumes the same committed scene, Phase 1
 * layout snapshot and export settings, and emits a pasteable `figure` snippet
 * for LaTeX documents. It shares the language-agnostic pipeline (selection,
 * page fit, origin normalisation, y-down -> y-up flip, image references and
 * mark vocabulary) with the CeTZ serializer through `serialize-common.ts`, so
 * both outputs agree on every coordinate and glyph.
 *
 * The emitted snippet is deliberately preamble-free: `\usepackage` may only
 * appear before `\begin{document}`, so the host document owns the package
 * loading. Only `\definecolor` (legal in the body) and the `figure`/`tikzpicture`
 * body are emitted here.
 */

import type {
  CircuitComponentLayout,
  CircuitJunctionLayout,
  EdgeLabelLayout,
  EdgeLayout,
  LayoutSnapshot,
  NodeLayout,
  ShapeNodeLayout,
  TableNodeLayout,
  TextMeasurement,
} from "../model/layout.ts";
import type { CircuitPrimitive } from "../model/circuit.ts";
import type {
  FillStyle,
  ShapeNodeStyle,
  StrokeStyle,
  TextStyle,
  Theme,
} from "../model/styles.ts";
import { MONO_FONT } from "../model/styles.ts";
import type { EndpointMarker } from "../model/markers.ts";
import type {
  CircuitComponentNode,
  CircuitJunctionNode,
  CommentNode,
  ImageAsset,
  ImageNode,
  LifelineNode,
  RelationAttributeNode,
  SceneNode,
  TableNode,
} from "../model/nodes.ts";
import type { SceneEdge } from "../model/edges.ts";
import type { SceneDocument } from "../model/scene.ts";
import { expandRect, normalize, sub, type Point, type Rect } from "../model/geometry.ts";
import type { PageSize } from "./page.ts";
import {
  defaultDiagramId,
  fitDiagramToPage,
  normalizeResourceFolder,
  normalizeRotation,
  pageMarginsPt,
  pageSize,
  toDiagramLabel,
  type ExportSettings,
  type FitResult,
} from "./page.ts";
import {
  resolveExportSelection,
  type ExportSelection,
} from "./selection.ts";
import {
  effectiveMarkers,
  imageReferences,
  markSize,
  markSymbolFor,
  num,
  projectorFor,
  round,
  type ImageReference,
  type Projector,
} from "./serialize-common.ts";

export interface TikzExportStats {
  readonly nodes: number;
  readonly edges: number;
  readonly labels: number;
  readonly marks: number;
  readonly lines: number;
}

export interface TikzExportResult {
  /** The `\begin{figure}…\end{figure}` snippet, meant to be `\input` into a document. */
  readonly code: string;
  readonly selection: ExportSelection;
  readonly fit: FitResult;
  readonly page: PageSize;
  /** Natural canvas size including the export border, when enabled. */
  readonly canvasWidthPt: number;
  readonly canvasHeightPt: number;
  readonly label: string;
  readonly caption: string;
  readonly warnings: readonly string[];
  readonly images: readonly ImageReference[];
  readonly stats: TikzExportStats;
}

export interface SerializeTikzOptions {
  readonly scene: SceneDocument;
  readonly layout: LayoutSnapshot;
  readonly settings: ExportSettings;
  readonly selectedNodeIds: readonly string[];
  readonly selectedEdgeId?: string | null;
  /** Project-level asset records. */
  readonly assets?: Readonly<Record<string, ImageAsset>>;
}

const INDENT = "  ";

class Writer {
  readonly lines: string[] = [];

  push(level: number, text = ""): void {
    this.lines.push(level === 0 ? text : `${INDENT.repeat(level)}${text}`);
  }

  blank(): void {
    this.lines.push("");
  }

  toString(): string {
    return this.lines.join("\n");
  }
}

/* ------------------------------------------------------------------------- */
/* Colors                                                                    */
/* ------------------------------------------------------------------------- */

class ColorBank {
  readonly definitions: string[] = [];
  private readonly byHex = new Map<string, string>();
  private readonly prefix: string;
  private nextIndex = 0;

  constructor(prefix: string) {
    this.prefix = prefix;
  }

  /** Registers a 6-digit hex color and returns its unique command name. */
  define(hex: string): string {
    const key = hex.toLowerCase();
    const existing = this.byHex.get(key);
    if (existing !== undefined) return existing;
    const name = `${this.prefix}${this.nextIndex}`;
    this.nextIndex += 1;
    this.byHex.set(key, name);
    this.definitions.push(`\\definecolor{${name}}{HTML}{${key}}`);
    return name;
  }
}

type ResolvedColor =
  | { readonly kind: "none" }
  | { readonly kind: "color"; readonly name: string; readonly opacity?: number };

const parseHex = (color: string): { rgb: string; alpha?: number } | null => {
  const trimmed = color.trim();
  if (!trimmed.startsWith("#")) return null;
  let digits = trimmed.slice(1);
  if (digits.length === 3 || digits.length === 4) {
    digits = digits
      .split("")
      .map((digit) => `${digit}${digit}`)
      .join("");
  }
  if (!/^[0-9a-fA-F]+$/.test(digits)) return null;
  if (digits.length === 6) return { rgb: digits };
  if (digits.length === 8) {
    return {
      rgb: digits.slice(0, 6),
      alpha: Math.round((Number.parseInt(digits.slice(6, 8), 16) / 255) * 1000) / 1000,
    };
  }
  return null;
};

const resolveColor = (
  color: string | null | undefined,
  opacity: number | undefined,
  bank: ColorBank,
): ResolvedColor => {
  if (color === null || color === undefined || color === "none" || color === "transparent") {
    return { kind: "none" };
  }
  const trimmed = color.trim();
  const hex = parseHex(trimmed);
  const alpha =
    opacity !== undefined && opacity < 0.999 ? opacity : undefined;
  if (hex !== null) {
    const name = bank.define(hex.rgb);
    return { kind: "color", name, opacity: hex.alpha ?? alpha };
  }
  // Named xcolor color (red, black, white, …) or a Typst name passed through.
  return { kind: "color", name: trimmed, opacity: alpha };
};

/* ------------------------------------------------------------------------- */
/* Text                                                                      */
/* ------------------------------------------------------------------------- */

/** Math error the text would raise in an OT1 document if left as a raw glyph. */
const MATH_SYMBOLS: Record<string, string> = {
  "<": "<",
  ">": ">",
  "|": "|",
  "±": "\\pm",
  "×": "\\times",
  "÷": "\\div",
  "−": "-",
  "µ": "\\mu",
  "μ": "\\mu",
  "Ω": "\\Omega",
  "ω": "\\omega",
  "α": "\\alpha",
  "β": "\\beta",
  "γ": "\\gamma",
  "δ": "\\delta",
  "θ": "\\theta",
  "λ": "\\lambda",
  "π": "\\pi",
  "σ": "\\sigma",
  "φ": "\\phi",
  "≤": "\\leq",
  "≥": "\\geq",
  "≠": "\\neq",
  "≈": "\\approx",
  "∞": "\\infty",
  "→": "\\rightarrow",
  "←": "\\leftarrow",
  "↑": "\\uparrow",
  "↓": "\\downarrow",
  "∑": "\\sum",
  "√": "\\surd",
};

const latexEscape = (value: string): string =>
  value.replace(/[\\#$%&_{}~^«»<>=|±×÷−µμΩωαβγδθλπσφ≤≥≠≈∞→←↑↓∑√]/g, (character) => {
    switch (character) {
      case "\\":
        return "\\textbackslash{}";
      case "#":
        return "\\#";
      case "$":
        return "\\$";
      case "%":
        return "\\%";
      case "&":
        return "\\&";
      case "_":
        return "\\_";
      case "{":
        return "\\{";
      case "}":
        return "\\}";
      case "~":
        return "\\textasciitilde{}";
      case "^":
        return "\\textasciicircum{}";
      // Guillemets are T1 symbols. \UseTextSymbol selects the T1 glyph even in
      // an OT1 document (no error, and real « » when a T1 font is available).
      case "«":
        return "\\UseTextSymbol{T1}{\\guillemotleft}";
      case "»":
        return "\\UseTextSymbol{T1}{\\guillemotright}";
      default: {
        // `<`, `>` and `|` are wrong glyphs in OT1 (`¡`, `¿`, `—`) and several
        // symbols are not set up at all; math mode renders all of them
        // correctly in any text encoding.
        const math = MATH_SYMBOLS[character];
        return math === undefined ? character : `\\ensuremath{${math}}`;
      }
    }
  });

/**
 * Body text is Latin Modern by default (LaTeX's Computer Modern). The page-fit
 * scale is applied to the size just like the geometry, matching the CeTZ
 * serializer; otherwise text overflows boxes shrunk by the fit.
 */
const fontExpr = (style: TextStyle, scale: number): string => {
  const size = style.fontSize * scale;
  const parts = [`\\fontsize{${num(size)}pt}{${num(size * 1.2)}pt}\\selectfont`];
  if (style.fontFamily === MONO_FONT) parts.push("\\ttfamily");
  if (style.weight >= 600) parts.push("\\bfseries");
  if (style.italic === true) parts.push("\\itshape");
  return parts.join("");
};

const latexTextBody = (measurement: TextMeasurement): string => {
  const { text, segments } = measurement;
  if (
    segments === undefined ||
    !segments.some((segment) => segment.script !== "normal" || segment.italic !== undefined)
  ) {
    return latexEscape(text);
  }
  let body = "";
  for (const segment of segments) {
    let content = latexEscape(segment.text);
    if (segment.italic === true) content = `\\textit{${content}}`;
    else if (segment.italic === false) content = `\\textup{${content}}`;
    if (segment.script === "sub") body += `\\textsubscript{${content}}`;
    else if (segment.script === "super") body += `\\textsuperscript{${content}}`;
    else body += content;
  }
  return body;
};

/** LaTeX `\label`/`\ref` keys accept a conservative ASCII subset. */
const latexReferenceLabel = (value: string): string => {
  const safe = value
    .trim()
    .replace(/[^A-Za-z0-9_.:-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return safe.length > 0 ? safe : "ref";
};

const anchorName = (anchor: "center" | "west" | "east" | "north-west"): string =>
  anchor === "north-west" ? "north west" : anchor;

const capName = (cap: "butt" | "round" | "square"): string =>
  cap === "square" ? "rect" : cap;

/* ------------------------------------------------------------------------- */
/* Style option builders                                                     */
/* ------------------------------------------------------------------------- */

interface Ctx {
  readonly p: Projector;
  readonly scale: number;
  readonly bank: ColorBank;
}

const fillOpts = (fill: FillStyle | null | undefined, bank: ColorBank): string => {
  if (
    fill === null ||
    fill === undefined ||
    fill.color === null ||
    fill.color === "none" ||
    fill.color === "transparent"
  ) {
    return "fill=none";
  }
  const resolved = resolveColor(fill.color, fill.opacity, bank);
  if (resolved.kind === "none") return "fill=none";
  const parts = [`fill=${resolved.name}`];
  if (resolved.opacity !== undefined) parts.push(`fill opacity=${num(resolved.opacity)}`);
  return parts.join(", ");
};

const strokeOpts = (stroke: StrokeStyle | null | undefined, scale: number, bank: ColorBank): string => {
  const parts: string[] = [];
  if (stroke === null || stroke === undefined || stroke.width <= 0) {
    parts.push("draw=none");
    return parts.join(", ");
  }
  const resolved = resolveColor(stroke.color, stroke.opacity, bank);
  if (resolved.kind === "none") {
    parts.push("draw=none");
  } else {
    parts.push(`draw=${resolved.name}`);
    if (resolved.opacity !== undefined) parts.push(`draw opacity=${num(resolved.opacity)}`);
  }
  parts.push(`line width=${num(stroke.width * scale)}pt`);
  if (stroke.dashPattern !== undefined && stroke.dashPattern.length > 0) {
    parts.push(
      `dash pattern=${stroke.dashPattern
        .map((value, index) => `${index % 2 === 0 ? "on" : "off"} ${num(value * scale)}pt`)
        .join(" ")}`,
    );
  } else if (stroke.pattern === "dashed") {
    parts.push("dash pattern=on 6pt off 4pt");
  } else if (stroke.pattern === "dotted") {
    parts.push("dash pattern=on 2pt off 3pt");
  }
  if (stroke.lineCap !== undefined) parts.push(`line cap=${capName(stroke.lineCap)}`);
  if (stroke.lineJoin !== undefined) parts.push(`line join=${stroke.lineJoin}`);
  return parts.join(", ");
};

/* ------------------------------------------------------------------------- */
/* Primitive emitters                                                        */
/* ------------------------------------------------------------------------- */

const tikzRect = (
  w: Writer,
  level: number,
  ctx: Ctx,
  rect: Rect,
  fill: FillStyle | null | undefined,
  stroke: StrokeStyle | null | undefined,
  radius?: number,
): void => {
  const corners = ctx.p.rect(rect);
  const opts = [fillOpts(fill, ctx.bank), strokeOpts(stroke, ctx.scale, ctx.bank)];
  if (radius !== undefined && radius > 0) opts.push(`rounded corners=${num(radius * ctx.scale)}pt`);
  w.push(level, `\\draw[${opts.join(", ")}] ${corners.a} rectangle ${corners.b};`);
};

const tikzLine = (
  w: Writer,
  level: number,
  ctx: Ctx,
  points: readonly Point[],
  stroke: StrokeStyle | null,
  options: { readonly close?: boolean; readonly fill?: FillStyle | null } = {},
): void => {
  if (points.length < 2) return;
  const coords = points.map((point) => ctx.p.point(point)).join(" -- ");
  const opts: string[] = [];
  if (options.fill !== undefined) opts.push(fillOpts(options.fill, ctx.bank));
  opts.push(strokeOpts(stroke, ctx.scale, ctx.bank));
  const tail = options.close === true ? " -- cycle" : "";
  w.push(level, `\\draw[${opts.join(", ")}] ${coords}${tail};`);
};

const tikzCircle = (
  w: Writer,
  level: number,
  ctx: Ctx,
  center: Point,
  radius: number | readonly [number, number],
  fill: FillStyle | null,
  stroke: StrokeStyle | null,
): void => {
  const opts = [fillOpts(fill, ctx.bank), strokeOpts(stroke, ctx.scale, ctx.bank)];
  const c = ctx.p.point(center);
  if (typeof radius === "number") {
    w.push(level, `\\draw[${opts.join(", ")}] ${c} circle (${num(radius * ctx.scale)});`);
  } else {
    w.push(
      level,
      `\\draw[${opts.join(", ")}] ${c} ellipse (${num(radius[0] * ctx.scale)} and ${num(radius[1] * ctx.scale)});`,
    );
  }
};

const tikzBezier = (
  w: Writer,
  level: number,
  ctx: Ctx,
  start: Point,
  c1: Point,
  c2: Point,
  end: Point,
  stroke: StrokeStyle | null,
  fill?: FillStyle | null,
): void => {
  const opts: string[] = [];
  if (fill !== undefined) opts.push(fillOpts(fill, ctx.bank));
  opts.push(strokeOpts(stroke, ctx.scale, ctx.bank));
  w.push(
    level,
    `\\draw[${opts.join(", ")}] ${ctx.p.point(start)} .. controls ${ctx.p.point(c1)} and ${ctx.p.point(c2)} .. ${ctx.p.point(end)};`,
  );
};

const tikzText = (
  w: Writer,
  level: number,
  ctx: Ctx,
  measurement: TextMeasurement | undefined,
  at: string,
  anchor: "center" | "west" | "east" | "north-west",
  maxWidth?: number,
): void => {
  if (measurement === undefined || measurement.text.length === 0) return;
  const style = measurement.style;
  const opts = [`anchor=${anchorName(anchor)}`, `font=${fontExpr(style, ctx.scale)}`];
  const resolved = resolveColor(style.color, undefined, ctx.bank);
  if (resolved.kind !== "none") opts.push(`text=${resolved.name}`);
  const body = latexTextBody(measurement);
  // Font packages disagree on advance widths (and LaTeX uses optically sized
  // faces), so text is measured again by TeX and scaled down only when it would
  // exceed the space the layout reserved for it.
  const content =
    maxWidth === undefined
      ? body
      : `\\umlerfit{${num(maxWidth)}pt}{${body}}`;
  w.push(level, `\\node[${opts.join(", ")}] at ${at} {${content}};`);
};

/* ------------------------------------------------------------------------- */
/* Endpoint markers                                                          */
/* ------------------------------------------------------------------------- */

const drawTikzMark = (
  w: Writer,
  level: number,
  ctx: Ctx,
  marker: EndpointMarker,
  tip: Point,
  forward: Point,
  stroke: StrokeStyle,
  usedMarks: Set<string>,
): void => {
  const symbol = markSymbolFor(marker);
  if (symbol === null) return;
  usedMarks.add(symbol);
  const markerScale = "scale" in marker && marker.scale !== undefined ? marker.scale : 1;
  const [length, width] = markSize(symbol);
  const l = length * markerScale * ctx.scale;
  const wid = width * markerScale * ctx.scale;
  // The picture is y-up while `forward` comes from the y-down model, so the
  // projected direction is (forward.x, -forward.y).
  const angle = (Math.atan2(-forward.y, forward.x) * 180) / Math.PI;
  const resolved = resolveColor(stroke.color, stroke.opacity, ctx.bank);
  const color = resolved.kind === "none" ? "black" : resolved.name;
  const drawBase = `draw=${color}, line width=${num(stroke.width * ctx.scale)}pt`;
  const pt = (x: number, y: number): string => `(${num(x)}, ${num(y)})`;

  w.push(level, `\\begin{scope}[shift={${ctx.p.point(tip)}}, rotate=${num(angle)}]`);
  const inner = level + 1;
  switch (symbol) {
    case "uml-hollow-triangle":
      w.push(inner, `\\draw[${drawBase}, fill=white] ${pt(0, 0)} -- ${pt(l, -wid / 2)} -- ${pt(l, wid / 2)} -- cycle;`);
      break;
    case "uml-hollow-diamond":
      w.push(inner, `\\draw[${drawBase}, fill=white] ${pt(0, 0)} -- ${pt(l / 2, wid / 2)} -- ${pt(l, 0)} -- ${pt(l / 2, -wid / 2)} -- cycle;`);
      break;
    case "uml-filled-diamond":
      w.push(inner, `\\draw[${drawBase}, fill=${color}] ${pt(0, 0)} -- ${pt(l / 2, wid / 2)} -- ${pt(l, 0)} -- ${pt(l / 2, -wid / 2)} -- cycle;`);
      break;
    case "uml-open-arrow":
      w.push(inner, `\\draw[${drawBase}] ${pt(0, 0)} -- ${pt(l, wid / 2)};`);
      w.push(inner, `\\draw[${drawBase}] ${pt(0, 0)} -- ${pt(l, -wid / 2)};`);
      break;
    case "generic-filled-arrow":
      w.push(inner, `\\draw[${drawBase}, fill=${color}] ${pt(0, 0)} -- ${pt(l, -wid / 2)} -- ${pt(l, wid / 2)} -- cycle;`);
      break;
    case "er-one":
      w.push(inner, `\\draw[${drawBase}] ${pt(l / 3, -wid / 2)} -- ${pt(l / 3, wid / 2)};`);
      break;
    case "er-many":
      w.push(inner, `\\draw[${drawBase}] ${pt(l, 0)} -- ${pt(0, wid / 2)};`);
      w.push(inner, `\\draw[${drawBase}] ${pt(l, 0)} -- ${pt(0, 0)};`);
      w.push(inner, `\\draw[${drawBase}] ${pt(l, 0)} -- ${pt(0, -wid / 2)};`);
      break;
    case "er-zero-one":
      w.push(inner, `\\draw[${drawBase}, fill=white] ${pt((l * 5) / 12, 0)} circle (${num(wid * 0.34)});`);
      w.push(inner, `\\draw[${drawBase}] ${pt((l * 13) / 12, -wid / 2)} -- ${pt((l * 13) / 12, wid / 2)};`);
      break;
    case "er-one-many":
      w.push(inner, `\\draw[${drawBase}] ${pt(l, 0)} -- ${pt(0, wid / 2)};`);
      w.push(inner, `\\draw[${drawBase}] ${pt(l, 0)} -- ${pt(0, 0)};`);
      w.push(inner, `\\draw[${drawBase}] ${pt(l, 0)} -- ${pt(0, -wid / 2)};`);
      w.push(inner, `\\draw[${drawBase}] ${pt((l * 4) / 3, -wid / 2)} -- ${pt((l * 4) / 3, wid / 2)};`);
      break;
    case "er-zero-many":
      w.push(inner, `\\draw[${drawBase}] ${pt(l, 0)} -- ${pt(0, wid / 2)};`);
      w.push(inner, `\\draw[${drawBase}] ${pt(l, 0)} -- ${pt(0, 0)};`);
      w.push(inner, `\\draw[${drawBase}] ${pt(l, 0)} -- ${pt(0, -wid / 2)};`);
      w.push(inner, `\\draw[${drawBase}, fill=white] ${pt((l * 4) / 3, 0)} circle (${num(wid * 0.34)});`);
      break;
  }
  w.push(level, `\\end{scope}`);
};

/* ------------------------------------------------------------------------- */
/* Nodes                                                                     */
/* ------------------------------------------------------------------------- */

type ShapeSceneNode = Exclude<
  SceneNode,
  TableNode | RelationAttributeNode | ImageNode | LifelineNode | CommentNode
>;

const drawReferencePoint = (
  w: Writer,
  level: number,
  ctx: Ctx,
  node: Extract<ShapeSceneNode, { kind: "referencePoint" }>,
  layout: ShapeNodeLayout,
): void => {
  const frame = layout.frame;
  const center = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
  const radius = Math.min(frame.width, frame.height) / 2;
  const label = latexReferenceLabel(node.referenceId);
  const variant = node.referenceVariant ?? "td";
  const stroke = node.style.stroke;
  const dashed = `${strokeOpts(stroke, ctx.scale, ctx.bank)}, dash pattern=on 4pt off 4pt`;
  const solid = strokeOpts(stroke, ctx.scale, ctx.bank);
  const fill = fillOpts(node.style.fill, ctx.bank);
  if (variant === "td") {
    w.push(level, `\\draw[${fill}, ${dashed}] ${ctx.p.point(center)} circle (${num(radius * ctx.scale)});`);
  } else if (variant === "dt") {
    w.push(level, `\\draw[${fill}, ${solid}] ${ctx.p.point(center)} circle (${num(radius * ctx.scale)});`);
  } else {
    w.push(level, `\\draw[${fill}, ${dashed}] ${ctx.p.point(center)} circle (${num(radius * ctx.scale)});`);
    w.push(level, `\\draw[${fill}, ${solid}] ${ctx.p.point(center)} circle (${num(Math.max(4, radius - 2.5) * ctx.scale)});`);
  }
  const text = `1.${Math.max(1, node.referenceIndex)}`;
  const style = layout.text.style;
  const opts = [`anchor=center`, `font=${fontExpr(style, ctx.scale)}`];
  const resolved = resolveColor(style.color, undefined, ctx.bank);
  if (resolved.kind !== "none") opts.push(`text=${resolved.name}`);
  w.push(level, `\\node[${opts.join(", ")}] at ${ctx.p.point(center)} {${latexEscape(text)}};`);
  // Provide a referenceable target whose \ref shows the point number instead
  // of the enclosing figure number.
  w.push(
    level,
    `\\makeatletter\\def\\@currentlabel{${text}}\\label{${label}}\\makeatother`,
  );
};

const drawActor = (
  w: Writer,
  level: number,
  ctx: Ctx,
  layout: ShapeNodeLayout,
  style: ShapeNodeStyle,
): void => {
  const frame = layout.frame;
  const text = layout.text;
  const labelHeight = text.height;
  const bodyBottom = frame.y + frame.height - labelHeight - 4;
  const centerX = frame.x + frame.width / 2;
  const headRadius = Math.min(frame.width * 0.16, Math.max(5, (bodyBottom - frame.y) * 0.15));
  const headCenterY = frame.y + headRadius + 3;
  const shoulderY = headCenterY + headRadius;
  const hipY = frame.y + (bodyBottom - frame.y) * 0.68;
  const armY = shoulderY + (hipY - shoulderY) * 0.28;
  const armHalf = frame.width * 0.28;
  const legHalf = frame.width * 0.2;
  const stroke = style.stroke;
  tikzCircle(
    w,
    level,
    ctx,
    { x: centerX, y: headCenterY },
    headRadius,
    { color: "#ffffff" },
    stroke,
  );
  const lines: [Point, Point][] = [
    [{ x: centerX, y: shoulderY }, { x: centerX, y: hipY }],
    [{ x: centerX - armHalf, y: armY }, { x: centerX + armHalf, y: armY }],
    [{ x: centerX, y: hipY }, { x: centerX - legHalf, y: bodyBottom }],
    [{ x: centerX, y: hipY }, { x: centerX + legHalf, y: bodyBottom }],
  ];
  for (const [from, to] of lines) {
    tikzLine(w, level, ctx, [from, to], stroke);
  }
  tikzText(w, level, ctx, layout.text, ctx.p.center(layout.textFrame), "center", layout.textFrame.width);
};

const drawLifeline = (
  w: Writer,
  level: number,
  ctx: Ctx,
  layout: Extract<NodeLayout, { kind: "lifeline" }>,
  style: ShapeNodeStyle,
): void => {
  const head = layout.headFrame;
  const headFill: FillStyle = { color: "#ffffff" };
  tikzRect(w, level, ctx, head, headFill, style.stroke);
  tikzText(w, level, ctx, layout.headText, ctx.p.center(head), "center", head.width - 8);
  const spineStroke: StrokeStyle = {
    color: style.stroke.color,
    width: 0.7,
    pattern: "dashed",
    dashPattern: [4, 4],
  };
  tikzLine(w, level, ctx, [layout.spine.from, layout.spine.to], spineStroke);
  for (const activation of layout.activations) {
    tikzRect(w, level, ctx, activation.frame, headFill, { ...style.stroke, width: 0.7 });
  }
  if (layout.destroyPoint !== undefined) {
    const center = layout.destroyPoint;
    const destroyStroke: StrokeStyle = { color: style.stroke.color, width: 1, pattern: "solid" };
    tikzLine(w, level, ctx, [{ x: center.x - 5, y: center.y - 5 }, { x: center.x + 5, y: center.y + 5 }], destroyStroke);
    tikzLine(w, level, ctx, [{ x: center.x - 5, y: center.y + 5 }, { x: center.x + 5, y: center.y - 5 }], destroyStroke);
  }
};

const drawTable = (
  w: Writer,
  level: number,
  ctx: Ctx,
  node: TableNode | RelationAttributeNode,
  layout: TableNodeLayout,
): void => {
  const style = node.style;
  const headerBackground =
    node.kind === "table" ? node.header.backgroundColor : node.backgroundColor;
  const headerFill: FillStyle | null =
    headerBackground === null
      ? null
      : headerBackground === undefined
        ? style.headerFill
        : { color: headerBackground };
  const sectionBackgrounds = new Map<string, string | null | undefined>(
    node.kind === "table"
      ? node.sections.map((section) => [section.id, section.backgroundColor])
      : [],
  );

  tikzRect(w, level, ctx, layout.frame, style.fill, null);
  tikzRect(w, level, ctx, layout.header.frame, headerFill, null);
  for (const section of layout.sections) {
    const background = sectionBackgrounds.get(section.sectionId);
    if (background === null) continue;
    if (background !== undefined) {
      tikzRect(w, level, ctx, section.frame, { color: background }, null);
    }
  }

  // Header divider and compartment dividers.
  tikzLine(
    w,
    level,
    ctx,
    [
      { x: layout.frame.x, y: layout.header.frame.y + layout.header.frame.height },
      { x: layout.frame.x + layout.frame.width, y: layout.header.frame.y + layout.header.frame.height },
    ],
    style.divider,
  );
  for (const section of layout.sections) {
    if (section.frame.y + section.frame.height >= layout.frame.y + layout.frame.height - 0.001) {
      continue;
    }
    const divider: StrokeStyle = { ...style.divider, opacity: 0.55 };
    tikzLine(
      w,
      level,
      ctx,
      [
        { x: layout.frame.x, y: section.frame.y + section.frame.height },
        { x: layout.frame.x + layout.frame.width, y: section.frame.y + section.frame.height },
      ],
      divider,
    );
  }

  tikzText(
    w,
    level,
    ctx,
    layout.header.text,
    ctx.p.center(
      layout.header.stereotype === undefined
        ? layout.header.textFrame
        : { ...layout.header.textFrame, y: layout.header.textFrame.y + 2 },
    ),
    "center",
    layout.header.textFrame.width,
  );
  if (layout.header.stereotype !== undefined && layout.header.stereotypeFrame !== undefined) {
    tikzText(
      w,
      level,
      ctx,
      layout.header.stereotype,
      ctx.p.center({ ...layout.header.stereotypeFrame, y: layout.header.stereotypeFrame.y - 1 }),
      "center",
      layout.header.stereotypeFrame.width,
    );
  }

  for (const section of layout.sections) {
    if (section.header !== undefined) {
      tikzText(
        w,
        level,
        ctx,
        section.header.text,
        ctx.p.point({
          x: section.header.textFrame.x,
          y: section.header.textFrame.y + section.header.textFrame.height / 2,
        }),
        "west",
        section.header.textFrame.width,
      );
    }
    for (const row of section.rows) {
      tikzText(
        w,
        level,
        ctx,
        row.text,
        ctx.p.point({
          x: row.textFrame.x,
          y: row.textFrame.y + row.textFrame.height / 2,
        }),
        "west",
        row.textFrame.width,
      );
      for (const badge of row.badgeFrames) {
        const badgeFill: FillStyle | null =
          style.headerFill.color === null ? null : style.headerFill;
        tikzRect(w, level, ctx, badge.frame, badgeFill, { ...style.divider, width: 0.45 }, 2);
        const badgeStyle: TextStyle = {
          ...style.text,
          fontSize: Math.max(7, style.text.fontSize - 3.3),
          weight: 600,
        };
        const measurement: TextMeasurement = {
          text: badge.label,
          width: badge.frame.width,
          height: badge.frame.height,
          lines: 1,
          truncated: false,
          style: badgeStyle,
        };
        tikzText(w, level, ctx, measurement, ctx.p.center(badge.frame), "center", badge.frame.width - 2);
      }
    }
  }

  // Border last so header/section fills cannot cover half the stroke.
  tikzRect(w, level, ctx, layout.frame, null, style.stroke, style.cornerRadius);
};

const drawShape = (
  w: Writer,
  level: number,
  ctx: Ctx,
  node: ShapeSceneNode,
  layout: ShapeNodeLayout,
  theme: Theme,
): void => {
  const style = node.style;
  const frame = layout.frame;
  const centerPoint = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
  const commonFill = node.kind === "frame" ? null : style.fill;

  if (node.kind === "referencePoint") {
    drawReferencePoint(w, level, ctx, node, layout);
    return;
  }
  if (node.kind === "actor") {
    drawActor(w, level, ctx, layout, style);
    return;
  }
  if (node.kind === "useCase") {
    tikzCircle(
      w,
      level,
      ctx,
      centerPoint,
      [frame.width / 2, frame.height / 2],
      commonFill,
      style.stroke,
    );
    tikzText(w, level, ctx, layout.text, ctx.p.center(layout.textFrame), "center", layout.textFrame.width);
    return;
  }
  if (node.kind === "pseudostate") {
    const radius = Math.min(frame.width, frame.height) / 2;
    const ink: FillStyle = { color: "#111111" };
    const inkStroke: StrokeStyle = { color: "#111111", width: 1, pattern: "solid" };
    switch (node.pseudostateKind) {
      case "initial":
        tikzCircle(w, level, ctx, centerPoint, Math.max(3, radius * 0.55), ink, null);
        break;
      case "final":
        tikzCircle(w, level, ctx, centerPoint, radius, { color: "#ffffff" }, inkStroke);
        tikzCircle(w, level, ctx, centerPoint, Math.max(2, radius * 0.58), ink, null);
        break;
      case "choice": {
        const points: Point[] = [
          { x: centerPoint.x, y: frame.y },
          { x: frame.x + frame.width, y: centerPoint.y },
          { x: centerPoint.x, y: frame.y + frame.height },
          { x: frame.x, y: centerPoint.y },
        ];
        tikzLine(w, level, ctx, points, style.stroke, { close: true, fill: { color: "#ffffff" } });
        break;
      }
      case "fork":
      case "join": {
        const bar: Rect = {
          x: frame.x,
          y: frame.y + frame.height * 0.4,
          width: frame.width,
          height: frame.height * 0.2,
        };
        tikzRect(w, level, ctx, bar, ink, null);
        break;
      }
      case "terminate": {
        const stroke: StrokeStyle = { color: "#111111", width: 1.4, pattern: "solid" };
        tikzLine(w, level, ctx, [{ x: frame.x + 3, y: frame.y + 3 }, { x: frame.x + frame.width - 3, y: frame.y + frame.height - 3 }], stroke);
        tikzLine(w, level, ctx, [{ x: frame.x + 3, y: frame.y + frame.height - 3 }, { x: frame.x + frame.width - 3, y: frame.y + 3 }], stroke);
        break;
      }
      default:
        tikzCircle(w, level, ctx, centerPoint, Math.max(3, radius * 0.5), { color: "#ffffff" }, inkStroke);
        break;
    }
    // Pseudostate captions are free, movable labels; the editor paints a plate
    // behind them so they stay legible over the symbol and any passing line.
    // The editor falls back to the canvas colour when the theme fill is
    // transparent, so do the same here.
    if (layout.text.text.length > 0) {
      tikzRect(
        w,
        level,
        ctx,
        {
          x: layout.textFrame.x - 2,
          y: layout.textFrame.y - 1.5,
          width: layout.textFrame.width + 4,
          height: layout.textFrame.height + 3,
        },
        { color: theme.shape.fill.color ?? theme.colors.canvas },
        null,
        2,
      );
    }
    tikzText(w, level, ctx, layout.text, ctx.p.center(layout.textFrame), "center", layout.textFrame.width);
    return;
  }
  if (node.kind === "relationship") {
    const points: Point[] = [
      { x: centerPoint.x, y: frame.y },
      { x: frame.x + frame.width, y: centerPoint.y },
      { x: centerPoint.x, y: frame.y + frame.height },
      { x: frame.x, y: centerPoint.y },
    ];
    tikzLine(w, level, ctx, points, style.stroke, { close: true, fill: { color: "#ffffff" } });
    tikzText(w, level, ctx, layout.text, ctx.p.center(layout.textFrame), "center", layout.textFrame.width);
    return;
  }
  if (node.kind === "state") {
    tikzRect(w, level, ctx, frame, commonFill, style.stroke, Math.min(12, frame.height / 4));
    tikzText(w, level, ctx, layout.text, ctx.p.center(layout.textFrame), "center", layout.textFrame.width);
    return;
  }
  if (node.kind === "frame") {
    tikzRect(w, level, ctx, frame, null, style.stroke);
    tikzText(
      w,
      level,
      ctx,
      layout.text,
      ctx.p.point({
        x: layout.textFrame.x,
        y: layout.textFrame.y + layout.textFrame.height / 2,
      }),
      "west",
      layout.textFrame.width,
    );
    return;
  }
  if (node.kind === "object") {
    tikzRect(w, level, ctx, frame, commonFill, style.stroke);
    tikzText(w, level, ctx, layout.text, ctx.p.center(layout.textFrame), "center", layout.textFrame.width);
    const half = Math.min(frame.width * 0.3, layout.text.width / 2 + 4);
    const underline: StrokeStyle = { color: "#111111", width: 0.6, pattern: "solid" };
    tikzLine(
      w,
      level,
      ctx,
      [
        { x: centerPoint.x - half, y: centerPoint.y + layout.text.height / 2 + 2 },
        { x: centerPoint.x + half, y: centerPoint.y + layout.text.height / 2 + 2 },
      ],
      underline,
    );
    return;
  }

  tikzRect(w, level, ctx, frame, commonFill, style.stroke, style.cornerRadius);
  tikzText(w, level, ctx, layout.text, ctx.p.center(layout.textFrame), "center", layout.textFrame.width);
};

/** pdfLaTeX only embeds raster/PDF vector formats; SVG needs conversion. */
const INCLUDABLE_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "pdf", "eps"]);

const isIncludableImage = (path: string): boolean => {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return false;
  return INCLUDABLE_IMAGE_EXTENSIONS.has(path.slice(dot + 1).toLowerCase());
};

const drawImage = (
  w: Writer,
  level: number,
  ctx: Ctx,
  node: ImageNode,
  layout: Extract<NodeLayout, { kind: "image" }>,
  reference: ImageReference,
  theme: Theme,
): void => {
  const frame = layout.imageFrame;
  if (reference.missing || !isIncludableImage(reference.path)) {
    const placeholderFill: FillStyle = { color: "#f0ede5" };
    tikzRect(w, level, ctx, frame, placeholderFill, null);
    const cross: StrokeStyle = { color: theme.colors.gridMajor, width: 0.6, pattern: "solid" };
    tikzLine(w, level, ctx, [{ x: frame.x, y: frame.y }, { x: frame.x + frame.width, y: frame.y + frame.height }], cross);
    tikzLine(w, level, ctx, [{ x: frame.x + frame.width, y: frame.y }, { x: frame.x, y: frame.y + frame.height }], cross);
    const placeholder: TextMeasurement = {
      text: "IMAGE",
      width: frame.width,
      height: frame.height,
      lines: 1,
      truncated: false,
      style: { ...node.style.text, fontSize: 8, color: theme.colors.muted },
    };
    tikzText(w, level, ctx, placeholder, ctx.p.center(frame), "center", frame.width);
  } else {
    const widthPt = num(ctx.p.size(frame.width));
    const heightPt = num(ctx.p.size(frame.height));
    const keepRatio = node.fit === "contain" ? ", keepaspectratio" : "";
    const anchor = ctx.p.point({ x: frame.x, y: frame.y });
    w.push(
      level,
      `\\node[anchor=north west] at ${anchor} {\\includegraphics[width=${widthPt}pt, height=${heightPt}pt${keepRatio}]{${reference.path}}};`,
    );
  }
  if (layout.caption !== undefined && layout.captionFrame !== undefined) {
    tikzText(w, level, ctx, layout.caption, ctx.p.center(layout.captionFrame), "center", layout.captionFrame.width);
  }
};

const drawComment = (
  w: Writer,
  level: number,
  ctx: Ctx,
  node: Extract<SceneNode, { kind: "comment" }>,
  layout: Extract<NodeLayout, { kind: "comment" }>,
): void => {
  const frame = layout.frame;
  const fold = Math.min(18, frame.width / 4, frame.height / 4);
  const right = frame.x + frame.width;
  const bottom = frame.y + frame.height;
  const fill: FillStyle | null =
    node.backgroundColor === null
      ? null
      : node.backgroundColor === undefined
        ? { color: "#fffdf2" }
        : { color: node.backgroundColor };
  const points: Point[] = [
    { x: frame.x, y: frame.y },
    { x: right - fold, y: frame.y },
    { x: right, y: frame.y + fold },
    { x: right, y: bottom },
    { x: frame.x, y: bottom },
  ];
  tikzLine(w, level, ctx, points, node.style.stroke, { close: true, fill });
  tikzLine(
    w,
    level,
    ctx,
    [
      { x: right - fold, y: frame.y },
      { x: right - fold, y: frame.y + fold },
      { x: right, y: frame.y + fold },
    ],
    node.style.stroke,
  );
  const lineHeight = node.style.text.fontSize * 1.35;
  layout.lines.forEach((line, index) => {
    tikzText(
      w,
      level,
      ctx,
      line,
      ctx.p.point({
        x: layout.textFrame.x,
        y: layout.textFrame.y + lineHeight * (index + 0.8),
      }),
      "west",
      layout.textFrame.width,
    );
  });
};

/* ------------------------------------------------------------------------- */
/* Circuit                                                                   */
/* ------------------------------------------------------------------------- */

const circuitStroke = (
  style: ShapeNodeStyle,
  role: "body" | "thin" | "none" | undefined,
): StrokeStyle | null => {
  if (role === "none") return null;
  return role === "thin"
    ? { ...style.stroke, width: style.stroke.width * 0.65 }
    : style.stroke;
};

const circuitFill = (
  style: ShapeNodeStyle,
  role: "none" | "paper" | "ink" | undefined,
): FillStyle | null => {
  if (role === "paper") return style.fill;
  if (role === "ink") return { color: style.stroke.color };
  return null;
};

const drawCircuitPrimitive = (
  w: Writer,
  level: number,
  ctx: Ctx,
  primitive: CircuitPrimitive,
  style: ShapeNodeStyle,
): void => {
  switch (primitive.kind) {
    case "polyline":
      tikzLine(
        w,
        level,
        ctx,
        primitive.points,
        circuitStroke(style, primitive.stroke),
        { close: primitive.closed, fill: circuitFill(style, primitive.fill) },
      );
      return;
    case "circle":
      tikzCircle(
        w,
        level,
        ctx,
        primitive.center,
        primitive.radius,
        circuitFill(style, primitive.fill),
        circuitStroke(style, primitive.stroke),
      );
      return;
    case "rect":
      tikzRect(
        w,
        level,
        ctx,
        primitive.frame,
        circuitFill(style, primitive.fill),
        circuitStroke(style, primitive.stroke),
        primitive.radius,
      );
      return;
    case "bezier":
      tikzBezier(
        w,
        level,
        ctx,
        primitive.start,
        primitive.c1,
        primitive.c2,
        primitive.end,
        circuitStroke(style, primitive.stroke),
        circuitFill(style, primitive.fill),
      );
      return;
    case "text": {
      const anchor =
        primitive.anchor === "start" ? "west" : primitive.anchor === "end" ? "east" : "center";
      tikzText(w, level, ctx, primitive.measurement, ctx.p.point(primitive.point), anchor);
      return;
    }
  }
};

const drawCircuitComponent = (
  w: Writer,
  level: number,
  ctx: Ctx,
  node: CircuitComponentNode,
  layout: CircuitComponentLayout,
): void => {
  for (const primitive of layout.primitives) {
    drawCircuitPrimitive(w, level, ctx, primitive, node.style);
  }
  if (layout.label !== undefined && layout.labelFrame !== undefined) {
    tikzText(w, level, ctx, layout.label, ctx.p.center(layout.labelFrame), "center", layout.labelFrame.width);
  }
};

const drawMeasurementArrow = (
  w: Writer,
  level: number,
  ctx: Ctx,
  node: CircuitJunctionNode,
  layout: CircuitJunctionLayout,
): void => {
  const measurement = node.measurement;
  if (measurement === undefined) return;
  const radians = ((node.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const halfWidth = Math.max(6, layout.frame.width / 2);
  const halfHeight = Math.max(3, layout.frame.height / 2);
  const localToScene = (x: number, y: number): Point => ({
    x:
      layout.center.x +
      (measurement.mirrorX === true ? -x : x) * cos -
      (measurement.mirrorY === true ? -y : y) * sin,
    y:
      layout.center.y +
      (measurement.mirrorX === true ? -x : x) * sin +
      (measurement.mirrorY === true ? -y : y) * cos,
  });
  const localVectorToScene = (x: number, y: number): Point => ({
    x: (measurement.mirrorX === true ? -x : x) * cos -
      (measurement.mirrorY === true ? -y : y) * sin,
    y: (measurement.mirrorX === true ? -x : x) * sin +
      (measurement.mirrorY === true ? -y : y) * cos,
  });
  const ordered = measurement.kind === "current" || measurement.kind === "arrow"
    ? [localToScene(-halfWidth, 0), localToScene(halfWidth, 0)]
    : measurement.kind === "loop-current"
      ? (() => {
          const radius = Math.min(halfWidth, halfHeight);
          return Array.from({ length: 28 }, (_, index) => {
            const t = Math.PI / 2 + (Math.PI * 1.5 * index) / 27;
            return localToScene(radius * Math.cos(t), radius * Math.sin(t));
          });
        })()
      : Array.from({ length: 19 }, (_, index) => {
          const t = (Math.PI * (index + 1)) / 20;
          return localToScene(-halfWidth * Math.cos(t), -halfHeight * Math.sin(t));
        });
  if (measurement.reverse) ordered.reverse();
  const hideBody =
    layout.measurementBodyHidden === true &&
    (measurement.kind === "current" || measurement.kind === "arrow");
  if (!hideBody) {
    tikzLine(w, level, ctx, ordered, node.style.stroke);
  }
  const tip = ordered[ordered.length - 1];
  if (tip === undefined) return;
  let ux: number;
  let uy: number;
  if (measurement.kind === "loop-current") {
    const tangent = localVectorToScene(0, measurement.reverse ? -1 : 1);
    const tangentLength = Math.hypot(tangent.x, tangent.y) || 1;
    ux = tangent.x / tangentLength;
    uy = tangent.y / tangentLength;
  } else {
    const previous = ordered[Math.max(0, ordered.length - 4)];
    if (previous === undefined) return;
    const length = Math.hypot(tip.x - previous.x, tip.y - previous.y) || 1;
    ux = (tip.x - previous.x) / length;
    uy = (tip.y - previous.y) / length;
  }
  const headTip = hideBody
    ? { x: layout.center.x + ux * 3, y: layout.center.y + uy * 3 }
    : tip;
  const back = { x: headTip.x - ux * 6, y: headTip.y - uy * 6 };
  const normal = { x: -uy, y: ux };
  const head: readonly Point[] = [
    { x: back.x + normal.x * 2.8, y: back.y + normal.y * 2.8 },
    headTip,
    { x: back.x - normal.x * 2.8, y: back.y - normal.y * 2.8 },
  ];
  tikzLine(w, level, ctx, head, node.style.stroke);
};

const drawCircuitJunction = (
  w: Writer,
  level: number,
  ctx: Ctx,
  node: CircuitJunctionNode,
  layout: CircuitJunctionLayout,
): void => {
  if (node.measurement !== undefined) {
    drawMeasurementArrow(w, level, ctx, node, layout);
  } else if (!layout.connected) {
    tikzCircle(
      w,
      level,
      ctx,
      layout.center,
      layout.radius,
      null,
      { color: "#94a3b8", width: 1, pattern: "dashed" },
    );
  } else if (node.junctionStyle === "filled" || node.junctionStyle === "solid") {
    tikzCircle(w, level, ctx, layout.center, layout.radius, { color: node.style.stroke.color }, null);
  } else if (node.junctionStyle === "hollow") {
    tikzCircle(w, level, ctx, layout.center, layout.radius, node.style.fill, node.style.stroke);
  }
  if (layout.label !== undefined && layout.labelFrame !== undefined) {
    if (node.measurement?.kind === "arrow") {
      tikzRect(w, level, ctx, layout.labelFrame, node.style.fill, null, 2);
    }
    tikzText(w, level, ctx, layout.label, ctx.p.center(layout.labelFrame), "center", layout.labelFrame.width);
  }
};

const projection = (a: Point, b: Point, value: Point): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const denominator = dx * dx + dy * dy;
  if (denominator === 0) return 0;
  return ((value.x - a.x) * dx + (value.y - a.y) * dy) / denominator;
};

const drawCircuitEdge = (
  w: Writer,
  level: number,
  ctx: Ctx,
  layout: EdgeLayout,
  stroke: StrokeStyle,
): void => {
  if (layout.points.length < 2) return;
  const bridges = layout.bridges ?? [];
  for (let index = 1; index < layout.points.length; index += 1) {
    const a = layout.points[index - 1];
    const b = layout.points[index];
    if (a === undefined || b === undefined) continue;
    const onSegment = bridges
      .map((bridge) => ({ bridge, t: projection(a, b, bridge.at) }))
      .filter((entry) => entry.t > 1e-6 && entry.t < 1 - 1e-6)
      .sort((left, right) => left.t - right.t);
    if (onSegment.length === 0) {
      tikzLine(w, level, ctx, [a, b], stroke);
      continue;
    }
    let cursor = a;
    for (const { bridge } of onSegment) {
      tikzLine(w, level, ctx, [cursor, bridge.from], stroke);
      tikzBezier(w, level, ctx, bridge.from, bridge.c1, bridge.c2, bridge.to, stroke);
      cursor = bridge.to;
    }
    tikzLine(w, level, ctx, [cursor, b], stroke);
  }
};

/* ------------------------------------------------------------------------- */
/* Edges and labels                                                          */
/* ------------------------------------------------------------------------- */

const drawEdge = (
  w: Writer,
  level: number,
  ctx: Ctx,
  edge: SceneEdge,
  layout: EdgeLayout,
  usedMarks: Set<string>,
  theme: Theme,
): void => {
  if (layout.points.length < 2) return;
  if (edge.semantic.family === "circuit") {
    drawCircuitEdge(w, level, ctx, layout, theme.shape.stroke);
    return;
  }
  const markers = effectiveMarkers(edge);
  const points = layout.points;
  const stroke = edge.style.stroke;
  const coords = points.map((point) => ctx.p.point(point)).join(" -- ");
  w.push(level, `\\draw[${strokeOpts(stroke, ctx.scale, ctx.bank)}] ${coords};`);
  const first = points[0];
  const second = points[1];
  const last = points[points.length - 1];
  const previous = points[points.length - 2];
  if (first !== undefined && second !== undefined) {
    drawTikzMark(w, level, ctx, markers.source, first, normalize(sub(second, first)), stroke, usedMarks);
  }
  if (last !== undefined && previous !== undefined) {
    drawTikzMark(w, level, ctx, markers.target, last, normalize(sub(previous, last)), stroke, usedMarks);
  }
};

const drawEdgeLabel = (
  w: Writer,
  level: number,
  ctx: Ctx,
  label: EdgeLabelLayout,
  theme: Theme,
): void => {
  if (label.text.text.length === 0) return;
  if (theme.edge.labelFill.color !== null) {
    tikzRect(w, level, ctx, label.frame, theme.edge.labelFill, null, 2);
  }
  tikzText(w, level, ctx, label.text, ctx.p.center(label.textFrame), "center", label.textFrame.width);
};

/* ------------------------------------------------------------------------- */
/* Entry point                                                               */
/* ------------------------------------------------------------------------- */

export const serializeSceneToTikz = (options: SerializeTikzOptions): TikzExportResult => {
  const { scene, layout, settings, selectedNodeIds } = options;
  const selectedEdgeId = options.selectedEdgeId ?? null;
  const selection = resolveExportSelection(
    scene,
    layout,
    settings.scope,
    selectedNodeIds,
    selectedEdgeId,
    settings.excludeReferencePoints,
  );
  const page = pageSize(settings.page);
  const margins = pageMarginsPt(settings.page);
  const caption = settings.label === undefined ? scene.meta.title : settings.label;
  const hasCaption = caption.trim().length > 0;
  const borderEnabled = settings.border.enabled && settings.border.width > 0;
  const borderPadding = Math.max(0, settings.border.padding);
  const borderWidth = borderEnabled ? Math.max(0.01, settings.border.width) : 0;
  const canvasBounds = borderEnabled
    ? expandRect(selection.contentBounds, borderPadding + borderWidth)
    : selection.bounds;
  const rotation = normalizeRotation(settings.rotation);
  const quarterTurn = rotation === 90 || rotation === 270;
  const fit = fitDiagramToPage(
    Math.max(1, quarterTurn ? canvasBounds.height : canvasBounds.width),
    Math.max(1, quarterTurn ? canvasBounds.width : canvasBounds.height),
    page,
    settings.zoom,
    hasCaption,
    margins,
  );
  const folder = normalizeResourceFolder(settings.resourceFolder);
  const assets = options.assets ?? scene.assets;
  const imageResult = imageReferences(selection, assets, folder);
  const imageByNode = new Map(imageResult.refs.map((ref) => [ref.nodeId, ref]));
  const unsupportedImages = imageResult.refs
    .filter((ref) => !ref.missing && !isIncludableImage(ref.path))
    .map(
      (ref) =>
        `Image “${ref.fileName}” cannot be embedded by pdfLaTeX; convert it to PNG or PDF. A placeholder is exported.`,
    );
  const warnings = [...selection.warnings, ...imageResult.warnings, ...unsupportedImages];

  const p = projectorFor(canvasBounds, 1);
  const label = toDiagramLabel(
    settings.diagramId.trim().length > 0 ? settings.diagramId : defaultDiagramId(scene.meta.title),
  );
  const bank = new ColorBank(`${label.replace(/[^a-zA-Z0-9]/g, "") || "umlfig"}c`);
  // Text is emitted at its natural scene size, never pre-scaled: LaTeX selects
  // optically sized fonts (lmr8 at 7.7pt is wider per em than lmr10), so scaled
  // font sizes would not match the browser metrics and would overflow the
  // boxes. The wrapper scales the whole picture as vector graphics instead,
  // which keeps glyph proportions identical to the editor.
  const ctx: Ctx = { p, scale: 1, bank };
  const usedMarks = new Set<string>();

  const drawBody = (target: Writer, level: number): void => {
    if (borderEnabled) {
      const borderRect = expandRect(
        selection.contentBounds,
        borderPadding + borderWidth / 2,
      );
      target.push(level, "% border");
      tikzRect(
        target,
        level,
        ctx,
        borderRect,
        null,
        {
          color: settings.border.color,
          width: borderWidth,
          pattern: "solid",
        },
      );
      target.blank();
    }
    const sequence = scene.meta.diagramKind === "uml-sequence";
    const drawNodes = (): void => {
      if (selection.nodes.length === 0) return;
      target.push(level, "% nodes");
      for (const node of selection.nodes) {
        const nodeLayout = layout.nodes[node.id];
        if (nodeLayout === undefined) continue;
        switch (nodeLayout.kind) {
          case "table":
          case "relationAttribute":
            drawTable(target, level, ctx, node as TableNode, nodeLayout);
            break;
          case "lifeline":
            if (node.kind === "lifeline") {
              drawLifeline(target, level, ctx, nodeLayout, node.style);
            }
            break;
          case "image":
            drawImage(
              target,
              level,
              ctx,
              node as ImageNode,
              nodeLayout,
              imageByNode.get(node.id) ?? {
                nodeId: node.id,
                fileName: "image.png",
                path: "image.png",
                missing: true,
              },
              scene.theme,
            );
            break;
          case "comment":
            drawComment(target, level, ctx, node as CommentNode, nodeLayout);
            break;
          case "circuitComponent":
            drawCircuitComponent(target, level, ctx, node as CircuitComponentNode, nodeLayout);
            break;
          case "circuitJunction":
            drawCircuitJunction(target, level, ctx, node as CircuitJunctionNode, nodeLayout);
            break;
          default:
            drawShape(target, level, ctx, node as ShapeSceneNode, nodeLayout, scene.theme);
            break;
        }
        target.blank();
      }
    };

    const drawEdges = (labels: boolean): void => {
      if (selection.edges.length === 0) return;
      target.push(level, labels ? "% edge labels" : "% connectors");
      for (const edge of selection.edges) {
        const edgeLayout = layout.edges[edge.id];
        if (edgeLayout === undefined) continue;
        if (labels) {
          for (const labelLayout of edgeLayout.labels) {
            drawEdgeLabel(target, level, ctx, labelLayout, scene.theme);
          }
        } else {
          drawEdge(target, level, ctx, edge, edgeLayout, usedMarks, scene.theme);
        }
      }
      target.blank();
    };

    if (sequence) {
      drawNodes();
      drawEdges(false);
      drawEdges(true);
    } else {
      drawEdges(false);
      drawNodes();
      drawEdges(true);
    }
  };

  const bodyWriter = new Writer();
  drawBody(bodyWriter, 0);
  while (bodyWriter.lines.length > 0 && bodyWriter.lines[bodyWriter.lines.length - 1] === "") {
    bodyWriter.lines.pop();
  }

  const writer = new Writer();
  writer.push(0, "\\begin{figure}[htbp]");
  writer.push(1, "\\centering");
  if (bank.definitions.length > 0) {
    for (const definition of bank.definitions) writer.push(1, definition);
    writer.blank();
  }
  // Text that would overflow the space the layout reserved for it is scaled to
  // fit here, with TeX's own measurement. This is what makes the output robust
  // against font-package differences and optical font sizing.
  writer.push(1, "\\ifdefined\\umlerfitbox\\else\\newsavebox{\\umlerfitbox}\\fi");
  writer.push(
    1,
    "\\providecommand{\\umlerfit}[2]{\\sbox{\\umlerfitbox}{#2}\\ifdim\\wd\\umlerfitbox>#1\\resizebox{#1}{!}{\\usebox{\\umlerfitbox}}\\else\\usebox{\\umlerfitbox}\\fi}",
  );
  // Printed size follows the export panel's page/margins (the size the live
  // preview shows). A narrow text block (two-column article) wins so a
  // full-width diagram never straddles columns, and nothing may exceed the
  // paper. Scaling is applied to the finished picture, so glyph proportions
  // stay identical to the editor.
  const boxName = `\\umlerfig${label.replace(/[^a-zA-Z0-9]/g, "")}box`;
  const widthName = `\\umlerfig${label.replace(/[^a-zA-Z0-9]/g, "")}w`;
  const heightName = `\\umlerfig${label.replace(/[^a-zA-Z0-9]/g, "")}h`;
  const naturalWidth = quarterTurn ? canvasBounds.height : canvasBounds.width;
  const naturalHeight = quarterTurn ? canvasBounds.width : canvasBounds.height;
  const printWidth = Math.max(1, naturalWidth * fit.scale);
  const printHeight = Math.max(1, naturalHeight * fit.scale);
  const aspect = round(printHeight / printWidth, 6);
  const placeName = `\\umlerfig${label.replace(/[^a-zA-Z0-9]/g, "")}place`;
  const rotated = rotation !== 0;
  writer.push(1, `\\ifdefined${boxName}\\else\\newsavebox{${boxName}}\\fi`);
  writer.push(1, `\\ifdefined${widthName}\\else\\newdimen${widthName}\\fi`);
  writer.push(1, `\\ifdefined${heightName}\\else\\newdimen${heightName}\\fi`);
  // Place the picture on the page centre rather than the text block centre, so
  // a document whose text block is not centred on the paper still lines the
  // diagram up with its caption. Narrow (two-column) blocks stay in the column.
  if (settings.align === "left") {
    writer.push(1, `\\providecommand{${placeName}}[1]{{\\raggedright\\noindent\\makebox[0pt][l]{#1}\\par}}`);
  } else if (settings.align === "right") {
    writer.push(
      1,
      `\\providecommand{${placeName}}[1]{{\\raggedright\\noindent\\hspace*{\\dimexpr\\paperwidth-1in-\\oddsidemargin\\relax}\\makebox[0pt][r]{#1}\\par}}`,
    );
  } else {
    writer.push(
      1,
      `\\providecommand{${placeName}}[1]{\\ifdim\\linewidth<0.5\\paperwidth{\\raggedright\\noindent\\makebox[\\linewidth][c]{#1}\\par}\\else{\\raggedright\\noindent\\hspace*{\\dimexpr0.5\\paperwidth-1in-\\oddsidemargin\\relax}\\makebox[0pt][c]{#1}\\par}\\fi}`,
    );
  }
  writer.push(1, `\\sbox{${boxName}}{%`);
  // Canvas rotation is clockwise; \rotatebox is counter-clockwise, so negate.
  if (rotated) writer.push(2, `\\rotatebox{-${rotation}}{%`);
  const picLevel = rotated ? 3 : 2;
  writer.push(picLevel, "\\begin{tikzpicture}[x=1pt, y=1pt]");
  const bodyLevel = picLevel + 1;
  for (const line of bodyWriter.lines) {
    if (line.length === 0) {
      writer.blank();
    } else {
      writer.push(bodyLevel, line);
    }
  }
  writer.push(picLevel, "\\end{tikzpicture}");
  if (rotated) writer.push(2, "}");
  writer.push(1, "}%");
  writer.push(1, `${widthName}=${num(printWidth)}pt`);
  writer.push(1, `${heightName}=${num(printHeight)}pt`);
  writer.push(1, `\\ifdim\\linewidth<0.5\\paperwidth`);
  writer.push(2, `\\ifdim${widthName}>\\linewidth${widthName}=\\linewidth\\fi`);
  writer.push(1, "\\fi");
  writer.push(1, `\\ifdim${widthName}>\\dimexpr\\paperwidth-20mm\\relax`);
  writer.push(2, `${widthName}=\\dimexpr\\paperwidth-20mm\\relax`);
  writer.push(1, "\\fi");
  writer.push(1, `\\ifdim${heightName}>0.95\\textheight${heightName}=0.95\\textheight\\fi`);
  writer.push(1, `\\ifdim\\dimexpr${aspect}${widthName}\\relax>${heightName}`);
  writer.push(2, `${placeName}{\\resizebox{!}{${heightName}}{\\usebox{${boxName}}}}`);
  writer.push(1, "\\else");
  writer.push(2, `${placeName}{\\resizebox{${widthName}}{!}{\\usebox{${boxName}}}}`);
  writer.push(1, "\\fi");
  if (hasCaption) writer.push(1, `\\caption{${latexEscape(caption)}}`);
  writer.push(1, `\\label{${label}}`);
  writer.push(0, "\\end{figure}");

  const code = `${writer.toString()}\n`;

  return {
    code,
    selection,
    fit,
    page,
    canvasWidthPt: quarterTurn ? canvasBounds.height : canvasBounds.width,
    canvasHeightPt: quarterTurn ? canvasBounds.width : canvasBounds.height,
    label,
    caption,
    warnings,
    images: imageResult.refs,
    stats: {
      nodes: selection.nodes.length,
      edges: selection.edges.length,
      labels: selection.edges.reduce(
        (count, edge) => count + (layout.edges[edge.id]?.labels.length ?? 0),
        0,
      ),
      marks: usedMarks.size,
      lines: writer.lines.length,
    },
  };
};
