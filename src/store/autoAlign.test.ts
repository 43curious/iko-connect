import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Edge, Node, Port } from '../types/graph';
import * as geometry from '../components/canvas/geometry';
import { GRID, nodeHeight, nodeWidth } from '../components/canvas/geometry';
import { alignNodesForCables, useCanvasStore } from './canvasStore';
import { createGraphIndex, resolveEdges } from '../graph/indexes';

const device = (id: string, i: number, ports = 1): Node => ({
  id, label: id, category: 'Custom', headerColor: '#000',
  position: { x: (i * 37 % 19) * GRID, y: (i * 53 % 41) * GRID },
  ports: ['input', 'output'].flatMap(side => Array.from({ length: ports }, (_, p) => ({
    id: `${side}-${p}`, label: `${side.toUpperCase()} ${p + 1}`, side: side as 'input' | 'output', signalType: 'analog_audio' as const,
  }))),
});
const cable = (source: Node, target: Node, p = 0): Edge => ({
  id: `${source.id}-${target.id}-${p}`, sourceNodeId: source.id, sourcePortId: `output-${p}`,
  targetNodeId: target.id, targetPortId: `input-${p}`,
});
const hubScene = () => {
  const hub = device('hub', 0, 256), targets = Array.from({ length: 256 }, (_, i) => device(`target-${i}`, i + 1));
  return { nodes: [hub, ...targets], edges: targets.map((target, i) => ({ ...cable(hub, target, i), targetPortId: 'input-0' })), spaces: [] };
};
const layeredScene = () => {
  const nodes = Array.from({ length: 160 }, (_, i) => device(`device-${i}`, i, 24));
  const edges = nodes.slice(0, 140).flatMap((source, i) => Array.from({ length: 12 }, (_, p) =>
    cable(source, nodes[(Math.floor(i / 20) + 1) * 20 + (i + p * 7) % 20], p)));
  return { nodes, edges, spaces: [] };
};
const spacedScene = () => {
  const spaces = Array.from({ length: 40 }, (_, i) => ({ name: `Room ${i}`, color: '#000' }));
  const nodes = Array.from({ length: 400 }, (_, i) => ({ ...device(`device-${i}`, i), space: spaces[Math.floor(i / 10)].name }));
  const edges = nodes.flatMap((source, i) => [
    ...(i % 10 < 9 ? [cable(source, nodes[i + 1])] : []),
    ...(i < 390 ? [cable(source, nodes[i + 10])] : []),
  ]);
  return { nodes, edges, spaces };
};
const feedbackScene = () => {
  const nodes = Array.from({ length: 18 }, (_, i) => ({ ...device(i === 0 ? '__proto__' : String(i), i, 3), space: ['Studio', 'Control', '', 'Annex'][i % 4] }));
  for (const i of [0, 4, 7, 11]) {
    nodes[i].position = { x: i * 23.1, y: i * 19.7 };
    nodes[i].ports = nodes[i].ports.map((port, p): Port => ({ ...port, side: 'bidirectional', signalType: 'ethernet', position: p % 2 ? 'bottom' : 'top', aliases: ['Network link'] }));
    Object.assign(nodes[i], { layout: 'ethernet-switch' });
  }
  const edges = nodes.map((source, i) => cable(source, nodes[(i + 1) % nodes.length], i % 3));
  edges.push(cable(nodes[0], nodes[0]), cable(nodes[6], nodes[2], 1));
  edges.push({ ...cable(nodes[3], nodes[8]), targetPortId: 'missing-port' });
  edges.push({ ...cable(nodes[9], nodes[14]), targetNodeId: 'missing-node' });
  edges[2].waypoints = [{ x: 900, y: -300 }];
  return { nodes, edges, spaces: [{ name: 'Empty room', color: '#000' }, { name: 'Control', color: '#000' }, { name: 'Studio', color: '#000' }] };
};
const scenes = { hub: hubScene, layered: layeredScene, spaces: spacedScene, feedback: feedbackScene };
// Compact rows, local category gaps, stable median ties, normalized barycenter
// ordering, per-band corridors, and port-aligned vertical relaxation.
const expected = {
  hub: '678c15da0be58022397b8d534aba023be5a93caa796e5c7fe70d561053c1f168',
  layered: '8c0a32280e02431d910e0d6bb8a18dcdbfcdc43493affc9914e14d0eb0b15184',
  spaces: '15689e1afc87a81f48a38a458ade512625006cb4c04ee3861240ceecc683d5a1',
  feedback: 'aab638efb5cf7c2759a4cc15b4d1ae6bcd670288b135dc379015837935d6516e',
};
const fingerprint = (nodes: Node[]) => createHash('sha256').update(JSON.stringify(nodes.map(node => [node.id, node.position]))).digest('hex');

describe('auto-align regression scenes', () => {
  for (const [name, scene] of Object.entries(scenes)) it(`keeps ${name} layouts deterministic, snapped, and separated`, () => {
    const { nodes, edges, spaces } = scene(), original = structuredClone({ nodes, edges, spaces });
    if (name !== 'feedback') expect(resolveEdges(edges, createGraphIndex(nodes))).toHaveLength(edges.length);
    const aligned = alignNodesForCables(nodes, edges, spaces);
    expect(fingerprint(aligned)).toBe(expected[name as keyof typeof expected]);
    expect(alignNodesForCables(nodes, edges, spaces)).toEqual(aligned);
    expect({ nodes, edges, spaces }).toEqual(original);
    expect(new Set(aligned.map(node => node.id)).size).toBe(nodes.length);
    for (let i = 0; i < aligned.length; i++) {
      const a = aligned[i];
      expect(a.position.x / GRID).toBe(Math.round(a.position.x / GRID));
      expect(a.position.y / GRID).toBe(Math.round(a.position.y / GRID));
      for (const b of aligned.slice(i + 1)) {
        expect(a.position.x >= b.position.x + nodeWidth(b) || b.position.x >= a.position.x + nodeWidth(a)
          || a.position.y >= b.position.y + nodeHeight(b) + GRID * 2 || b.position.y >= a.position.y + nodeHeight(a) + GRID * 2).toBe(true);
      }
    }
  });

  it('keeps the main signal path left to right through a feedback loop, in any input order', () => {
    // Switcher feeds the recorder twice; the recorder's return feeds the switcher once.
    const switcher = device('switcher', 0, 2), recorder = { ...device('recorder', 1, 2), position: { x: 0, y: 0 } };
    const edges = [cable(switcher, recorder, 0), cable(switcher, recorder, 1), cable(recorder, switcher, 0)];
    for (const nodes of [[switcher, recorder], [recorder, switcher]]) {
      const aligned = new Map(alignNodesForCables(nodes, edges).map(node => [node.id, node]));
      expect(aligned.get('recorder')!.position.x).toBeGreaterThanOrEqual(aligned.get('switcher')!.position.x + nodeWidth(switcher));
    }
  });

  const wideSwitch = () => {
    const wide = { ...device('wide-switch', 0, 24), layout: 'ethernet-switch' as const };
    wide.ports = wide.ports.map((port, i) => ({ ...port, side: 'bidirectional', signalType: 'ethernet', position: 'bottom', id: i < 24 ? `input-${i}` : `output-${i - 24}` }));
    return wide;
  };
  const right = (node: Node) => node.position.x + nodeWidth(node);

  it('packs each signal band\'s columns on their own, so a wide switch does not push audio columns right', () => {
    const wide = wideSwitch(), console_ = device('console', 2), speaker = device('speaker', 3);
    const network = { ...device('network', 1), ports: device('network', 1).ports.map(port => ({ ...port, signalType: 'ethernet' as const })) };
    const aligned = new Map(alignNodesForCables([wide, network, console_, speaker], [cable(wide, network), cable(console_, speaker)]).map(node => [node.id, node]));
    expect(nodeWidth(wide)).toBeGreaterThan(nodeWidth(console_) * 2);
    expect(aligned.get('speaker')!.position.x).toBeGreaterThanOrEqual(right(aligned.get('console')!));
    expect(aligned.get('speaker')!.position.x).toBeLessThan(right(aligned.get('wide-switch')!));
  });

  it('keeps a cable between signal bands flowing left to right', () => {
    const wide = wideSwitch(), console_ = device('console', 2, 3), mixed = device('mixed', 3, 3);
    // Two audio cables put the mixed device in the audio band; the third comes from the switch.
    const edges = [cable(console_, mixed, 0), cable(console_, mixed, 1), cable(wide, mixed, 2)];
    const aligned = new Map(alignNodesForCables([wide, console_, mixed], edges).map(node => [node.id, node]));
    expect(aligned.get('mixed')!.position.x).toBeGreaterThanOrEqual(right(aligned.get('wide-switch')!));
  });

  it('prevents cross-band vertical overlap when independent band columns overlap horizontally', () => {
    const wide = wideSwitch();
    const netTarget = { ...device('net-target', 1), ports: device('net-target', 1).ports.map(p => ({ ...p, signalType: 'ethernet' as const })) };
    // Three-stage audio chain so audio rank 2 lands at X overlapping Ethernet rank 1 (pushed right by wideSwitch).
    const a0 = device('a0', 2), a1 = device('a1', 3), a2 = device('a2', 4);
    const nodes = [wide, netTarget, a0, a1, a2];
    const edges = [cable(wide, netTarget), cable(a0, a1), cable(a1, a2)];
    const aligned = alignNodesForCables(nodes, edges);
    for (let i = 0; i < aligned.length; i++) for (const b of aligned.slice(i + 1)) {
      const a = aligned[i];
      expect(a.position.x >= b.position.x + nodeWidth(b) || b.position.x >= a.position.x + nodeWidth(a)
        || a.position.y >= b.position.y + nodeHeight(b) + GRID * 2 || b.position.y >= a.position.y + nodeHeight(a) + GRID * 2).toBe(true);
    }
  });

  it('sizes column corridors per signal band so a busy audio trunk does not widen video columns', () => {
    const audioA = device('audio-a', 0, 12), audioB = device('audio-b', 1, 12);
    const videoA = { ...device('video-a', 2, 1), ports: device('video-a', 2, 1).ports.map(p => ({ ...p, signalType: 'sdi' as const })) };
    const videoB = { ...device('video-b', 3, 1), ports: device('video-b', 3, 1).ports.map(p => ({ ...p, signalType: 'sdi' as const })) };
    const edges = [...Array.from({ length: 12 }, (_, p) => cable(audioA, audioB, p)), cable(videoA, videoB, 0)];
    const aligned = new Map(alignNodesForCables([audioA, audioB, videoA, videoB], edges).map(n => [n.id, n]));
    const audioGap = aligned.get('audio-b')!.position.x - right(aligned.get('audio-a')!);
    const videoGap = aligned.get('video-b')!.position.x - right(aligned.get('video-a')!);
    expect(audioGap).toBeGreaterThan(videoGap);
    expect(videoGap).toBe(GRID * 3);
  });

  it('aligns fan-out targets directly across from spaced ports on a tall source', () => {
    const mixer = device('mixer', 0, 16);
    const targets = [0, 7, 15].map((p, i) => ({ ...device(`rx-${i}`, i + 1, 1), ports: [{ id: 'in', label: 'IN', side: 'input' as const, signalType: 'analog_audio' as const }] }));
    const edges: Edge[] = [0, 7, 15].map((p, i) => ({ id: `e-${i}`, sourceNodeId: mixer.id, sourcePortId: `output-${p}`, targetNodeId: targets[i].id, targetPortId: 'in' }));
    const aligned = alignNodesForCables([mixer, ...targets], edges);
    const byId = new Map(aligned.map(n => [n.id, n]));
    const placedMixer = byId.get(mixer.id)!;
    [0, 7, 15].forEach((p, i) => {
      const srcY = geometry.portPosition(placedMixer, `output-${p}`).y;
      const dstY = geometry.portPosition(byId.get(`rx-${i}`)!, 'in').y;
      expect(dstY).toBe(srcY);
    });
    // Must stay idempotent on repeated alignment.
    expect(alignNodesForCables(aligned, edges)).toEqual(aligned);
  });

  it('places room exit devices feeding a downstream space in the rightmost column of their room', () => {
    const a = { ...device('a', 0), space: 'Studio' }, b = { ...device('b', 1), space: 'Studio' };
    const exit = { ...device('exit', 2), space: 'Studio' };
    const remote = { ...device('remote', 3), space: 'Control' };
    const edges = [cable(a, b), cable(exit, remote)];
    const aligned = new Map(alignNodesForCables([a, b, exit, remote], edges, [{ name: 'Studio', color: '#000' }, { name: 'Control', color: '#000' }]).map(n => [n.id, n]));
    expect(aligned.get('exit')!.position.x).toBe(aligned.get('b')!.position.x);
    expect(aligned.get('exit')!.position.x).toBeGreaterThan(aligned.get('a')!.position.x);
  });

  it('does not let grid snapping reduce the gap below two snaps after an Ethernet switch', () => {
    const ethernet = { ...device('switch', 0, 3), layout: 'ethernet-switch' as const };
    ethernet.ports = ethernet.ports.map((port, i) => ({ ...port, signalType: 'ethernet', position: i % 2 ? 'bottom' : 'top' }));
    const other = { ...device('network-device', 1, 3), position: { x: 0, y: GRID } };
    other.ports = other.ports.map(port => ({ ...port, signalType: 'ethernet' }));
    const aligned = new Map(alignNodesForCables([ethernet, other], []).map(node => [node.id, node]));
    expect(nodeHeight(ethernet) % GRID).not.toBe(0);
    expect(aligned.get(other.id)!.position.y - aligned.get(ethernet.id)!.position.y - nodeHeight(ethernet)).toBeGreaterThanOrEqual(GRID * 2);
  });

  it('calculates each connected port position only once per operation', () => {
    const { nodes, edges, spaces } = hubScene();
    const positions = vi.spyOn(geometry, 'portPosition');
    try {
      alignNodesForCables(nodes, edges, spaces);
      expect(positions).toHaveBeenCalledTimes(512);
    } finally {
      positions.mockRestore();
    }
  });

  it('does not record history or reroute when space packing only reorders unchanged nodes', () => {
    const previous = useCanvasStore.getState();
    const left = { ...device('left', 0), space: 'Studio', position: { x: 0, y: 0 } };
    const right = { ...device('right', 0), space: 'Control', position: { x: nodeWidth(left) + GRID * 3, y: 0 } };
    const nodes = [right, left], spaces = [{ name: 'Studio', color: '#000' }, { name: 'Control', color: '#000' }];
    const future = [{ nodes, edges: [], spaces, vlans: [] }];
    try {
      useCanvasStore.setState({ nodes, edges: [], spaces, past: [], future, transaction: null, geometryRevision: 50, selectedNodeId: right.id, selectedNodeIds: [right.id] });
      useCanvasStore.getState().autoAlign();
      const state = useCanvasStore.getState();
      expect(state.nodes).toBe(nodes);
      expect(state.past).toHaveLength(0);
      expect(state.future).toBe(future);
      expect(state.geometryRevision).toBe(50);
      expect(state.selectedNodeId).toBeNull();
      expect(state.selectedNodeIds).toEqual([]);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('snaps final space offsets when long Ethernet labels create half-grid widths', () => {
    const previous = useCanvasStore.getState();
    const wide = { ...device('wide', 0, 2), space: 'Network' };
    wide.ports = wide.ports.map((port, i) => ({ ...port, signalType: 'ethernet', label: `${'N'.repeat(23)}${i}` }));
    const other = { ...device('other', 1), space: 'Audio' };
    try {
      useCanvasStore.setState({ nodes: [wide, other], edges: [], spaces: [], past: [], future: [], transaction: null });
      expect(nodeWidth(wide) % GRID).not.toBe(0);
      useCanvasStore.getState().autoAlign();
      for (const node of useCanvasStore.getState().nodes) expect(node.position.x % GRID).toBe(0);
      useCanvasStore.getState().autoAlign();
      expect(useCanvasStore.getState().past).toHaveLength(1);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('commits alignment once and preserves manual routes through undo and redo', () => {
    const previous = useCanvasStore.getState();
    const source = device('source', 3), target = device('target', 1);
    const nodes = [target, source], edges = [{ ...cable(source, target), waypoints: [{ x: 900, y: -300 }] }];
    try {
      useCanvasStore.setState({ nodes, edges, spaces: [], past: [], future: [], transaction: null, geometryRevision: 70 });
      const store = useCanvasStore.getState();
      store.autoAlign();
      const aligned = useCanvasStore.getState().nodes;
      expect(aligned).not.toEqual(nodes);
      expect(useCanvasStore.getState().past).toHaveLength(1);
      expect(useCanvasStore.getState().edges).toBe(edges);
      expect(useCanvasStore.getState().geometryRevision).toBe(71);
      store.autoAlign();
      expect(useCanvasStore.getState().past).toHaveLength(1);
      expect(useCanvasStore.getState().geometryRevision).toBe(71);
      store.undo();
      expect(useCanvasStore.getState().nodes).toEqual(nodes);
      expect(useCanvasStore.getState().edges).toBe(edges);
      store.redo();
      expect(useCanvasStore.getState().nodes).toEqual(aligned);
      expect(useCanvasStore.getState().edges).toBe(edges);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it.runIf(process.env.ALIGN_BENCH)('reports median alignment time and layout fingerprints', { timeout: 60_000 }, () => {
    for (const [name, scene] of Object.entries(scenes)) {
      const { nodes, edges, spaces } = scene();
      alignNodesForCables(nodes, edges, spaces);
      const times: number[] = [];
      let aligned: Node[] = [];
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        aligned = alignNodesForCables(nodes, edges, spaces);
        times.push(performance.now() - start);
      }
      console.info('auto-align benchmark', { name, nodes: nodes.length, edges: edges.length, medianMs: times.sort((a, b) => a - b)[2], fingerprint: fingerprint(aligned) });
    }
  });
});
