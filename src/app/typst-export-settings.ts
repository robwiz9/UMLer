import {
  DEFAULT_EXPORT_SETTINGS,
  defaultDiagramId,
  normalizeExportSettings,
  type ExportSettings,
} from "../export/page.ts";
import type { SceneDocument } from "../model/scene.ts";

const KEY_PREFIX = "umler.typst-export.scene.";

const keyFor = (sceneId: string): string => `${KEY_PREFIX}${sceneId}`;

/**
 * Defaults for a scene that has never been exported. The label is deliberately
 * omitted, so the panel keeps inheriting the scene name until the user edits
 * the label.
 */
export const defaultExportSettingsForScene = (
  scene: SceneDocument,
): ExportSettings =>
  normalizeExportSettings(
    { diagramId: defaultDiagramId(scene.meta.title) },
    DEFAULT_EXPORT_SETTINGS,
  );

/**
 * Scene settings from the project file. Older projects (and the previous
 * localStorage cache) only have a cached value, so that is used as a migration
 * fallback before falling back to per-scene defaults.
 */
export const resolveSceneExportSettings = (
  scene: SceneDocument,
): ExportSettings => {
  const stored = scene.exportSettings ?? loadSceneExportSettings(scene.id);
  return normalizeExportSettings(
    stored ?? undefined,
    defaultExportSettingsForScene(scene),
  );
};

/** Legacy per-scene cache, read only for migration into the project file. */
const loadSceneExportSettings = (
  sceneId: string,
): ExportSettings | null => {
  try {
    const raw = window.localStorage.getItem(keyFor(sceneId));
    if (raw === null) return null;
    const value = JSON.parse(raw) as Partial<ExportSettings>;
    if (typeof value !== "object" || value === null) return null;
    return normalizeExportSettings(value);
  } catch {
    return null;
  }
};
