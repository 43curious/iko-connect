import { describe, expect, it } from 'vitest';
import type { Edge, Node, Port, XY } from '../types/graph';
import { NODE_TYPES } from '../nodes/NodeTypes';
import { canvasDataFromState, normalizeCanvasData } from './canvasDocument';
import { GRID, NODE_WIDTH, ethernetLabelDepth, ethernetPortPitch, isEthernetSwitch, nodeHeight, nodeWidth, portDirection, portPosition, routeEdges, switchNameStripeY } from '../components/canvas/geometry';
import { alignNodesForCables, NODE_GAP, portsAreCompatible, useCanvasStore } from './canvasStore';

const port = (id: string, side: Port['side']): Port => ({ id, label: id, side, signalType: 'analog_audio' });
const node = (id: string, position: XY, side: Port['side']): Node => ({ id, label: id, category: 'Custom', headerColor: '#000', position, ports: [port(`${id}-port`, side)] });
const edge = (id: string, source: Node, target: Node): Edge => ({ id, sourceNodeId: source.id, sourcePortId: source.ports[0].id, targetNodeId: target.id, targetPortId: target.ports[0].id });
const byId = (nodes: Node[]) => new Map(nodes.map(item => [item.id, item]));
const overlap = (a: number, b: number, c: number, d: number) => Math.max(Math.min(a, b), Math.min(c, d)) < Math.min(Math.max(a, b), Math.max(c, d));
const routesOverlap = (a: XY[], b: XY[]) => a.slice(1).some((endA, i) => b.slice(1).some((endB, j) => {
  const startA = a[i], startB = b[j];
  return startA.x === endA.x && startB.x === endB.x
    ? startA.x === startB.x && overlap(startA.y, endA.y, startB.y, endB.y)
    : startA.y === endA.y && startB.y === endB.y && startA.y === startB.y && overlap(startA.x, endA.x, startB.x, endB.x);
}));

it('inserts mixed patch capabilities and non-Ethernet bidirectional switch sockets as configured', () => {
  const previous = useCanvasStore.getState();
  try {
    useCanvasStore.setState({ nodes: [], edges: [], past: [], future: [], transaction: null });
    const store = useCanvasStore.getState();
    store.addCustomNode('Custom patch', [{ label: 'SDI IN', signalType: 'sdi', position: 'left' }], [{ label: 'SDI OUT', signalType: 'sdi', position: 'right' }], { x: 0, y: 0 }, 'Patch Bays', 'patch', [{ label: 'SDI PATCH', signalType: 'sdi', position: 'left' }], undefined, 'patchbay');
    const patch = useCanvasStore.getState().nodes[0];
    expect(patch.ports.map(port => [port.side, port.position, port.signalType])).toEqual([
      ['input', 'left', 'sdi'], ['output', 'right', 'sdi'], ['bidirectional', 'left', 'sdi'],
    ]);
    store.addCustomNode('Mixed switch', [], [], { x: 720, y: 0 }, 'Infrastructure', 'mixed', [{ label: 'CTRL', signalType: 'gpio', position: 'top' }], undefined, 'ethernet-switch');
    expect(useCanvasStore.getState().nodes[1].ports[0]).toMatchObject({ side: 'bidirectional', position: 'top', signalType: 'gpio' });
    const reloaded = normalizeCanvasData(canvasDataFromState(useCanvasStore.getState()));
    expect(reloaded?.nodes.map(node => node.ports)).toEqual(useCanvasStore.getState().nodes.map(node => node.ports));
  } finally { useCanvasStore.setState(previous, true); }
});

describe('port compatibility', () => {
  it('accepts input/output and bidirectional pairs only', () => {
    expect(portsAreCompatible(port('out', 'output'), port('in', 'input'))).toBe(true);
    expect(portsAreCompatible(port('in', 'input'), port('both', 'bidirectional'))).toBe(true);
    expect(portsAreCompatible(port('out-a', 'output'), port('out-b', 'output'))).toBe(false);
  });

  it('refuses occupied inputs and used bidirectional ports instead of deleting cables, and warns on fan-out', () => {
    const previous = useCanvasStore.getState();
    const a = node('a', { x: 0, y: 0 }, 'output'), b = node('b', { x: 0, y: 200 }, 'output');
    const target = node('target', { x: 400, y: 0 }, 'input'), other = node('other', { x: 400, y: 200 }, 'input');
    const link = node('link', { x: 800, y: 0 }, 'bidirectional'), peer = node('peer', { x: 800, y: 200 }, 'bidirectional'), third = node('third', { x: 800, y: 400 }, 'bidirectional');
    try {
      useCanvasStore.setState({ nodes: [a, b, target, other, link, peer, third], edges: [], past: [], future: [] });
      const store = useCanvasStore.getState();
      expect(store.addEdge(a.id, a.ports[0].id, target.id, target.ports[0].id)).toBeUndefined();
      const first = useCanvasStore.getState().edges;
      expect(store.addEdge(b.id, b.ports[0].id, target.id, target.ports[0].id)).toMatch(/already has a cable/);
      expect(useCanvasStore.getState().edges).toEqual(first);
      // One output feeding two inputs is allowed, with a warning.
      expect(store.addEdge(a.id, a.ports[0].id, other.id, other.ports[0].id)).toMatch(/feeds 2 cables/);
      expect(useCanvasStore.getState().edges).toHaveLength(2);
      expect(store.addEdge(link.id, link.ports[0].id, peer.id, peer.ports[0].id)).toBeUndefined();
      expect(store.addEdge(third.id, third.ports[0].id, link.id, link.ports[0].id)).toMatch(/already has a cable/);
      expect(useCanvasStore.getState().edges).toHaveLength(3);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('does not connect a bidirectional port to itself on click', () => {
    const previous = useCanvasStore.getState();
    const both = node('both', { x: 0, y: 0 }, 'bidirectional');
    try {
      useCanvasStore.setState({ nodes: [both], edges: [] });
      useCanvasStore.getState().addEdge(both.id, both.ports[0].id, both.id, both.ports[0].id);
      expect(useCanvasStore.getState().edges).toEqual([]);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });
});

it('creates patch templates and renamed custom presets as bidirectional left/right sockets', () => {
  const previous = useCanvasStore.getState();
  try {
    useCanvasStore.setState({ nodes: [], edges: [], past: [], future: [], transaction: null });
    const store = useCanvasStore.getState();
    store.addNode('audio-patchbay-48', { x: 0, y: 0 });
    store.addNode('video-patchbay-32', { x: 0, y: 0 });
    const [audio, video] = useCanvasStore.getState().nodes;
    expect(audio.layout).toBe('patchbay'); expect(video.layout).toBe('patchbay');
    expect(audio.ports).toHaveLength(96); expect(video.ports).toHaveLength(64);
    expect(audio.ports.every(port => port.side === 'bidirectional')).toBe(true);
    expect(audio.ports[0]).toMatchObject({ label: 'IN 1', position: 'left' });
    expect(audio.ports[48]).toMatchObject({ label: 'OUT 1', position: 'right' });
    store.addCustomNode('Room', ['XLR 1-2'], ['ETH 1-2'], { x: 0, y: 0 }, 'Patch Bays');
    const room = useCanvasStore.getState().nodes.at(-1)!;
    expect(room.layout).toBe('patchbay'); expect(room.ports.map(port => port.side)).toEqual(Array(4).fill('bidirectional'));
    expect(room.ports.map(port => port.position)).toEqual(['left', 'left', 'right', 'right']);
    store.addCustomNode('Renamed', [], [], { x: 0, y: 0 }, 'Other', 'saved', [{ label: 'ETH 1', signalType: 'ethernet', position: 'right' }], undefined, 'patchbay');
    expect(useCanvasStore.getState().nodes.at(-1)).toMatchObject({ layout: 'patchbay', ports: [{ label: 'ETH 1', side: 'bidirectional', position: 'right' }] });
  } finally { useCanvasStore.setState(previous, true); }
});

describe('metadata layout boundaries', () => {
  const paths = ['updateNode', 'updateCatalogCategory', 'reassignCategory'] as const;
  it.each(paths)('%s materializes patch faces without rewriting ports or cables, and persists through rename/history', path => {
    const previous = useCanvasStore.getState();
    const room: Node = { ...node('room', { x: 0, y: 0 }, 'bidirectional'), catalogId: 'saved', ports: [
      { ...port('left', 'bidirectional'), signalType: 'ethernet', aliases: ['', 'Raw'], groupId: 'eth', position: 'left' },
      { ...port('right', 'bidirectional'), signalType: 'ethernet', position: 'right' },
      { ...port('legacy', 'output'), label: '  RAW  9  ', position: 'bottom' },
    ] };
    const target = node('target', { x: 480, y: 0 }, 'input'), cables = [edge('cable', room, target)];
    const apply = (category: string) => {
      const store = useCanvasStore.getState();
      if (path === 'updateNode') store.updateNode(room.id, { category, catalogId: 'renamed' });
      else if (path === 'updateCatalogCategory') store.updateCatalogCategory('saved', category);
      else store.reassignCategory(store.nodes[0].category, category);
    };
    try {
      useCanvasStore.setState({ nodes: [room, target], edges: cables, past: [], future: [], transaction: null, geometryRevision: 10 });
      expect(portDirection(room, room.ports[0])).toBe('south');
      apply('Patch Bays');
      const promoted = useCanvasStore.getState();
      expect(promoted.nodes[0].layout).toBe('patchbay');
      expect(promoted.nodes[0].ports).toBe(room.ports); expect(promoted.edges).toBe(cables);
      expect(promoted.geometryRevision).toBe(11); expect(promoted.past).toHaveLength(1);
      expect(room.ports.slice(0, 2).map(socket => portDirection(promoted.nodes[0], socket))).toEqual(['south', 'south']);
      apply('Renamed');
      expect(useCanvasStore.getState().nodes[0].layout).toBe('patchbay');
      expect(useCanvasStore.getState().geometryRevision).toBe(11);
      const loaded = normalizeCanvasData(JSON.parse(JSON.stringify(canvasDataFromState(useCanvasStore.getState()))))!;
      expect(loaded.nodes[0].layout).toBe('patchbay'); expect(loaded.nodes[0].ports).toEqual(room.ports); expect(loaded.edges).toEqual(cables);
      useCanvasStore.getState().undo(); useCanvasStore.getState().undo();
      expect(useCanvasStore.getState().nodes[0]).toEqual(room);
      useCanvasStore.getState().redo(); expect(useCanvasStore.getState().nodes[0].layout).toBe('patchbay');
    } finally { useCanvasStore.setState(previous, true); }
  });

  it.each(paths)('%s preserves explicit and inferred old families on rename, but leaves ordinary metadata ordinary', path => {
    const previous = useCanvasStore.getState();
    try {
      for (const old of [
        { category: 'Patch Bays', catalogId: 'saved', layout: undefined },
        { category: 'Custom', catalogId: 'audio-patchbay-48', layout: undefined },
        { category: 'Custom', catalogId: 'ethernet-switch', layout: undefined },
        { category: 'Custom', catalogId: 'saved', layout: 'patchbay' as const },
        { category: 'Custom', catalogId: 'saved', layout: 'ethernet-switch' as const },
        { category: 'Custom', catalogId: 'saved', layout: undefined },
      ]) {
        const device = { ...node('device', { x: 0, y: 0 }, 'output'), ...old };
        useCanvasStore.setState({ nodes: [device], edges: [], past: [], future: [], transaction: null, geometryRevision: 20 });
        const store = useCanvasStore.getState();
        if (path === 'updateNode') store.updateNode(device.id, { category: 'Renamed', catalogId: 'new' });
        else if (path === 'updateCatalogCategory') store.updateCatalogCategory(old.catalogId, 'Renamed');
        else store.reassignCategory(old.category, 'Renamed');
        const expected = old.layout ?? (old.category === 'Patch Bays' || old.catalogId === 'audio-patchbay-48' ? 'patchbay' : old.catalogId === 'ethernet-switch' ? 'ethernet-switch' : undefined);
        expect(useCanvasStore.getState().nodes[0].layout).toBe(expected);
        expect(useCanvasStore.getState().nodes[0].ports).toBe(device.ports);
        expect(useCanvasStore.getState().geometryRevision).toBe(20 + Number(expected !== old.layout));
      }
    } finally { useCanvasStore.setState(previous, true); }
  });
});

describe('routing invalidation', () => {
  it('increments geometry revision only for routing-relevant node edits', () => {
    const previous = useCanvasStore.getState();
    const device = node('device', { x: 0, y: 0 }, 'output');
    try {
      useCanvasStore.setState({ nodes: [device], edges: [], past: [], future: [], geometryRevision: 10 });
      const store = useCanvasStore.getState();
      store.updateNode(device.id, { label: 'Renamed', notes: 'Notes', category: 'Audio', headerColor: '#fff', space: 'Studio' });
      expect(useCanvasStore.getState().geometryRevision).toBe(10);

      store.updateNode(device.id, { position: { x: GRID, y: 0 } });
      expect(useCanvasStore.getState().geometryRevision).toBe(11);
      store.updateNode(device.id, { ports: [{ ...device.ports[0], label: 'Long connector label' }] });
      expect(useCanvasStore.getState().geometryRevision).toBe(12);
      store.updateNode(device.id, { ethernetFace: 'top' });
      expect(useCanvasStore.getState().geometryRevision).toBe(13);
      store.updateNode(device.id, { ethernetFace: 'top' });
      expect(useCanvasStore.getState().geometryRevision).toBe(13);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('invalidates routes for topology, waypoints, and transient movement', () => {
    const previous = useCanvasStore.getState();
    const source = node('source', { x: 0, y: 0 }, 'output'), target = node('target', { x: 400, y: 0 }, 'input');
    try {
      useCanvasStore.setState({ nodes: [source, target], edges: [], past: [], future: [], geometryRevision: 20, draggingNodeId: source.id });
      const store = useCanvasStore.getState();
      store.addEdge(source.id, source.ports[0].id, target.id, target.ports[0].id);
      expect(useCanvasStore.getState().geometryRevision).toBe(21);
      const cableId = useCanvasStore.getState().edges[0].id;
      store.setEdgeWaypoints(cableId, [{ x: 101, y: 99 }]);
      expect(useCanvasStore.getState().geometryRevision).toBe(22);
      store.setEdgeWaypoints(cableId, [{ x: 101, y: 99 }]);
      expect(useCanvasStore.getState().geometryRevision).toBe(22);
      store.resetEdgeRoute(cableId);
      expect(useCanvasStore.getState().geometryRevision).toBe(23);
      store.moveNodeTransient(source.id, { x: GRID, y: GRID });
      expect(useCanvasStore.getState().geometryRevision).toBe(24);
      store.finishNodeDrag(source.id, { x: GRID, y: GRID });
      expect(useCanvasStore.getState().geometryRevision).toBe(24);
      expect(useCanvasStore.getState().draggingNodeId).toBeNull();
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('commits many drag frames as one undoable transaction', () => {
    const previous = useCanvasStore.getState();
    const device = node('device', { x: 0, y: 0 }, 'output');
    try {
      useCanvasStore.setState({ nodes: [device], edges: [], past: [], future: [], transaction: null, geometryRevision: 40, draggingNodeId: device.id });
      const store = useCanvasStore.getState();
      store.beginTransaction();
      for (let i = 1; i <= 20; i++) store.moveNodeTransient(device.id, { x: i * GRID, y: 0 });
      expect(useCanvasStore.getState().past).toHaveLength(0);
      store.finishNodeDrag(device.id);
      expect(useCanvasStore.getState().past).toHaveLength(1);
      const finalPosition = useCanvasStore.getState().nodes[0].position;
      store.undo();
      expect(useCanvasStore.getState().nodes[0].position).toEqual(device.position);
      store.redo();
      expect(useCanvasStore.getState().nodes[0].position).toEqual(finalPosition);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('does not create history for no-op space and alignment actions', () => {
    const previous = useCanvasStore.getState();
    try {
      useCanvasStore.setState({ nodes: [], edges: [], spaces: [{ name: 'Studio', color: '#fff' }], past: [], future: [], transaction: null });
      useCanvasStore.getState().updateSpace('Studio', { color: '#fff' });
      useCanvasStore.getState().autoAlign();
      expect(useCanvasStore.getState().past).toHaveLength(0);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('does not reroute metadata-only undo but reroutes geometry undo', () => {
    const previous = useCanvasStore.getState();
    const device = node('device', { x: 0, y: 0 }, 'output');
    try {
      useCanvasStore.setState({ nodes: [device], edges: [], past: [], future: [], geometryRevision: 30 });
      useCanvasStore.getState().updateNode(device.id, { label: 'Metadata' });
      useCanvasStore.getState().undo();
      expect(useCanvasStore.getState().geometryRevision).toBe(30);

      useCanvasStore.getState().updateNode(device.id, { position: { x: GRID, y: 0 } });
      expect(useCanvasStore.getState().geometryRevision).toBe(31);
      useCanvasStore.getState().undo();
      expect(useCanvasStore.getState().geometryRevision).toBe(32);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });
});

describe('manual cable duplication', () => {
  it('moves waypoints with copied and imported nodes', () => {
    const previous = useCanvasStore.getState();
    const source = node('source', { x: 0, y: 0 }, 'output');
    const target = node('target', { x: 480, y: 0 }, 'input');
    const cable = { ...edge('manual', source, target), waypoints: [{ x: 300, y: 240 }] };
    try {
      useCanvasStore.setState({ nodes: [source, target], edges: [cable], spaces: [], vlans: [], past: [], future: [] });
      useCanvasStore.getState().pasteNodes([source, target], [cable], { x: 48, y: 48 });
      const pasted = useCanvasStore.getState();
      const pastedSource = pasted.nodes.find(item => item.id === pasted.edges[1].sourceNodeId)!;
      expect(pasted.edges[1].waypoints).toEqual([{ x: 300 + pastedSource.position.x, y: 240 + pastedSource.position.y }]);

      useCanvasStore.getState().importCanvas({ nodes: [source, target], edges: [cable], spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const imported = useCanvasStore.getState(), importedEdge = imported.edges.at(-1)!;
      const importedSource = imported.nodes.find(item => item.id === importedEdge.sourceNodeId)!;
      expect(importedEdge.waypoints).toEqual([{ x: 300 + importedSource.position.x, y: 240 + importedSource.position.y }]);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });
});

describe('canvas selection', () => {
  it('adds and removes nodes from a shift-click selection', () => {
    const previous = useCanvasStore.getState();
    try {
      useCanvasStore.setState({ selectedNodeId: null, selectedNodeIds: [] });
      useCanvasStore.getState().selectNode('a');
      useCanvasStore.getState().selectNode('b', true);
      expect(useCanvasStore.getState().selectedNodeIds).toEqual(['a', 'b']);
      expect(useCanvasStore.getState().selectedNodeId).toBeNull();
      useCanvasStore.getState().selectNode('a', true);
      expect(useCanvasStore.getState().selectedNodeIds).toEqual(['b']);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });
});

describe('VLAN management', () => {
  it('creates selectable VLANs and assigns only Ethernet components', () => {
    const previous = useCanvasStore.getState();
    const networked: Node = { ...node('networked', { x: 0, y: 0 }, 'bidirectional'), ports: [{ id: 'eth', label: 'ETH', side: 'bidirectional', signalType: 'ethernet' }] };
    const analog = node('analog', { x: 240, y: 0 }, 'input');
    try {
      useCanvasStore.setState({ nodes: [networked, analog], edges: [], spaces: [], vlans: [], selectedNodeId: networked.id, selectedNodeIds: [networked.id], selectedEdgeId: null, selectedVlanId: null, past: [], future: [], transaction: null, geometryRevision: 50 });
      const store = useCanvasStore.getState();
      store.addVlan(10, 'Control', '#22c55e');
      store.addVlan(20, 'Media', '#8b5cf6');
      store.addVlan(10, 'Duplicate');
      const [control, media] = useCanvasStore.getState().vlans;
      expect(useCanvasStore.getState().vlans).toHaveLength(2);
      expect(useCanvasStore.getState().geometryRevision).toBe(50);

      store.setNodeVlanAssignment(networked.id, control.id, true);
      store.setNodeVlanAssignment(networked.id, media.id, true);
      store.setNodeVlanAssignment(analog.id, control.id, true);
      expect(useCanvasStore.getState().nodes.find(item => item.id === networked.id)?.vlanIds).toEqual([control.id, media.id]);
      expect(useCanvasStore.getState().nodes.find(item => item.id === analog.id)?.vlanIds).toBeUndefined();
      expect(useCanvasStore.getState().geometryRevision).toBe(50);

      store.selectVlan(control.id);
      expect(useCanvasStore.getState()).toMatchObject({ selectedVlanId: control.id, selectedNodeId: null, selectedNodeIds: [], selectedEdgeId: null });
      store.selectNode(networked.id);
      expect(useCanvasStore.getState().selectedVlanId).toBeNull();

      store.deleteVlan(control.id);
      expect(useCanvasStore.getState().nodes.find(item => item.id === networked.id)?.vlanIds).toEqual([media.id]);
      store.undo();
      expect(useCanvasStore.getState().vlans.some(vlan => vlan.id === control.id)).toBe(true);
      expect(useCanvasStore.getState().nodes.find(item => item.id === networked.id)?.vlanIds).toEqual([control.id, media.id]);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('merges imported VLAN tags and remaps imported assignments', () => {
    const previous = useCanvasStore.getState();
    const imported: Node = { ...node('imported', { x: 0, y: 0 }, 'bidirectional'), ports: [{ id: 'eth', label: 'ETH', side: 'bidirectional', signalType: 'ethernet' }], vlanIds: ['incoming-control', 'incoming-media'] };
    try {
      useCanvasStore.setState({ nodes: [], edges: [], spaces: [], vlans: [{ id: 'existing-control', tag: 10, name: 'Existing control', color: '#22c55e' }], past: [], future: [], transaction: null });
      useCanvasStore.getState().importCanvas({
        nodes: [imported], edges: [], spaces: [], viewport: { x: 0, y: 0, zoom: 1 },
        vlans: [{ id: 'incoming-control', tag: 10, name: 'Imported control', color: '#000000' }, { id: 'incoming-media', tag: 20, name: 'Media', color: '#8b5cf6' }],
      });
      const state = useCanvasStore.getState(), media = state.vlans.find(vlan => vlan.tag === 20)!;
      expect(state.vlans).toHaveLength(2);
      expect(state.vlans.find(vlan => vlan.tag === 10)?.id).toBe('existing-control');
      expect(state.nodes[0].vlanIds).toEqual(['existing-control', media.id]);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('clears VLAN assignments when the last Ethernet port is removed', () => {
    const previous = useCanvasStore.getState();
    const networked: Node = { ...node('networked', { x: 0, y: 0 }, 'bidirectional'), ports: [{ id: 'eth', label: 'ETH', side: 'bidirectional', signalType: 'ethernet' }], vlanIds: ['control'] };
    try {
      useCanvasStore.setState({ nodes: [networked], edges: [], vlans: [{ id: 'control', tag: 10, name: 'Control', color: '#22c55e' }], past: [], future: [], transaction: null, geometryRevision: 60 });
      useCanvasStore.getState().updateNode(networked.id, { ports: [{ ...networked.ports[0], signalType: 'analog_audio' }] });
      expect(useCanvasStore.getState().nodes[0].vlanIds).toBeUndefined();
      expect(useCanvasStore.getState().geometryRevision).toBe(61);
      useCanvasStore.getState().undo();
      expect(useCanvasStore.getState().nodes[0].vlanIds).toEqual(['control']);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });
});

describe('cable-first auto alignment', () => {
  it('keeps allocated spaces contiguous without top-aligning their components', () => {
    const isolated = { ...node('isolated', { x: 0, y: 0 }, 'output'), space: 'Studio' };
    const source = { ...node('source', { x: 0, y: 480 }, 'output'), space: 'Studio' };
    const target = { ...node('target', { x: 500, y: 0 }, 'input'), space: 'Control' };
    const aligned = alignNodesForCables([isolated, source, target], [edge('cross-space', source, target)], [{ name: 'Studio', color: '#000' }, { name: 'Control', color: '#fff' }]);
    const nodes = byId(aligned), studio = aligned.filter(item => item.space === 'Studio'), control = aligned.filter(item => item.space === 'Control');

    expect(Math.max(...studio.map(item => item.position.x + NODE_WIDTH)) + GRID * 3).toBeLessThanOrEqual(Math.min(...control.map(item => item.position.x)));
    expect(aligned.every(item => ['Studio', 'Control'].includes(item.space!))).toBe(true);
    expect(portPosition(nodes.get('source')!, source.ports[0].id).y).toBe(portPosition(nodes.get('target')!, target.ports[0].id).y);
    expect(nodes.get('target')!.position.y).toBeGreaterThan(nodes.get('isolated')!.position.y);
  });

  it('provides an ethernet switch template with bidirectional ports', () => {
    const template = NODE_TYPES.find(item => item.id === 'ethernet-switch');
    expect(template?.layout).toBe('ethernet-switch');
    expect(template?.defaultBidirectional).toEqual(['ETH 1-24']);
    expect(template?.defaultInputs).toEqual([]);
    expect(template?.defaultOutputs).toEqual([]);
  });

  it('creates ethernet switches with bottom ports and a top name stripe by default', () => {
    const previous = useCanvasStore.getState();
    try {
      useCanvasStore.setState({ nodes: [], edges: [] });
      useCanvasStore.getState().addNode('ethernet-switch', { x: 0, y: 0 });
      const switchNode = useCanvasStore.getState().nodes[0];

      expect(switchNode.layout).toBe('ethernet-switch');
      expect(switchNode.ports).toHaveLength(24);
      expect(switchNode.ports.every(item => item.side === 'bidirectional' && item.position === 'bottom' && item.signalType === 'ethernet')).toBe(true);
      expect(switchNode.ports.every(item => portDirection(switchNode, item) === 'south')).toBe(true);
      expect(switchNameStripeY(switchNode)).toBe(0);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });

  it('lays legacy Ethernet switch ports across one bottom rail and expands horizontally', () => {
    const ports = Array.from({ length: 24 }, (_, i): Port => ({ id: `eth-${i}`, label: `ETH ${i + 1}`, side: 'bidirectional', position: i < 12 ? 'top' : 'bottom', signalType: 'ethernet' }));
    const switchNode: Node = { ...node('switch', { x: 0, y: 0 }, 'output'), ports, layout: 'ethernet-switch' };
    const top = portPosition(switchNode, 'eth-0'), bottom = portPosition(switchNode, 'eth-23');

    expect(isEthernetSwitch(switchNode)).toBe(true);
    expect(nodeWidth(switchNode)).toBeGreaterThan(NODE_WIDTH);
    expect(nodeHeight(switchNode)).toBe(100);
    expect(portDirection(switchNode, ports[0])).toBe('south');
    expect(portDirection(switchNode, ports[23])).toBe('south');
    expect(top.y).toBe(switchNode.position.y + nodeHeight(switchNode));
    expect(bottom.y).toBe(switchNode.position.y + nodeHeight(switchNode));
    expect(bottom.x).toBeGreaterThan(top.x);
    expect(ethernetPortPitch(switchNode)).toBe(GRID);
    expect(bottom.x - top.x).toBe(ethernetPortPitch(switchNode) * 23);
    expect(top.x + bottom.x).toBe(nodeWidth(switchNode));
    expect(switchNameStripeY(switchNode)).toBe(0);
    const target: Node = { ...node('target', { x: nodeWidth(switchNode) + GRID * 4, y: 0 }, 'input'), ports: [{ id: 'in', label: 'IN', side: 'bidirectional', position: 'top', signalType: 'ethernet' }], layout: 'ethernet-switch' };
    const route = routeEdges([{ id: 'network', source: top, target: portPosition(target, 'in'), sourceNodeId: switchNode.id, targetNodeId: target.id, sourceSide: 'south', targetSide: 'south' }], [switchNode, target])[0];
    expect(route.points[0]).toEqual(top);
    expect(route.points.at(-1)).toEqual(portPosition(target, 'in'));
    expect(route.points.slice(1).every((point, i) => point.x === route.points[i].x || point.y === route.points[i].y)).toBe(true);
  });

  it('keeps switch connector spacing consistent for long I/O labels', () => {
    const ports: Port[] = ['MANAGEMENT NETWORK A', 'MANAGEMENT NETWORK B'].map((label, i) => ({ id: `long-${i}`, label, side: 'bidirectional', position: 'top', signalType: 'ethernet' }));
    const switchNode: Node = { ...node('long-label-switch', { x: 0, y: 0 }, 'output'), layout: 'ethernet-switch', ports };
    const distance = portPosition(switchNode, ports[1].id).x - portPosition(switchNode, ports[0].id).x;

    expect(ethernetPortPitch(switchNode)).toBe(GRID);
    expect(distance).toBe(GRID);
    expect(nodeHeight(switchNode)).toBe(100);
    expect(ethernetLabelDepth(switchNode)).toBe(GRID * 2);
  });

  it('moves the switch name stripe away from a single occupied connector rail', () => {
    const topOnly: Node = { ...node('top', { x: 0, y: 0 }, 'output'), layout: 'ethernet-switch', ports: [{ id: 'top-port', label: 'ETH', side: 'bidirectional', position: 'top', signalType: 'ethernet' }] };
    const bottomOnly: Node = { ...topOnly, id: 'bottom', ports: [{ ...topOnly.ports[0], id: 'bottom-port', position: 'bottom' }] };

    expect(portPosition(topOnly, 'top-port').x).toBe(nodeWidth(topOnly) / 2);
    expect(portPosition(bottomOnly, 'bottom-port').x).toBe(nodeWidth(bottomOnly) / 2);
    expect(nodeHeight(topOnly)).toBe(100);
    expect(switchNameStripeY(topOnly)).toBe(0);
    expect(switchNameStripeY(bottomOnly)).toBe(0);
  });

  it('places ethernet ports on the bottom of non-switch components', () => {
    const ethernet: Port = { id: 'network', label: 'CONTROL', side: 'input', signalType: 'ethernet' };
    const device: Node = { ...node('device', { x: 120, y: 240 }, 'output'), ports: [ethernet, port('audio', 'output')] };
    const position = portPosition(device, ethernet.id);

    expect(isEthernetSwitch(device)).toBe(false);
    expect(portDirection(device, ethernet)).toBe('south');
    expect(position.y).toBe(device.position.y + nodeHeight(device));
    expect(position.x).toBe(device.position.x + nodeWidth(device) / 2);
  });

  it('keeps two snap spaces between components in the same column', () => {
    const first = node('first', { x: 0, y: 0 }, 'output'), second = node('second', { x: 0, y: 0 }, 'output');
    const aligned = alignNodesForCables([first, second], []);
    const ordered = [...aligned].sort((a, b) => a.position.y - b.position.y);

    expect(NODE_GAP).toBe(GRID * 2);
    expect(ordered[1].position.y - (ordered[0].position.y + nodeHeight(ordered[0]))).toBe(GRID * 2);
  });

  it('aligns connected ports instead of pulling every column to the top component', () => {
    const isolated = node('isolated', { x: 0, y: 0 }, 'output');
    const source = node('source', { x: 0, y: 480 }, 'output');
    const target = node('target', { x: 500, y: 480 }, 'input');
    const aligned = byId(alignNodesForCables([isolated, source, target], [edge('cable', source, target)]));
    const alignedSource = aligned.get('source')!, alignedTarget = aligned.get('target')!;

    expect(alignedTarget.position.y).toBeGreaterThan(isolated.position.y + NODE_GAP);
    expect(portPosition(alignedSource, alignedSource.ports[0].id).y).toBe(portPosition(alignedTarget, alignedTarget.ports[0].id).y);
  });

  it('orders components from their connections so independent cables become clear direct runs', () => {
    const upperSource = node('upper-source', { x: 0, y: 0 }, 'output');
    const lowerSource = node('lower-source', { x: 0, y: 480 }, 'output');
    const wrongUpperTarget = node('lower-target', { x: 500, y: 0 }, 'input');
    const wrongLowerTarget = node('upper-target', { x: 500, y: 480 }, 'input');
    const edges = [edge('upper', upperSource, wrongLowerTarget), edge('lower', lowerSource, wrongUpperTarget)];
    const aligned = alignNodesForCables([upperSource, lowerSource, wrongUpperTarget, wrongLowerTarget], edges);
    const nodes = byId(aligned);
    const routes = routeEdges(edges.map(item => ({
      id: item.id,
      source: portPosition(nodes.get(item.sourceNodeId)!, item.sourcePortId),
      target: portPosition(nodes.get(item.targetNodeId)!, item.targetPortId),
      sourceNodeId: item.sourceNodeId,
      targetNodeId: item.targetNodeId,
    })), aligned);

    expect(routes.every(route => route.points.length === 2)).toBe(true);
    for (const item of edges) expect(portPosition(nodes.get(item.sourceNodeId)!, item.sourcePortId).y).toBe(portPosition(nodes.get(item.targetNodeId)!, item.targetPortId).y);
  });

  it('widens busy cable corridors instead of compressing their lanes', () => {
    const source: Node = { ...node('source', { x: 0, y: 240 }, 'output'), ports: Array.from({ length: 10 }, (_, i) => port(`out-${i}`, 'output')) };
    const target: Node = { ...node('target', { x: 500, y: 240 }, 'input'), ports: Array.from({ length: 10 }, (_, i) => port(`in-${i}`, 'input')) };
    const edges: Edge[] = source.ports.map((item, i) => ({ id: `cable-${i}`, sourceNodeId: source.id, sourcePortId: item.id, targetNodeId: target.id, targetPortId: target.ports[i].id }));
    const alignedNodes = alignNodesForCables([source, target], edges), aligned = byId(alignedNodes);
    const routes = routeEdges(edges.map(item => ({
      id: item.id,
      source: portPosition(aligned.get('source')!, item.sourcePortId),
      target: portPosition(aligned.get('target')!, item.targetPortId),
      sourceNodeId: item.sourceNodeId,
      targetNodeId: item.targetNodeId,
    })), alignedNodes);

    expect(aligned.get('target')!.position.x - aligned.get('source')!.position.x - NODE_WIDTH).toBe(144);
    expect(routes.every(route => route.points.length > 1)).toBe(true);
    for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) expect(routesOverlap(routes[i].points, routes[j].points)).toBe(false);
  });
});

describe('routing mode', () => {
  it('is saved with the document and invalidates routes when it changes', () => {
    const store = useCanvasStore.getState();
    store.setRouting('automatic');
    const revision = useCanvasStore.getState().geometryRevision;
    useCanvasStore.getState().setRouting('manual');
    expect(useCanvasStore.getState().geometryRevision).toBe(revision + 1);
    expect(canvasDataFromState(useCanvasStore.getState()).routing).toBe('manual');
    useCanvasStore.getState().setRouting('manual');
    expect(useCanvasStore.getState().geometryRevision).toBe(revision + 1);
    useCanvasStore.getState().loadShared({ nodes: [], edges: [], spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 }, routing: 'automatic' });
    expect(useCanvasStore.getState().routing).toBe('automatic');
  });
});

describe('project size limits', () => {
  const device = (i: number): Node => ({ id: `d${i}`, label: `D${i}`, category: 'Custom', headerColor: '#000', position: { x: i * 300, y: 0 }, ports: [{ id: 'out', label: 'OUT', side: 'output', signalType: 'sdi' }, { id: 'in', label: 'IN', side: 'input', signalType: 'sdi' }] });
  it('refuses additions past 500 devices or 2000 cables without changing the document', () => {
    const nodes = Array.from({ length: 500 }, (_, i) => device(i));
    useCanvasStore.getState().loadShared({ nodes, edges: [], spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
    const before = useCanvasStore.getState().nodes;
    useCanvasStore.getState().addNode(NODE_TYPES[0].id, { x: 0, y: 600 });
    expect(useCanvasStore.getState().nodes).toBe(before);
    expect(useCanvasStore.getState().notice).toMatch(/up to 500 devices; this would make 501/);
    useCanvasStore.getState().clearNotice();
    useCanvasStore.getState().pasteNodes([device(0)], [], { x: 0, y: 600 });
    expect(useCanvasStore.getState().nodes).toBe(before);
    expect(useCanvasStore.getState().notice).toMatch(/500 devices/);

    const edges = Array.from({ length: 2000 }, (_, i) => ({ id: `e${i}`, sourceNodeId: `d${i % 500}`, sourcePortId: 'out', targetNodeId: `d${(i + 1) % 500}`, targetPortId: 'in' }));
    useCanvasStore.getState().loadShared({ nodes: nodes.slice(0, 400), edges: edges.filter(edge => Number(edge.sourceNodeId.slice(1)) < 399), spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
    useCanvasStore.setState({ edges });
    expect(useCanvasStore.getState().addEdge('d0', 'out', 'd450', 'in')).toBeUndefined(); // d450 does not exist in this document
    expect(useCanvasStore.getState().addEdge('d0', 'out', 'd5', 'in')).toMatch(/up to 2,000 cables; this would make 2,001/);
  });
});
