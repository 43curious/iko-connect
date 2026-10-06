import { afterEach, expect, it, vi } from 'vitest';
import { clearCloudDraft, readCloudDraft, writeCloudDraft } from './cloudDraft';
import type { CanvasData } from './canvasDocument';

const document: CanvasData = { nodes: [], edges: [], spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } };

afterEach(() => vi.unstubAllGlobals());

it('retains an unsaved cloud draft through a failed save until acknowledged', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  });
  expect(writeCloudDraft('project', 1, document)).toBe(true);
  expect(readCloudDraft('project')).toEqual({ revision: 1, document });
  clearCloudDraft('project');
  expect(readCloudDraft('project')).toBeNull();
  values.set('iko-connect-draft:project', '{not json');
  expect(readCloudDraft('project')).toBeNull();
  values.set('iko-connect-draft:project', JSON.stringify({ revision: 0, document }));
  expect(readCloudDraft('project')).toBeNull();
  vi.stubGlobal('localStorage', { setItem: () => { throw new Error('Quota exceeded'); } });
  expect(writeCloudDraft('project', 1, document)).toBe(false);
});
