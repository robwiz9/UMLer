/**
 * Language-agnostic export helpers shared by the CeTZ (Typst) and TikZ (LaTeX)
 * serializers.
 *
 * Everything here is pure geometry or vocabulary: no Typst/CeTZ syntax and no
 * TikZ/LaTeX syntax. The two emitters stay separate so a bug in one output
 * dialect cannot affect the other, but they must agree on the numbers and the
 * endpoint-mark set — which is exactly what this module owns.
 */

import type { Point, Rect } from "../model/geometry.ts";
import type { ImageAsset } from "../model/nodes.ts";
import type { SceneEdge } from "../model/edges.ts";
import type { EndpointMarker } from "../model/markers.ts";
import type { ExportSelection } from "./selection.ts";

export interface ImageReference {
  readonly nodeId: string;
  readonly fileName: string;
  readonly path: string;
  readonly assetId?: string;
  readonly missing: boolean;
}

export const round = (value: number, decimals = 3): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

/** Compact, deterministic number formatting for coordinate lengths. */
export const num = (value: number): string => {
  if (!Number.isFinite(value)) return "0";
  const rounded = round(value, 3);
  if (Math.abs(rounded) < 0.0005) return "0";
  return String(rounded);
};

export interface Projector {
  readonly x: (value: number) => number;
  readonly y: (value: number) => number;
  readonly point: (point: Point) => string;
  readonly center: (rect: Rect) => string;
  readonly rect: (rect: Rect) => { readonly a: string; readonly b: string };
  readonly size: (value: number) => number;
}

/**
 * CeTZ and TikZ are both y-up, so the model's y-down coordinates share one
 * projector: origin normalisation, page-fit scale, and the y flip. The
 * `point`/`rect` strings are identical for both targets because each canvas is
 * declared with one coordinate unit = 1 pt.
 */
export const projectorFor = (bounds: Rect, scale: number): Projector => {
  const x = (value: number): number => round((value - bounds.x) * scale, 3);
  const y = (value: number): number =>
    round((bounds.y + bounds.height - value) * scale, 3);
  return {
    x,
    y,
    point: (p) => `(${num(x(p.x))}, ${num(y(p.y))})`,
    center: (r) => `(${num(x(r.x + r.width / 2))}, ${num(y(r.y + r.height / 2))})`,
    rect: (r) => ({
      a: `(${num(x(r.x))}, ${num(y(r.y + r.height))})`,
      b: `(${num(x(r.x + r.width))}, ${num(y(r.y))})`,
    }),
    size: (value) => round(value * scale, 3),
  };
};

/**
 * Keep the user's file name; only strip path components and characters that
 * are invalid in a Windows, Typst or LaTeX path. Renaming "brand logo.png" to
 * "brand-logo.png" would break the promise that the resources folder contains
 * the asset under its original name.
 */
export const safeFileName = (value: string): string => {
  const base = value.replace(/\\/g, "/").split("/").pop() ?? "image.png";
  const cleaned = base
    .replace(/[\u0000-\u001f<>:"|?*]/g, "-")
    .replace(/^\.+/, "")
    .trim();
  return cleaned.length > 0 ? cleaned : "image.png";
};

export const imageReferences = (
  selection: ExportSelection,
  assets: Readonly<Record<string, ImageAsset>>,
  folder: string,
): { readonly refs: readonly ImageReference[]; readonly warnings: readonly string[] } => {
  const used = new Map<string, string>();
  const refs: ImageReference[] = [];
  const warnings: string[] = [];
  for (const { node, assetId } of selection.imageAssets) {
    const asset = assetId === undefined ? undefined : assets[assetId];
    const fileName = safeFileName(asset?.fileName ?? `${node.id}.png`);
    let uniqueName = fileName;
    let suffix = 2;
    while (used.has(uniqueName.toLowerCase()) && used.get(uniqueName.toLowerCase()) !== assetId) {
      const dot = fileName.lastIndexOf(".");
      uniqueName = dot > 0 ? `${fileName.slice(0, dot)}-${suffix}${fileName.slice(dot)}` : `${fileName}-${suffix}`;
      suffix += 1;
    }
    used.set(uniqueName.toLowerCase(), assetId ?? node.id);
    const path = folder.length > 0 ? `${folder}/${uniqueName}` : uniqueName;
    const missing = asset === undefined;
    if (missing) {
      warnings.push(`Image “${fileName}” has no asset; a placeholder is exported.`);
    }
    refs.push({ nodeId: node.id, fileName: uniqueName, path, assetId, missing });
  }
  return { refs, warnings };
};

/* ------------------------------------------------------------------------- */
/* Endpoint-marker vocabulary                                                */
/* ------------------------------------------------------------------------- */

export const markSymbolFor = (marker: EndpointMarker): string | null => {
  if (marker.family === "none") return null;
  if (marker.family === "uml") {
    switch (marker.kind) {
      case "inheritance":
      case "realization":
        return "uml-hollow-triangle";
      case "aggregation":
        return "uml-hollow-diamond";
      case "composition":
        return "uml-filled-diamond";
      case "directedAssociation":
      case "dependency":
        return "uml-open-arrow";
    }
  }
  if (marker.family === "er") {
    switch (marker.kind) {
      case "one":
        return "er-one";
      case "many":
        return "er-many";
      case "zeroOrOne":
        return "er-zero-one";
      case "oneOrMany":
        return "er-one-many";
      case "zeroOrMany":
        return "er-zero-many";
      case "inheritance":
        return "uml-hollow-triangle";
    }
  }
  return marker.kind === "filledArrow" ? "generic-filled-arrow" : "uml-open-arrow";
};

export const markSize = (symbol: string): readonly [number, number] => {
  switch (symbol) {
    case "uml-hollow-triangle":
      return [10, 9];
    case "uml-hollow-diamond":
    case "uml-filled-diamond":
      return [12, 7];
    case "uml-open-arrow":
    case "generic-filled-arrow":
      return [12, 10];
    default:
      return [12, 10];
  }
};

export const effectiveMarkers = (
  edge: SceneEdge,
): { source: EndpointMarker; target: EndpointMarker } => {
  if (
    edge.semantic.family === "sequence" &&
    edge.markers.source.family === "none" &&
    edge.markers.target.family === "none"
  ) {
    return {
      source: { family: "none", kind: "none" },
      target:
        edge.semantic.messageKind === "reply"
          ? { family: "generic", kind: "arrow" }
          : { family: "generic", kind: "filledArrow" },
    };
  }
  return edge.markers;
};
