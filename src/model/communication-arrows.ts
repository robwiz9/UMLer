/**
 * Free-standing communication arrows and the migration from edge labels.
 *
 * Communication messages used to carry their order and text on the connector.
 * They are now represented by a standalone arrow object placed parallel to the
 * connector, so older project files are converted when they are loaded.
 */

import type { SceneDocument } from "./scene.ts";
import type { CircuitJunctionNode, SceneNode } from "./nodes.ts";
import type { EdgeAttachment, SceneEdge } from "./edges.ts";
import { rect, rectCenter, type Point } from "./geometry.ts";
import { asNodeId, newId } from "./ids.ts";
import type { Theme } from "./styles.ts";

const ARROW_HEIGHT = 18;
/** Default gap from the connector, measured in canvas grid squares. */
export const COMMUNICATION_ARROW_OFFSET_SQUARES = 2;
/** Initial arrow length, measured in canvas grid squares. */
export const COMMUNICATION_ARROW_INITIAL_SQUARES = 4;

export interface CommunicationArrowPlacement {
  readonly frame: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly rotation: number;
}

/** Places an arrow along the straight chord from source to target. */
export const communicationArrowPlacement = (
  source: Point,
  target: Point,
  perpendicularOffset = 0,
  initialLength = COMMUNICATION_ARROW_INITIAL_SQUARES * 9,
): CommunicationArrowPlacement => {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const distance = Math.hypot(dx, dy);
  const length = Math.max(18, initialLength);
  const ux = distance === 0 ? 1 : dx / distance;
  const uy = distance === 0 ? 0 : dy / distance;
  const center = {
    x: source.x + dx / 2 + uy * perpendicularOffset,
    y: source.y + dy / 2 - ux * perpendicularOffset,
  };
  const rotation = (Math.atan2(dy, dx) * 180) / Math.PI;
  return {
    frame: rect(
      center.x - length / 2,
      center.y - ARROW_HEIGHT / 2,
      length,
      ARROW_HEIGHT,
    ),
    rotation,
  };
};

export const createCommunicationArrow = (
  theme: Theme,
  placement: CommunicationArrowPlacement,
  order: string,
  text: string,
): CircuitJunctionNode => {
  const vertical =
    Math.abs(Math.cos((placement.rotation * Math.PI) / 180)) < 0.5;
  return {
    id: asNodeId(newId("arrow")),
    kind: "circuitJunction",
    name: text,
    frame: placement.frame,
    z: 6,
    locked: false,
    visible: true,
    junctionStyle: "none",
    generatedBranch: true,
    measurement: {
      kind: "arrow",
      firstLabel: "",
      reverse: false,
      ...(order.trim().length > 0 ? { order: order.trim() } : {}),
    },
    rotation: placement.rotation,
    // Keep the label clear of the arrow shaft; a background directly on the
    // shaft would visually cut the arrow in two.
    labelOffset: vertical ? { x: 60, y: 0 } : { x: 0, y: -24 },
    style: theme.shape,
  };
};

const attachmentPoint = (
  scene: SceneDocument,
  attachment: EdgeAttachment,
): Point | null => {
  if (attachment.target === "free") return attachment.point;
  if (attachment.target !== "node") return null;
  const node = scene.nodes[attachment.nodeId];
  if (node === undefined) return null;
  const frame = node.frame;
  if (attachment.port.kind !== "perimeter") return rectCenter(frame);
  switch (attachment.port.side) {
    case "west":
      return { x: frame.x, y: frame.y + frame.height / 2 };
    case "east":
      return { x: frame.x + frame.width, y: frame.y + frame.height / 2 };
    case "north":
      return { x: frame.x + frame.width / 2, y: frame.y };
    case "south":
      return { x: frame.x + frame.width / 2, y: frame.y + frame.height };
  }
  return rectCenter(frame);
};

const splitLabel = (
  text: string,
  fallbackOrder: string,
): { order: string; text: string } => {
  const trimmed = text.trim();
  const match = /^(\d+(?:\.\d+)*)\s*:\s*(.*)$/.exec(trimmed);
  if (match !== null) {
    return {
      order: match[1] ?? fallbackOrder,
      text: (match[2] ?? "").trim(),
    };
  }
  return { order: fallbackOrder.trim(), text: trimmed };
};

/**
 * Converts communication connector labels into standalone arrows and clears
 * the connector label records. Running this on an already migrated scene is a
 * no-op because the labels are gone.
 */
export const migrateCommunicationArrows = (
  scene: SceneDocument,
): SceneDocument => {
  if (scene.meta.diagramKind !== "uml-communication") return scene;
  const nodes: Record<string, SceneNode> = { ...scene.nodes };
  const addedNodes: Record<string, SceneNode> = {};
  const edges: Record<string, SceneEdge> = { ...scene.edges };
  let changed = false;

  // Communication measurements are standalone arrows. Older/incomplete
  // project files may carry a circuit measurement kind here; normalize it so
  // project validation accepts the node and the arrow renders correctly.
  for (const [id, node] of Object.entries(scene.nodes)) {
    if (
      node.kind === "circuitJunction" &&
      node.measurement !== undefined &&
      node.measurement.kind !== "arrow"
    ) {
      nodes[id] = {
        ...node,
        measurement: { ...node.measurement, kind: "arrow" },
      };
      changed = true;
    }
  }

  for (const [id, edge] of Object.entries(scene.edges)) {
    if (edge.labels.length === 0) continue;
    const centerLabel = edge.labels.find(
      (label) => label.zone === "center" && label.visible !== false,
    );
    if (centerLabel !== undefined && centerLabel.text.trim().length > 0) {
      const source = attachmentPoint(scene, edge.source);
      const target = attachmentPoint(scene, edge.target);
      if (source !== null && target !== null) {
        const fallbackOrder =
          centerLabel.order !== undefined && centerLabel.order.trim().length > 0
            ? centerLabel.order
            : edge.semantic.family === "communication"
              ? edge.semantic.sequence
              : "";
        const parts = splitLabel(centerLabel.text, fallbackOrder);
        const arrow = createCommunicationArrow(
          scene.theme,
          communicationArrowPlacement(
            source,
            target,
            scene.canvas.grid.size * COMMUNICATION_ARROW_OFFSET_SQUARES,
            scene.canvas.grid.size * COMMUNICATION_ARROW_INITIAL_SQUARES,
          ),
          parts.order,
          parts.text,
        );
        addedNodes[arrow.id] = arrow;
      }
    }
    edges[id] = { ...edge, labels: [] };
    changed = true;
  }

  if (!changed) return scene;
  return {
    ...scene,
    nodes: { ...nodes, ...addedNodes },
    edges,
  };
};
