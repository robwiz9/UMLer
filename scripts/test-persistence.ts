/**
 * Round-trip checks for scene and project files.
 *
 * Run with `npm run test:persistence`; the full `npm run check` also runs it.
 */

import { STEP1_FIXTURES } from "../src/fixtures/index.ts";
import { asAssetId, asEdgeId, asLabelId, asSceneId } from "../src/model/ids.ts";
import {
  deserializeProjectFile,
  deserializeSceneFile,
  FileFormatError,
  serializeProjectFile,
  serializeSceneFile,
} from "../src/model/persistence.ts";
import { DEFAULT_EXPORT_SETTINGS } from "../src/export/page.ts";

let checked = 0;

const assert = (condition: boolean, message: string): void => {
  if (!condition) throw new Error(message);
  checked += 1;
};

const assertThrows = (action: () => void, message: string): void => {
  try {
    action();
  } catch (error) {
    assert(error instanceof FileFormatError, `${message}: expected FileFormatError, got ${String(error)}`);
    return;
  }
  throw new Error(`${message}: expected the operation to throw`);
};

const scenes = STEP1_FIXTURES.map((fixture) => fixture.scene);
const firstScene = scenes[0];
if (firstScene === undefined) throw new Error("fixture set is empty");

for (const scene of scenes) {
  const restored = deserializeSceneFile(serializeSceneFile(scene));
  assert(
    JSON.stringify(restored) === JSON.stringify(scene),
    `scene round-trip changed "${scene.meta.title}"`,
  );

  const bare = deserializeSceneFile(JSON.stringify(scene));
  assert(
    JSON.stringify(bare) === JSON.stringify(scene),
    `bare scene round-trip changed "${scene.meta.title}"`,
  );

  const bom = deserializeSceneFile(`\ufeff${serializeSceneFile(scene)}`);
  assert(
    JSON.stringify(bom) === JSON.stringify(scene),
    `BOM-prefixed scene round-trip changed "${scene.meta.title}"`,
  );
}

const activeScene = scenes[3];
if (activeScene === undefined) throw new Error("fixture set is missing the sequence scene");

const settingsScene = {
  ...firstScene,
  exportSettings: {
    ...DEFAULT_EXPORT_SETTINGS,
    label: "Custom export",
    diagramId: "fig-custom",
    scope: "selection" as const,
    excludeReferencePoints: true,
    handle: { name: "authorized.typ" },
  },
};
const settingsProjectText = serializeProjectFile([settingsScene], settingsScene.id);
const settingsProjectJson = JSON.parse(settingsProjectText) as {
  scenes: readonly {
    exportSettings?: Record<string, unknown>;
  }[];
};
const persistedSettings = settingsProjectJson.scenes[0]?.exportSettings;
assert(persistedSettings?.label === "Custom export", "project keeps the per-scene export label");
assert(persistedSettings?.scope === "diagram", "selection scope is not persisted");
assert(persistedSettings?.handle === undefined, "filesystem handles are not persisted");
const settingsRoundTrip = deserializeProjectFile(settingsProjectText);
assert(
  settingsRoundTrip.scenes[0]?.exportSettings?.label === "Custom export",
  "per-scene export settings survive project import",
);
const settingsSceneFile = deserializeSceneFile(serializeSceneFile(settingsScene));
assert(
  settingsSceneFile.exportSettings?.diagramId === "fig-custom" &&
    settingsSceneFile.exportSettings.scope === "diagram",
  "scene files persist sanitized per-scene settings",
);

// Communication connector labels migrate to standalone arrows on load.
const communicationScene = scenes.find(
  (scene) => scene.meta.diagramKind === "uml-communication",
);
if (communicationScene === undefined) {
  throw new Error("fixture set is missing the communication scene");
}
const legacyEdgeId = asEdgeId("comm_message_1");
const legacyEdge = communicationScene.edges[legacyEdgeId];
if (legacyEdge === undefined) throw new Error("communication fixture edge missing");
const legacyScene = {
  ...communicationScene,
  nodes: Object.fromEntries(
    Object.entries(communicationScene.nodes).filter(
      ([, node]) => node.kind !== "circuitJunction",
    ),
  ),
  edges: {
    ...communicationScene.edges,
    [legacyEdgeId]: {
      ...legacyEdge,
      labels: [
        {
          id: asLabelId("label_legacy_comm"),
          zone: "center" as const,
          text: "1: create()",
          anchor: { kind: "edgePoint" as const, t: 0.5 },
          offset: { x: 0, y: -12 },
          locked: false,
          visible: true,
        },
      ],
    },
  },
};
const migratedCommunication = deserializeSceneFile(JSON.stringify(legacyScene));
const migratedArrows = Object.values(migratedCommunication.nodes).filter(
  (node) => node.kind === "circuitJunction" && node.measurement?.kind === "arrow",
);
assert(migratedArrows.length === 1, "legacy connector label becomes one arrow");
const migratedArrow = migratedArrows[0];
assert(
  migratedArrow?.kind === "circuitJunction" &&
    migratedArrow.name === "create()" &&
    migratedArrow.measurement?.order === "1",
  "migrated arrow carries the connector order and text",
);
assert(
  migratedCommunication.edges[legacyEdgeId]?.labels.length === 0,
  "migrated connector labels are removed",
);

const wrongKindScene = structuredClone(communicationScene);
const wrongArrow = Object.values(wrongKindScene.nodes).find(
  (node) => node.kind === "circuitJunction" && node.measurement?.kind === "arrow",
);
if (wrongArrow?.kind !== "circuitJunction" || wrongArrow.measurement === undefined) {
  throw new Error("communication fixture arrow missing");
}
(wrongArrow.measurement as { kind: string }).kind = "current";
const repairedArrowScene = deserializeSceneFile(JSON.stringify(wrongKindScene));
const repairedArrow = Object.values(repairedArrowScene.nodes).find(
  (node) => node.id === wrongArrow.id,
);
assert(
  repairedArrow?.kind === "circuitJunction" &&
    repairedArrow.measurement?.kind === "arrow",
  "communication arrow measurements are repaired during project load",
);

const project = deserializeProjectFile(
  serializeProjectFile(scenes, activeScene.id),
);
assert(project.scenes.length === scenes.length, "project lost scenes");
assert(project.activeSceneId === activeScene.id, "project lost the active scene");
assert(
  JSON.stringify(project.scenes) === JSON.stringify(scenes),
  "project round-trip changed scene contents",
);

const imageScene = scenes.find((scene) => Object.keys(scene.assets).length > 0);
if (imageScene === undefined) throw new Error("fixture set is missing an image scene");
const imageAssetId = Object.keys(imageScene.assets)[0];
const imageAsset = imageAssetId === undefined ? undefined : imageScene.assets[imageAssetId];
if (imageAssetId === undefined || imageAsset === undefined) {
  throw new Error("image fixture is missing its asset");
}
const dataUrl =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=";
const hydratedScene = {
  ...imageScene,
  assets: {
    ...imageScene.assets,
    [imageAssetId]: { ...imageAsset, dataUrl },
  },
};
const imageProjectText = serializeProjectFile([hydratedScene], hydratedScene.id);
const imageProjectJson = JSON.parse(imageProjectText) as {
  assets: Record<string, { dataUrl?: string }>;
  scenes: readonly {
    assets: Record<string, { dataUrl?: string }>;
  }[];
};
assert(
  imageProjectJson.assets[imageAssetId]?.dataUrl === dataUrl,
  "project JSON should store image bytes once at the project level",
);
assert(
  imageProjectJson.scenes[0]?.assets[imageAssetId]?.dataUrl === undefined,
  "project scene copies should reference assets without repeating bytes",
);
const importedImageProject = deserializeProjectFile(imageProjectText);
assert(
  importedImageProject.assets[imageAssetId]?.dataUrl === dataUrl,
  "project image bytes should restore at the project level",
);
assert(
  importedImageProject.scenes[0]?.assets[imageAssetId]?.dataUrl === dataUrl,
  "scene assets should be hydrated from project-level bytes",
);

const clonedImageScene = {
  ...hydratedScene,
  id: asSceneId("scene_image_copy"),
  meta: { ...hydratedScene.meta, title: "Image copy" },
};
const multiSceneText = serializeProjectFile(
  [hydratedScene, clonedImageScene],
  clonedImageScene.id,
);
const multiSceneJson = JSON.parse(multiSceneText) as {
  assets: Record<string, unknown>;
};
assert(
  Object.keys(multiSceneJson.assets).length === 1,
  "the same image bytes should be stored once across multiple scenes",
);
const multiSceneProject = deserializeProjectFile(multiSceneText);
assert(
  multiSceneProject.scenes.every(
    (scene) => scene.assets[imageAssetId]?.dataUrl === dataUrl,
  ),
  "both scenes should reference the shared project asset",
);
assert(
  deserializeSceneFile(serializeSceneFile(hydratedScene)).assets[imageAssetId]?.dataUrl ===
    dataUrl,
  "standalone scene files should keep their image bytes",
);

const libraryAsset = {
  ...imageAsset,
  id: asAssetId("asset_library_only"),
  fileName: "library-only.svg",
  checksum: "sha256:library-only",
  dataUrl,
};
const libraryProjectText = serializeProjectFile(
  [hydratedScene],
  hydratedScene.id,
  { [libraryAsset.id]: libraryAsset },
);
const libraryProjectJson = JSON.parse(libraryProjectText) as {
  assets: Record<string, { dataUrl?: string }>;
};
assert(
  libraryProjectJson.assets[libraryAsset.id] === undefined,
  "serialization should omit unused library assets",
);
const importedLibraryProject = deserializeProjectFile(libraryProjectText);
assert(
  importedLibraryProject.assets[libraryAsset.id] === undefined,
  "unused library assets should not round-trip through the project file",
);

const fallbackProject = deserializeProjectFile(
  JSON.stringify({
    format: "umler.project",
    version: 1,
    activeSceneId: "scene_missing",
    scenes,
  }),
);
assert(
  fallbackProject.activeSceneId === scenes[0]?.id,
  "missing active scene should fall back to the first scene",
);

assertThrows(
  () => deserializeSceneFile("{}"),
  "empty object should not be a scene",
);
assertThrows(
  () => deserializeSceneFile('{"format":"umler.scene","version":2,"scene":{}}'),
  "future scene version should be rejected",
);
assertThrows(
  () => deserializeProjectFile('{"format":"umler.project","version":1,"scenes":[]}'),
  "empty project should be rejected",
);
assertThrows(
  () =>
    deserializeProjectFile(
      JSON.stringify({
        format: "umler.project",
        version: 1,
        scenes: [firstScene, firstScene],
      }),
    ),
  "duplicate scene ids should be rejected",
);
assertThrows(
  () => serializeProjectFile([firstScene, firstScene], activeScene.id),
  "export should reject duplicate scene ids",
);

const danglingEdges = JSON.parse(JSON.stringify(firstScene)) as {
  nodes: Record<string, unknown>;
};
danglingEdges.nodes = {};
assertThrows(
  () =>
    deserializeSceneFile(
      JSON.stringify({
        format: "umler.scene",
        version: 1,
        scene: danglingEdges,
      }),
    ),
  "a scene with dangling edge attachments should be rejected",
);

const badKind = JSON.parse(JSON.stringify(firstScene)) as {
  meta: { diagramKind: string };
};
badKind.meta.diagramKind = "toString";
assertThrows(
  () =>
    deserializeSceneFile(
      JSON.stringify({
        format: "umler.scene",
        version: 1,
        scene: badKind,
      }),
    ),
  "an inherited object key should not be accepted as a diagram kind",
);

const classScene = scenes.find((scene) => scene.meta.diagramKind === "uml-class");
if (classScene === undefined) throw new Error("class fixture missing");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const staleRowScene: any = JSON.parse(JSON.stringify(classScene));
const staleEdge = Object.values(staleRowScene.edges)[0] as
  | { source: { nodeId: string } }
  | undefined;
if (staleEdge === undefined) throw new Error("class fixture has no edge");
staleEdge.source = {
  target: "node",
  nodeId: staleEdge.source.nodeId,
  port: { kind: "row", rowId: "row_missing", side: "east" },
} as never;
const repaired = deserializeProjectFile(
  serializeProjectFile([staleRowScene], staleRowScene.id),
).scenes[0];
const repairedEdge = repaired === undefined
  ? undefined
  : Object.values(repaired.edges)[0];
assert(
  repairedEdge?.source.target === "node" &&
    repairedEdge.source.port.kind === "perimeter",
  "stale row ports should migrate to an object perimeter",
);

console.log(`Persistence checks passed (${checked} assertions).`);
