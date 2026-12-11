/**
 * Per-scene .typ export target. Handles live in IndexedDB; the UI-facing
 * settings and automatic-export flag are stored separately.
 */

import {
  isSaveFileHandleUsable,
  type SaveFileHandle,
} from "./file-system-access.ts";
import type { ExportLanguage } from "../export/page.ts";

export interface ExportFileBinding {
  readonly handle: SaveFileHandle;
  readonly automatic: boolean;
  readonly fileName: string;
  readonly language: ExportLanguage;
}

const DB_NAME = "umler.exportFiles";
const DB_VERSION = 1;
const STORE_NAME = "bindings";

const keyFor = (sceneId: string, language: ExportLanguage): string =>
  `${sceneId}:${language}`;

/** Same-tab fallback when a handle cannot be structured-cloned into IndexedDB. */
const memoryBindings = new Map<string, ExportFileBinding>();

const openDatabase = (): Promise<IDBDatabase | null> =>
  new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

export const loadExportFileBinding = async (
  sceneId: string,
  language: ExportLanguage,
): Promise<ExportFileBinding | null> => {
  const key = keyFor(sceneId, language);
  const memory = memoryBindings.get(key);
  if (memory !== undefined) {
    if (await isSaveFileHandleUsable(memory.handle)) return memory;
    memoryBindings.delete(key);
    return null;
  }
  if (typeof indexedDB === "undefined") return null;
  const database = await openDatabase();
  if (database === null) return null;
  const binding = await new Promise<ExportFileBinding | null>((resolve) => {
    try {
      const request = database
        .transaction(STORE_NAME, "readonly")
        .objectStore(STORE_NAME)
        .get(key);
      request.onsuccess = () => {
        const value = request.result as ExportFileBinding | undefined;
        resolve(
          value !== undefined &&
            typeof value.automatic === "boolean" &&
            typeof value.fileName === "string" &&
            value.handle !== undefined
            ? value
            : null,
        );
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  database.close();
  if (binding === null) return null;
  if (!(await isSaveFileHandleUsable(binding.handle))) {
    await storeExportFileBinding(sceneId, language, null);
    return null;
  }
  return binding;
};

export const storeExportFileBinding = async (
  sceneId: string,
  language: ExportLanguage,
  binding: ExportFileBinding | null,
): Promise<void> => {
  const key = keyFor(sceneId, language);
  if (binding === null) memoryBindings.delete(key);
  else memoryBindings.set(key, binding);
  if (typeof indexedDB === "undefined") return;
  const database = await openDatabase();
  if (database === null) return;
  await new Promise<void>((resolve) => {
    try {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      if (binding === null) store.delete(key);
      else store.put(binding, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  database.close();
};

