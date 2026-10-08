import { normalizeCanvasData } from './canvasDocument';
export const DOCUMENT_VERSION = 1;

/** Version 0 stored space names and inferred signals; normalization upgrades these without changing IDs. */
export function migrateDocument(document: unknown, version: number = 0) {
  if (!Number.isSafeInteger(version) || version < 0 || version > DOCUMENT_VERSION) return null;
  return normalizeCanvasData(document);
}
