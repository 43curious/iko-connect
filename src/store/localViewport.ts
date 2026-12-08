import type { Viewport } from '../types/graph';

/**
 * Where each person last looked at a project. Panning and zooming are
 * personal, so they stay on this device and never create a server revision.
 */
const key = (projectId: string) => `iko-connect-viewport:${projectId}`;

export const readLocalViewport = (projectId: string): Viewport | null => {
  try {
    const value = JSON.parse(localStorage.getItem(key(projectId)) ?? 'null') as Partial<Viewport> | null;
    if (!value || ![value.x, value.y, value.zoom].every(Number.isFinite) || value.zoom! <= 0) return null;
    return { x: value.x!, y: value.y!, zoom: value.zoom! };
  } catch { return null; }
};

export const writeLocalViewport = (projectId: string, viewport: Viewport) => {
  try { localStorage.setItem(key(projectId), JSON.stringify(viewport)); } catch { /* Storage may be disabled. */ }
};
