import { describe, expect, it, vi } from 'vitest';
import type { Node } from '../types/graph';
import { canvasDataFromState, documentRouting, normalizeCanvasData, uniqueSpaceName } from './canvasDocument';

const source: Node = { id: 'source', label: 'Source', category: 'Custom', headerColor: '#000', position: { x: 0, y: 0 }, ports: [{ id: 'out', label: 'Out', side: 'output', signalType: 'analog_audio' }] };
const target: Node = { id: 'target', label: 'Target', category: 'Custom', headerColor: '#000', position: { x: 300, y: 0 }, ports: [{ id: 'in', label: 'In', side: 'input', signalType: 'analog_audio' }] };

describe('canvas document normalization', () => {
  it('normalizes legacy spaces and removes dangling edges and invalid waypoints', () => {
    const data = normalizeCanvasData({
      nodes: [source, target],
      edges: [
        { id: 'valid', sourceNodeId: source.id, sourcePortId: 'out', targetNodeId: target.id, targetPortId: 'in', waypoints: [{ x: 10, y: 20 }, { x: Infinity, y: 0 }] },
        { id: 'dangling', sourceNodeId: source.id, sourcePortId: 'missing', targetNodeId: target.id, targetPortId: 'in' },
      ],
      viewport: { x: 1, y: 2, zoom: 1 }, spaces: ['Studio'],
    });

    expect(data?.spaces).toEqual([{ name: 'Studio', color: '#c7d2fe' }]);
    expect(data?.edges).toHaveLength(1);
    expect(data?.edges[0].waypoints).toEqual([{ x: 10, y: 20 }]);
  });

  it('normalizes VLANs and keeps assignments only on Ethernet components', () => {
    const networked = { ...source, ports: [{ ...source.ports[0], label: 'ETH', signalType: 'ethernet' as const }], vlanIds: ['control', 'missing', 'control'] };
    const analog = { ...target, vlanIds: ['control'] };
    const data = normalizeCanvasData({
      nodes: [networked, analog], edges: [], spaces: [], viewport: { x: 0, y: 0, zoom: 1 },
      vlans: [
        { id: 'control', tag: 10, name: 'Control', color: '#22c55e' },
        { id: 'duplicate-tag', tag: 10, name: 'Duplicate', color: '#000000' },
        { id: 'invalid', tag: 5000, name: 'Invalid', color: '#000000' },
      ],
    })!;

    expect(data.vlans).toEqual([{ id: 'control', tag: 10, name: 'Control', color: '#22c55e' }]);
    expect(data.nodes[0].vlanIds).toEqual(['control']);
    expect(data.nodes[1].vlanIds).toBeUndefined();
  });

  it('migrates legacy Ethernet switch ports and defaults missing VLANs', () => {
    const legacySwitch = { ...source, layout: 'ethernet-switch' as const, ports: [{ ...source.ports[0], label: 'ETH 1', side: 'bidirectional' as const, signalType: 'analog_audio' as const }] };
    const data = normalizeCanvasData({ nodes: [legacySwitch], edges: [], spaces: [], viewport: { x: 0, y: 0, zoom: 1 } })!;

    expect(data.vlans).toEqual([]);
    expect(data.nodes[0].ports[0].signalType).toBe('ethernet');
  });

  it('keeps which edge a switch\'s Ethernet ports face and rejects unknown faces', () => {
    const up = { ...source, layout: 'ethernet-switch' as const, ethernetFace: 'top' as const };
    expect(normalizeCanvasData({ nodes: [up], edges: [], spaces: [], viewport: { x: 0, y: 0, zoom: 1 } })!.nodes[0].ethernetFace).toBe('top');
    expect(normalizeCanvasData({ nodes: [{ ...up, ethernetFace: 'left' }], edges: [] })).toBeNull();
  });

  it('round-trips supported layouts and identifies legacy patches without changing connected capabilities', () => {
    const edges = [
      { id: 'one', sourceNodeId: source.id, sourcePortId: 'out', targetNodeId: target.id, targetPortId: 'in' },
      { id: 'two', sourceNodeId: source.id, sourcePortId: 'out', targetNodeId: 'second', targetPortId: 'in' },
    ];
    const legacy = { ...source, catalogId: 'audio-patchbay-48' };
    const data = normalizeCanvasData({ nodes: [legacy, target, { ...target, id: 'second' }], edges })!;
    expect(data.nodes[0].layout).toBe('patchbay');
    expect(data.nodes[0].ports).toEqual(source.ports);
    expect(data.edges).toEqual(edges.map(edge => ({ ...edge, waypoints: undefined })));
    const reloaded = normalizeCanvasData(JSON.parse(JSON.stringify(canvasDataFromState(data))))!;
    expect(reloaded.nodes[0].layout).toBe('patchbay');
    expect(reloaded.nodes[0].ports).toEqual(source.ports);
    expect(normalizeCanvasData({ nodes: [{ ...source, category: 'Patch Bays' }], edges: [] })?.nodes[0].layout).toBe('patchbay');
    expect(normalizeCanvasData({ nodes: [{ ...source, layout: 'unknown' }], edges: [] })).toBeNull();
    expect(normalizeCanvasData({ nodes: [{ ...source, layout: 'ethernet-switch' }], edges: [] })?.nodes[0].layout).toBe('ethernet-switch');
  });

  it('uses a safe viewport fallback and round-trips valid state', () => {
    const fallback = { x: 5, y: 6, zoom: 2 };
    const data = normalizeCanvasData({ nodes: [source], edges: [], spaces: [], viewport: { x: 0, y: 0, zoom: 0 } }, fallback)!;
    expect(data.viewport).toEqual(fallback);
    expect(canvasDataFromState(data)).toEqual(data);
  });

  it('rejects malformed documents and creates deterministic unique space names', () => {
    expect(normalizeCanvasData({ nodes: 'invalid', edges: [] })).toBeNull();
    expect(normalizeCanvasData({ nodes: [source, { ...source }], edges: [] })).toBeNull();
    expect(normalizeCanvasData({ nodes: [{ ...source, ports: [source.ports[0], { ...source.ports[0] }] }], edges: [] })).toBeNull();
    expect(normalizeCanvasData({ nodes: [{ ...source, ports: [{ ...source.ports[0], side: 'diagonal' }] }], edges: [] })).toBeNull();
    expect(normalizeCanvasData({ nodes: [{ ...source, notes: { object: true } }], edges: [] })).toBeNull();
    expect(normalizeCanvasData({ nodes: [{ ...source, position: { x: Infinity, y: 0 } }], edges: [] })).toBeNull();
    expect(normalizeCanvasData({ nodes: [source], edges: [{ id: 'invalid', sourceNodeId: 'source', sourcePortId: 'out', targetNodeId: 'source', targetPortId: 'out', waypoints: 'not-points' }] })).toBeNull();
    const used = new Set(['Room', 'Room-1']);
    expect(uniqueSpaceName('Room', used)).toBe('Room-2');
  });
});

describe('document routing mode', () => {
  const base = { nodes: [source, target], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, spaces: [], vlans: [] };

  it('keeps a valid routing mode and drops anything else', () => {
    expect(normalizeCanvasData({ ...base, routing: 'manual' })?.routing).toBe('manual');
    expect(normalizeCanvasData({ ...base, routing: 'sideways' })?.routing).toBeUndefined();
    expect(canvasDataFromState({ ...base, routing: 'automatic' }).routing).toBe('automatic');
  });

  it('defaults older documents to automatic unless this browser had chosen manual', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null });
    try {
      expect(documentRouting({})).toBe('automatic');
      store.set('iko-connect-automatic-routing', 'false');
      expect(documentRouting({})).toBe('manual');
      expect(documentRouting({ routing: 'automatic' })).toBe('automatic');
    } finally { vi.unstubAllGlobals(); }
  });
});
