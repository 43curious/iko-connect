import { describe, expect, it } from 'vitest';
import { openCanvasFile } from './share';

describe('opening files over the project limits', () => {
  it('explains the limit instead of failing silently or truncating', async () => {
    const file = JSON.stringify({ type: 'iko-connect', version: 1, readOnly: false, canvas: { nodes: [], edges: Array.from({ length: 2001 }, () => ({})), viewport: { x: 0, y: 0, zoom: 1 }, spaces: [], vlans: [] } });
    expect(await openCanvasFile(file)).toEqual({ error: expect.stringMatching(/up to 2,000 cables; this would make 2,001/) });
  });
});
