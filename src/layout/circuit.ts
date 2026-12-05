/**
 * Circuit geometry resolution.
 *
 * The persisted component frame is its unrotated local box. Everything else
 * (AABB, pins, symbol primitives, label frame) is derived here so the DOM and
 * CeTZ exporter consume identical geometry.
 */

import type { CircuitComponentNode, CircuitJunctionNode } from "../model/nodes.ts";
import type {
  CircuitStandard,
  CircuitSymbolPrimitive,
  CircuitPrimitive,
} from "../model/circuit.ts";
import { junctionRadius } from "../model/circuit.ts";
import {
  circuitComponentOrFallback,
  switchSymbolForState,
  type CircuitComponentDef,
} from "../model/circuit-catalog.ts";
import type { Point, Rect } from "../model/geometry.ts";
import {
  add,
  point,
  rect,
  rectCenter,
  rectCorners,
  snap,
  unionRects,
} from "../model/geometry.ts";
import type { TextMeasurement, TextMeasurer } from "../model/layout.ts";
import type { TextStyle } from "../model/styles.ts";
import { resolveTextStyle } from "../model/styles.ts";
import { measureRichText } from "../model/rich-text.ts";

export interface ResolvedCircuitPin {
  readonly pinId: string;
  readonly label: string;
  readonly point: Point;
  readonly normal: Point;
}

export interface ResolvedCircuitComponent {
  readonly definition: CircuitComponentDef;
  readonly center: Point;
  /** Rotated AABB used by generic hit testing, marquee and obstacles. */
  readonly frame: Rect;
  readonly outline: readonly Point[];
  /** Rotated outline expanded to include every pinned ending. */
  readonly focusOutline: readonly Point[];
  readonly pins: readonly ResolvedCircuitPin[];
  readonly primitives: readonly CircuitPrimitive[];
  readonly labelFrame?: Rect;
  readonly label?: TextMeasurement;
}

export const rotatePoint = (value: Point, degrees: number): Point => {
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return point(value.x * cos - value.y * sin, value.x * sin + value.y * cos);
};

export const mirrorPointXY = (
  value: Point,
  mirrorX: boolean,
  mirrorY: boolean,
): Point =>
  point(mirrorX ? -value.x : value.x, mirrorY ? -value.y : value.y);

export const mirrorPoint = (
  value: Point,
  mirror: "none" | "horizontal" | "vertical" | undefined,
): Point =>
  mirror === "horizontal"
    ? point(-value.x, value.y)
    : mirror === "vertical"
      ? point(value.x, -value.y)
      : value;

export const rotateAround = (
  value: Point,
  center: Point,
  degrees: number,
): Point => add(center, rotatePoint(point(value.x - center.x, value.y - center.y), degrees));

const boundsOfPoints = (points: readonly Point[]): Rect => {
  if (points.length === 0) return rect(0, 0, 1, 1);
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return rect(minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY));
};

/**
 * Axis-aligned bounds of a local frame after rotating it around its centre.
 * Circuit components persist the unrotated frame plus `rotation`; the canvas
 * and its snap logic operate on this rotated box.
 */
export const rotatedFrameBounds = (frame: Rect, degrees: number): Rect => {
  const normalized = ((degrees % 360) + 360) % 360;
  if (normalized === 0) return frame;
  const center = rectCenter(frame);
  return boundsOfPoints(rectCorners(frame).map((corner) => add(center, rotatePoint({
    x: corner.x - center.x,
    y: corner.y - center.y,
  }, normalized))));
};

/**
 * Translates a local frame so its rotated visual box starts on a grid line.
 * Needed for quarter turns of boxes with an odd number of grid cells on one
 * axis: rotating them around the centre leaves the AABB half a cell off.
 */
export const alignRotatedFrameToGrid = (
  frame: Rect,
  degrees: number,
  gridSize: number,
  enabled: boolean,
): Rect | undefined => {
  if (!enabled || !Number.isFinite(gridSize) || gridSize <= 0) return undefined;
  const normalized = ((degrees % 360) + 360) % 360;
  if (normalized % 90 !== 0) return undefined;
  const visual = rotatedFrameBounds(frame, normalized);
  const dx = snap(visual.x, gridSize) - visual.x;
  const dy = snap(visual.y, gridSize) - visual.y;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return undefined;
  return { ...frame, x: frame.x + dx, y: frame.y + dy };
};

const resolvePrimitive = (
  primitive: CircuitSymbolPrimitive,
  center: Point,
  rotation: number,
  mirrorX: boolean,
  mirrorY: boolean,
  measurer: TextMeasurer,
  textStyle: TextStyle,
): CircuitPrimitive => {
  const local = (value: Point): Point =>
    add(center, rotatePoint(mirrorPointXY(value, mirrorX, mirrorY), rotation));
  switch (primitive.kind) {
    case "polyline":
      return {
        ...primitive,
        points: primitive.points.map(local),
      };
    case "circle":
      return { ...primitive, center: local(primitive.center) };
    case "rect": {
      // A rotated rectangle cannot stay a rect primitive; emit its four
      // rotated corners as a closed polyline instead.
      const corners = rectCorners(primitive.frame).map(local);
      return {
        kind: "polyline",
        points: corners,
        closed: true,
        stroke: primitive.stroke,
        fill: primitive.fill,
      };
    }
    case "bezier":
      return {
        ...primitive,
        start: local(primitive.start),
        c1: local(primitive.c1),
        c2: local(primitive.c2),
        end: local(primitive.end),
      };
    case "text": {
      const measurement = measurer.measure(primitive.text, textStyle);
      return {
        ...primitive,
        point: local(primitive.point),
        measurement,
      };
    }
  }
};

const primitivePoints = (
  primitive: CircuitPrimitive,
): readonly Point[] => {
  switch (primitive.kind) {
    case "polyline":
      return primitive.points;
    case "circle":
      return [
        point(primitive.center.x - primitive.radius, primitive.center.y - primitive.radius),
        point(primitive.center.x + primitive.radius, primitive.center.y - primitive.radius),
        point(primitive.center.x + primitive.radius, primitive.center.y + primitive.radius),
        point(primitive.center.x - primitive.radius, primitive.center.y + primitive.radius),
      ];
    case "rect":
      return [
        point(primitive.frame.x, primitive.frame.y),
        point(primitive.frame.x + primitive.frame.width, primitive.frame.y),
        point(primitive.frame.x + primitive.frame.width, primitive.frame.y + primitive.frame.height),
        point(primitive.frame.x, primitive.frame.y + primitive.frame.height),
      ];
    case "bezier":
      return [primitive.start, primitive.c1, primitive.c2, primitive.end];
    case "text":
      return [];
  }
};

export const resolveCircuitComponent = (
  node: CircuitComponentNode,
  measurer: TextMeasurer,
  standard: CircuitStandard = "iec",
  gridSize = 9,
): ResolvedCircuitComponent => {
  const definition = circuitComponentOrFallback(node.component);
  const localFrame = node.frame;
  const center = rectCenter(localFrame);
  const rotation = node.rotation;
  const mirrorX = node.mirrorX === true;
  const mirrorY = node.mirrorY === true;
  const local = (value: Point): Point =>
    add(center, rotatePoint(mirrorPointXY(value, mirrorX, mirrorY), rotation));
  const localCorners = [
    point(-definition.width / 2, -definition.height / 2),
    point(definition.width / 2, -definition.height / 2),
    point(definition.width / 2, definition.height / 2),
    point(-definition.width / 2, definition.height / 2),
  ];
  const frameOutline = localCorners.map(local);
  const frame = boundsOfPoints(frameOutline);
  const rawPins = definition.pins.map((pin) => ({
    pinId: pin.id,
    label: pin.label,
    point: local(point(pin.x, pin.y)),
    bodyPoint: local(point(pin.bx, pin.by)),
    normal: rotatePoint(mirrorPointXY(point(pin.nx, pin.ny), mirrorX, mirrorY), rotation),
  }));
  // 45°+n*90° rotations move leads off the grid. Snap each connection point;
  // the lead itself is rendered from the body to that snapped endpoint.
  const snapPins = rotation % 90 !== 0;
  const pins = rawPins.map((pin) => ({
    ...pin,
    point: snapPins
      ? { x: snap(pin.point.x, gridSize), y: snap(pin.point.y, gridSize) }
      : pin.point,
  }));
  const textStyle = resolveTextStyle(node.style.text, node.textStyle);
  const symbol = node.component === "switch" && node.switchClosed === true
    ? switchSymbolForState(standard, true)
    : definition.symbol(standard);
  const primitives = symbol
    .map((primitive) => resolvePrimitive(primitive, center, rotation, mirrorX, mirrorY, measurer, textStyle));
  const symbolPoints = primitives.flatMap(primitivePoints);
  for (let index = 0; index < pins.length; index += 1) {
    const pin = pins[index];
    if (pin === undefined) continue;
    if (
      Math.abs(pin.bodyPoint.x - pin.point.x) < 1e-6 &&
      Math.abs(pin.bodyPoint.y - pin.point.y) < 1e-6
    ) {
      continue;
    }
    primitives.push({
      kind: "polyline",
      points: [pin.bodyPoint, pin.point],
      stroke: "body",
    });
  }

  let labelFrame: Rect | undefined;
  let label: TextMeasurement | undefined;
  if (node.name.length > 0) {
    label = measureRichText(node.name, textStyle, measurer);
    const rawOffset = node.labelOffset ?? definition.labelOffset;
    const anchor = local(rawOffset);
    labelFrame = rect(
      anchor.x - label.width / 2,
      anchor.y - label.height / 2,
      label.width,
      label.height,
    );
  }

  const paddedCorners = (bounds: Rect, padding: number): readonly Point[] =>
    rectCorners(
      rect(
        bounds.x - padding,
        bounds.y - padding,
        bounds.width + padding * 2,
        bounds.height + padding * 2,
      ),
    );
  const padding = 3;
  const outline = paddedCorners(
    symbolPoints.length > 0 ? boundsOfPoints(symbolPoints) : frameOutline.length > 0
      ? boundsOfPoints(frameOutline)
      : frame,
    padding,
  );
  const focusOutline = paddedCorners(
    boundsOfPoints([...symbolPoints, ...pins.map((pin) => pin.point)]),
    padding,
  );
  return {
    definition,
    center,
    frame,
    outline,
    focusOutline,
    pins,
    primitives,
    labelFrame,
    label,
  };
};

export interface ResolvedCircuitJunction {
  readonly center: Point;
  readonly radius: number;
  readonly labelFrame?: Rect;
  readonly label?: TextMeasurement;
}

const measureArrowLabel = (
  node: CircuitJunctionNode,
  style: TextStyle,
  measurer: TextMeasurer,
): TextMeasurement | undefined => {
  const order = node.measurement?.kind === "arrow"
    ? (node.measurement.order ?? "").trim()
    : "";
  if (order.length === 0) {
    return node.name.length === 0
      ? undefined
      : measureRichText(node.name, style, measurer);
  }
  const orderStyle: TextStyle = { ...style, italic: false };
  const orderMeasurement = measurer.measure(order, orderStyle);
  if (node.name.length === 0) {
    return { ...orderMeasurement, text: order, style: orderStyle };
  }
  const textMeasurement = measurer.measure(node.name, style);
  const separator = measurer.measure(": ", orderStyle);
  const width = orderMeasurement.width + separator.width + textMeasurement.width;
  return {
    text: `${order}: ${node.name}`,
    width,
    height: Math.max(orderMeasurement.height, textMeasurement.height),
    lines: 1,
    truncated: false,
    style: orderStyle,
    segments: [
      {
        text: order,
        script: "normal",
        depth: 0,
        fontSize: orderStyle.fontSize,
        width: orderMeasurement.width,
        italic: false,
      },
      {
        text: ": ",
        script: "normal",
        depth: 0,
        fontSize: orderStyle.fontSize,
        width: separator.width,
        italic: false,
      },
      {
        text: node.name,
        script: "normal",
        depth: 0,
        fontSize: style.fontSize,
        width: textMeasurement.width,
        italic: style.italic === true,
      },
    ],
  };
};

export const resolveCircuitJunction = (
  node: CircuitJunctionNode,
  measurer: TextMeasurer,
): ResolvedCircuitJunction => {
  const center = rectCenter(node.frame);
  const textStyle = resolveTextStyle(node.style.text, node.textStyle);
  const label = measureArrowLabel(node, textStyle, measurer);
  let labelFrame: Rect | undefined;
  if (label !== undefined) {
    const rawOffset = node.labelOffset ?? point(10, -10);
    const anchor = add(center, rawOffset);
    labelFrame = rect(
      anchor.x - label.width / 2,
      anchor.y - label.height / 2,
      label.width,
      label.height,
    );
  }
  return { center, radius: junctionRadius(node.junctionStyle), labelFrame, label };
};

export const unionCircuitBounds = (
  frame: Rect,
  labelFrame: Rect | undefined,
): Rect => unionRects([frame, ...(labelFrame === undefined ? [] : [labelFrame])]) ?? frame;
