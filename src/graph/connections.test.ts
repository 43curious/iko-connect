import { describe, expect, it } from 'vitest';
import { fanOutByNode, reconnectCables } from './connections';
import { useCanvasStore } from '../store/canvasStore';
import { canvasDataFromState, normalizeCanvasData } from '../store/canvasDocument';
import type { Edge, Node, Port } from '../types/graph';

const device = (id: string, side: Port['side'], amount = 3): Node => ({ id, label: id, category: 'Video', headerColor: '#000', position: { x: id === 'source' ? 0 : 600, y: 0 }, ports: Array.from({ length: amount }, (_, i) => ({ id: `${id}-${i}`, label: `SDI ${i + 1}`, side, signalType: 'sdi' })) });
const nodes = [device('source', 'output'), device('target', 'input'), device('new', 'input'), device('new-source', 'output')];
const edges: Edge[] = [0, 1].map(i => ({ id: `cable-${i}`, label: `Circuit ${i + 1}`, sourceNodeId: 'source', sourcePortId: `source-${i}`, targetNodeId: 'target', targetPortId: `target-${i}`, waypoints: [{ x: 300 + i * 8, y: 100 }, { x: 300 + i * 8, y: 200 }] }));
const ids = edges.map(edge => edge.id);

describe('cable reconnection', () => {
  it('moves an ordered batch atomically without changing identity, pins, devices, or the other end', () => {
    const before = structuredClone({ nodes, edges });
    const moved = reconnectCables(nodes, [...edges].reverse(), [...ids].reverse(), 'target', 'new', 'new-1');
    expect(moved).toEqual([...edges].reverse().map((edge, i) => ({ ...edge, targetNodeId: 'new', targetPortId: `new-${2 - i}` })));
    expect({ nodes, edges }).toEqual(before);
    expect(reconnectCables(nodes, edges, ids, 'source', 'new-source', 'new-source-0')).toEqual(edges.map((edge, i) => ({ ...edge, sourceNodeId: 'new-source', sourcePortId: `new-source-${i}` })));
  });

  it('rejects wrong signals/directions, missing sockets/cables, and insufficient capacity', () => {
    expect(reconnectCables(nodes, edges, ids, 'target', 'new-source', 'new-source-0')).toMatch(/incompatible/);
    const wrongSignal = nodes.map(node => node.id === 'new' ? { ...node, ports: node.ports.map(port => ({ ...port, signalType: 'ethernet' as const })) } : node);
    expect(reconnectCables(wrongSignal, edges, ids, 'target', 'new', 'new-0')).toMatch(/incompatible/);
    expect(reconnectCables(nodes, edges, ids, 'target', 'new', 'new-2')).toMatch(/Not enough/);
    expect(reconnectCables(nodes, edges, [...ids, 'missing'], 'target', 'new', 'new-0')).toMatch(/no longer/);
    expect(reconnectCables(nodes, edges, ids, 'target', 'new', 'missing')).toMatch(/destination/);
  });

  it('rejects occupied input/bidirectional sockets rather than deleting or partially moving circuits', () => {
    const occupied = [...edges, { ...edges[0], id: 'occupied', sourcePortId: 'source-2', targetNodeId: 'new', targetPortId: 'new-1' }];
    const before = structuredClone(occupied);
    expect(reconnectCables(nodes, occupied, ids, 'target', 'new', 'new-0')).toMatch(/occupied/);
    expect(occupied).toEqual(before);
    const switches = [device('a', 'bidirectional'), device('b', 'bidirectional'), device('c', 'bidirectional')];
    const network: Edge[] = [
      { id: 'move', sourceNodeId: 'a', sourcePortId: 'a-0', targetNodeId: 'b', targetPortId: 'b-0' },
      { id: 'keep', sourceNodeId: 'c', sourcePortId: 'c-0', targetNodeId: 'b', targetPortId: 'b-1' },
    ];
    expect(reconnectCables(switches, network, ['move'], 'target', 'c', 'c-0')).toMatch(/occupied/);
    expect(reconnectCables(switches, network, ['move'], 'target', 'a', 'a-0')).toMatch(/itself/);
  });

  it('retains shared-output fan-out and can reuse sockets vacated by the same batch', () => {
    const fanout = edges.map(edge => ({ ...edge, sourcePortId: 'source-0' }));
    expect(reconnectCables(nodes, fanout, ids, 'source', 'new-source', 'new-source-0')).toEqual(fanout.map(edge => ({ ...edge, sourceNodeId: 'new-source', sourcePortId: 'new-source-0' })));
    const moved = reconnectCables(nodes, edges, ids, 'target', 'target', 'target-1');
    expect(moved).toEqual([{ ...edges[0], targetPortId: 'target-1' }, { ...edges[1], targetPortId: 'target-2' }]);
  });

  it('uses one undo entry, rejects invalid batches without history, and persists only document data', () => {
    const previous = useCanvasStore.getState();
    try {
      const store = useCanvasStore.getState();
      store.loadShared({ nodes, edges, spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
      store.selectEdge(ids[0]); store.selectEdge(ids[1], true);
      expect(useCanvasStore.getState()).toMatchObject({ selectedEdgeIds: ids, selectedEdgeId: null });
      expect(store.reconnectEdges(ids, 'target', 'new', 'new-2')).toMatch(/Not enough/);
      expect(useCanvasStore.getState().past).toHaveLength(0);
      expect(store.reconnectEdges(ids, 'target', 'new', 'new-0')).toBeUndefined();
      const moved = useCanvasStore.getState().edges;
      expect(useCanvasStore.getState().past).toHaveLength(1);
      expect(store.reconnectEdges(ids, 'target', 'new', 'new-0')).toBeUndefined();
      expect(useCanvasStore.getState().past).toHaveLength(1);
      const saved = normalizeCanvasData(JSON.parse(JSON.stringify(canvasDataFromState(useCanvasStore.getState()))))!;
      expect(saved.edges).toEqual(moved);
      expect(saved).not.toHaveProperty('selectedEdgeIds');
      store.undo(); expect(useCanvasStore.getState().edges).toEqual(edges);
      expect(useCanvasStore.getState().selectedEdgeIds).toEqual([]);
      store.redo(); expect(useCanvasStore.getState().edges).toEqual(moved);
      store.selectEdges(ids); store.deleteEdges(ids);
      expect(useCanvasStore.getState().edges).toEqual([]);
      store.undo(); expect(useCanvasStore.getState().edges).toEqual(moved);
      store.selectEdges(ids); store.selectNode('source');
      expect(useCanvasStore.getState().selectedEdgeIds).toEqual([]);
      store.loadShared({ nodes, edges, spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
      store.selectEdges(ids);
      store.updateNode('source', { ports: nodes[0].ports.filter(port => port.id !== 'source-1') });
      expect(useCanvasStore.getState().selectedEdgeIds).toEqual([ids[0]]);
      store.loadShared({ nodes, edges, spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
      store.selectEdges(ids);
      // Connecting to an occupied input is refused rather than deleting its cable.
      expect(store.addEdge('source', 'source-2', 'target', 'target-0')).toMatch(/already has a cable/);
      expect(useCanvasStore.getState().edges).toEqual(edges);
      expect(useCanvasStore.getState().selectedEdgeIds).toEqual(ids);
    } finally { useCanvasStore.setState(previous, true); }
  });
});

describe('cables following I/O direction edits', () => {
  it.each(['source', 'target'])('reverses the %s group and manual pins atomically, preserving socket attachments and selection', nodeId => {
    const previous = useCanvasStore.getState();
    try {
      const store = useCanvasStore.getState();
      store.loadShared({ nodes, edges, spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const loadedNodes = useCanvasStore.getState().nodes;
      store.selectEdges(ids);
      const changed = nodes.find(node => node.id === nodeId)!;
      store.updateNode(nodeId, { ports: changed.ports.map(port => ({ ...port, side: port.side === 'input' ? 'output' : 'input' })) });
      const after = useCanvasStore.getState();
      const reversed = edges.map(edge => ({ ...edge, sourceNodeId: edge.targetNodeId, sourcePortId: edge.targetPortId,
        targetNodeId: edge.sourceNodeId, targetPortId: edge.sourcePortId, waypoints: [...edge.waypoints!].reverse() }));
      expect(after.edges).toEqual(reversed);
      expect(after.selectedEdgeIds).toEqual(ids);
      expect(after.past).toHaveLength(1);
      expect(after.nodes.find(node => node.id === nodeId)?.ports.map(port => port.id)).toEqual(changed.ports.map(port => port.id));
      for (const unchanged of loadedNodes.filter(node => node.id !== nodeId)) expect(after.nodes.find(node => node.id === unchanged.id)).toBe(unchanged);
      expect(normalizeCanvasData(JSON.parse(JSON.stringify(canvasDataFromState(after))))?.edges).toEqual(reversed);
      store.undo(); expect(useCanvasStore.getState().nodes).toEqual(loadedNodes); expect(useCanvasStore.getState().edges).toEqual(edges);
      store.redo(); expect(useCanvasStore.getState().nodes).toEqual(after.nodes); expect(useCanvasStore.getState().edges).toEqual(reversed);
      expect(edges[0].waypoints).toEqual([{ x: 300, y: 100 }, { x: 300, y: 200 }]);
    } finally { useCanvasStore.setState(previous, true); }
  });

  it('reverses a cable only once when both local I/O ends swap, and leaves unrelated circuits untouched', () => {
    const previous = useCanvasStore.getState();
    const managed: Node = { ...device('managed', 'output', 1), ports: [
      { id: 'sdi-out-1', label: 'SDI OUT 1', signalType: 'sdi', side: 'output', aliases: ['Send 1'] },
      { id: 'sdi-in-1', label: 'SDI IN 1', signalType: 'sdi', side: 'input', aliases: ['Return 1'] },
    ] };
    const loop: Edge = { id: 'loop', sourceNodeId: managed.id, sourcePortId: 'sdi-out-1', targetNodeId: managed.id, targetPortId: 'sdi-in-1', label: 'Loop 1', waypoints: [{ x: 240, y: 100 }, { x: 240, y: 200 }] };
    try {
      const store = useCanvasStore.getState();
      store.loadShared({ nodes: [...nodes, managed], edges: [...edges, loop], spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const untouched = useCanvasStore.getState().edges[0];
      const swapped = managed.ports.map(port => ({ ...port, side: port.side === 'input' ? 'output' as const : 'input' as const }));
      store.updateNode(managed.id, { ports: swapped });
      const result = useCanvasStore.getState().edges;
      expect(result.slice(0, edges.length)).toEqual(edges);
      expect(result[0]).toBe(untouched);
      expect(result.at(-1)).toEqual({ ...loop, sourcePortId: 'sdi-in-1', targetPortId: 'sdi-out-1', waypoints: [...loop.waypoints!].reverse() });
      store.updateNode(managed.id, { ports: managed.ports });
      expect(useCanvasStore.getState().edges).toEqual([...edges, loop]);
      expect(useCanvasStore.getState().nodes.at(-1)?.ports).toEqual(managed.ports);
    } finally { useCanvasStore.setState(previous, true); }
  });

  it('keeps bidirectional cable orientation until the chosen capability requires a reversal', () => {
    const previous = useCanvasStore.getState();
    try {
      const store = useCanvasStore.getState();
      store.loadShared({ nodes, edges, spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const untouched = useCanvasStore.getState().edges[0];
      const source = nodes[0], ports = source.ports.map(port => ({ ...port, side: 'bidirectional' as const, position: 'right' as const }));
      store.updateNode(source.id, { ports });
      expect(useCanvasStore.getState().edges).toEqual(edges);
      store.updateNode(source.id, { ports: ports.map(port => ({ ...port, position: 'left' })) });
      expect(useCanvasStore.getState().edges[0]).toBe(untouched);
      store.updateNode(source.id, { ports: ports.map(port => ({ ...port, side: 'input' })) });
      const reversed = useCanvasStore.getState().edges;
      expect(reversed.map(edge => [edge.sourceNodeId, edge.sourcePortId, edge.targetNodeId, edge.targetPortId])).toEqual([
        ['target', 'target-0', 'source', 'source-0'], ['target', 'target-1', 'source', 'source-1'],
      ]);
      store.updateNode(source.id, { ports: source.ports });
      expect(useCanvasStore.getState().edges).toEqual(edges);
    } finally { useCanvasStore.setState(previous, true); }
  });
});

describe('fan-out', () => {
  it('lists only outputs feeding more than one cable', () => {
    const edges = [
      { sourceNodeId: 'a', sourcePortId: 'out-1' }, { sourceNodeId: 'a', sourcePortId: 'out-1' }, { sourceNodeId: 'a', sourcePortId: 'out-1' },
      { sourceNodeId: 'a', sourcePortId: 'out-2' }, { sourceNodeId: 'b', sourcePortId: 'out-1' },
    ];
    expect(fanOutByNode(edges)).toEqual(new Map([['a', new Map([['out-1', 3]])]]));
  });
});
