import { normalizeCanvasData } from './canvasDocument';
import type { CanvasData } from './canvasDocument';

const key = (projectId: string) => `iko-connect-draft:${projectId}`;

export const readCloudDraft = (projectId: string): { revision: number; document: CanvasData } | null => {
  try {
    const raw = localStorage.getItem(key(projectId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as { revision: number; document: unknown };
    const document = normalizeCanvasData(saved.document);
    return Number.isSafeInteger(saved.revision) && saved.revision > 0 && document ? { revision: saved.revision, document } : null;
  } catch { return null; }
};

export const writeCloudDraft = (projectId: string, revision: number, document: CanvasData) => {
  try { localStorage.setItem(key(projectId), JSON.stringify({ revision, document })); return true; }
  catch { return false; }
};

export const clearCloudDraft = (projectId: string) => {
  try { localStorage.removeItem(key(projectId)); } catch { /* Storage may be disabled. */ }
};
