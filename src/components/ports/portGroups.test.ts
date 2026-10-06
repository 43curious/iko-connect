import { afterEach, describe, expect, it } from 'vitest';
import type { Edge, Node, Port } from '../../types/graph';
import { useCanvasStore } from '../../store/canvasStore';
import { reverseCable } from '../../graph/connections';
import { groupCapability, groupLivePorts, liveGroupsBySide, moveGroups, moveLivePorts, transferGroup } from './portGroups';
import type { Column, GroupMove, Columns } from './portGroups';

const move = (from: Column, index: number, to: Column, boundary: number): GroupMove => ({ from: { side: from, index }, to: { side: to, boundary } });
const groups: Columns<string> = { input: ['a', 'b', 'c'], output: ['d'] };
describe('two-column insertion boundaries', () => {
  it.each([
    [move('input', 1, 'output', 0), { input: ['a', 'c'], output: ['b', 'd'] }],
    [move('input', 0, 'output', 1), { input: ['b', 'c'], output: ['d', 'a'] }],
    [move('input', 2, 'input', 0), { input: ['c', 'a', 'b'], output: ['d'] }],
    [move('input', 0, 'input', 3), { input: ['b', 'c', 'a'], output: ['d'] }],
    [move('input', 2, 'input', 1), { input: ['a', 'c', 'b'], output: ['d'] }],
  ])('transfers without mutating the original', (operation, expected) => {
    expect(transferGroup(groups, operation)).toEqual(expected);
    expect(groups).toEqual({ input: ['a', 'b', 'c'], output: ['d'] });
  });
  it.each([
    move('input', -1, 'output', 0), move('input', 3, 'output', 0), move('input', 0, 'output', -1),
    move('input', 0, 'output', 2), move('input', 0.5, 'output', 0), move('input', 0, 'output', NaN),
    move('input', 1, 'input', 1), move('input', 1, 'input', 2),
  ])('preserves identity for invalid and no-op moves', operation => expect(transferGroup(groups, operation)).toBe(groups));
  it('retains full drafts on reorder and moves switch faces without changing capability', () => {
    const draft = { side: 'bidirectional' as const, type: '  ETH  ', amount: 12, signalType: 'ethernet' as const, position: 'top' as const, aliases: ['uplink'], groupId: 'draft' };
    const original = { input: [draft], output: [] };
    expect(transferGroup(original, move('input', 0, 'output', 0)).output[0]).toBe(draft);
    expect(moveGroups(original, move('input', 0, 'output', 0), 'ethernet-switch').output[0]).toEqual({ ...draft, position: 'bottom' });
    expect(original.input[0]).toBe(draft);
  });
});

const port = (id: string, side: Port['side'], patch: Partial<Port> = {}): Port => ({ id, side, label: '  RAW  9  ', signalType: 'analog_audio', aliases: ['', 'Alias'], ...patch });
const node = (id: string, ports: Port[], layout?: Node['layout']): Node => ({ id, label: id, category: 'Custom', headerColor: '#000', position: { x: 0, y: 0 }, ports, layout });
const cable = (id: string, source: Node, target: Node): Edge => ({ id, sourceNodeId: source.id, sourcePortId: source.ports[0].id, targetNodeId: target.id, targetPortId: target.ports[0].id, label: 'untouched', waypoints: [{ x: 50, y: 33 }] });
const initial = useCanvasStore.getState();
afterEach(() => useCanvasStore.setState(initial, true));
const install = (nodes: Node[], edges: Edge[] = []) => useCanvasStore.setState({ nodes, edges, past: [], future: [], transaction: null });
const commit = (nodeId: string, operation: GroupMove, ids: string[]) => {
  const state = useCanvasStore.getState();
  const result = moveLivePorts(state.nodes, state.edges, nodeId, operation, ids);
  if (Array.isArray(result)) { state.commitTransaction(); state.updateNode(nodeId, { ports: result }); }
  return result;
};

describe('live transfers and history', () => {
  it.each(['input', 'output', 'bidirectional'] as const)('projects and physically moves legacy switch %s ports without changing roles or cables', side => {
    for (const position of [undefined, 'top', 'bottom', 'right'] as const) {
      const raw = port('raw', side, { position, signalType: 'power', groupId: 'raw' });
      const neighbor = port('neighbor', side, { position, label: '  OTHER  7  ', groupId: 'other' });
      const device = node('device', [raw, neighbor], 'ethernet-switch');
      const target = node('target', [port('target', side === 'input' ? 'output' : 'input', { signalType: raw.signalType })]);
      const edges = [side === 'input' ? cable('e', target, device) : cable('e', device, target)];
      install([device, target], edges);
      const from = position === 'bottom' ? 'output' : 'input', to = from === 'input' ? 'output' : 'input';
      expect(liveGroupsBySide(device.ports, device.layout)[from].map(group => group.ids)).toEqual([['raw'], ['neighbor']]);
      const reordered = moveLivePorts([device, target], edges, device.id, move(from, 0, from, 2), ['raw']);
      expect(reordered).toEqual([neighbor, raw]);
      expect(Array.isArray(reordered) && reordered[1]).toBe(raw);
      const moved = commit(device.id, move(from, 0, to, 0), ['raw']);
      expect(Array.isArray(moved) && moved.find(socket => socket.id === raw.id)).toEqual({ ...raw, position: to === 'input' ? 'top' : 'bottom' });
      expect(useCanvasStore.getState().edges).toEqual(edges);
      expect(useCanvasStore.getState().edges[0]).toBe(edges[0]);
      expect(liveGroupsBySide(useCanvasStore.getState().nodes[0].ports, device.layout)[to][0].ids).toEqual(['raw']);
      expect(device.ports).toEqual([raw, neighbor]);
    }
  });
  it('keeps legacy switch Ethernet groups in the bottom column and rejects moves to the top', () => {
    const socket = port('ethernet', 'bidirectional', { position: 'top', signalType: 'ethernet' });
    const device = node('switch', [socket], 'ethernet-switch');
    install([device]);
    expect(liveGroupsBySide(device.ports, device.layout).input).toEqual([]);
    expect(liveGroupsBySide(device.ports, device.layout).output[0].ids).toEqual([socket.id]);
    expect(commit(device.id, move('output', 0, 'input', 0), [socket.id])).toMatch(/bottom/);
    expect(useCanvasStore.getState().nodes[0]).toBe(device);
    expect(useCanvasStore.getState().past).toEqual([]);
  });
  it('preserves raw bidirectional fields and cables, with distinct groups and undo/redo', () => {
    const a = port('a', 'bidirectional', { position: 'left' }), b = port('b', 'bidirectional', { label: '  RAW  17  ', position: 'left' }), c = port('c', 'bidirectional', { position: 'right' });
    const device = node('device', [a, b, c], 'patchbay'), target = node('target', [port('t', 'input')]), edge = cable('e', device, target);
    install([device, target], [edge]);
    const result = commit(device.id, move('input', 0, 'output', 0), ['a', 'b']);
    expect(result).toEqual([{ ...a, position: 'right', groupId: 'a' }, { ...b, position: 'right', groupId: 'a' }, c]);
    expect(Array.isArray(result) && groupLivePorts(result).map(group => group.ids)).toEqual([['a', 'b'], ['c']]);
    expect(useCanvasStore.getState().edges).toEqual([edge]);
    expect(useCanvasStore.getState().past).toHaveLength(1);
    useCanvasStore.getState().undo(); expect(useCanvasStore.getState().nodes[0]).toEqual(device);
    useCanvasStore.getState().redo(); expect(useCanvasStore.getState().nodes[0].ports).toEqual(result);
  });
  it.each(['shared', undefined])('rejects destination identity collisions (%s)', groupId => {
    const a = port('a', 'bidirectional', { position: 'left', groupId }), b = port('b', 'bidirectional', { position: 'right', groupId: groupId ?? 'a' });
    install([node('device', [a, b])]);
    const before = useCanvasStore.getState();
    expect(commit('device', move('input', 0, 'output', 1), ['a'])).toMatch(/identity/);
    expect(useCanvasStore.getState().nodes).toBe(before.nodes);
    expect(useCanvasStore.getState().past).toBe(before.past);
  });
  it('reorders legacy directional patch groups without changing metadata or fan-out', () => {
    const a = port('a', 'output', { label: 'LEFT 7' }), b = port('b', 'output', { label: 'RIGHT 9' });
    const source = node('s', [a, b], 'patchbay'), t = node('t', [port('t1', 'input')]), u = node('u', [port('u1', 'input')]);
    const edges = [cable('e', source, t), cable('f', source, u)];
    install([source, t, u], edges);
    commit('s', move('output', 0, 'output', 2), ['a']);
    expect(useCanvasStore.getState().nodes[0].ports).toEqual([b, a]);
    expect(useCanvasStore.getState().nodes[0].ports[1]).toBe(a);
    expect(useCanvasStore.getState().edges).toEqual(edges);
  });
  it('changes a directional patch group while keeping cables attached', () => {
    const source = node('s', [port('s1', 'output', { groupId: 'existing' })], 'patchbay'), target = node('t', [port('t1', 'input')]);
    const edge = cable('e', source, target); install([source, target], [edge]);
    expect(commit('s', move('output', 0, 'input', 0), ['s1'])).toEqual([{ ...source.ports[0], side: 'input', position: 'left' }]);
    expect(useCanvasStore.getState().edges).toEqual([reverseCable(edge)]);
  });
  it.each(['direction', 'capacity', 'signal'] as const)('allows direction changes with existing %s conflicts and retains cables through undo/redo', reason => {
    const source = node('s', [port('s1', 'output')], reason === 'direction' ? undefined : 'patchbay');
    const target = node('t', [port('t1', 'input', reason === 'signal' ? { signalType: 'ethernet' } : {})]), second = node('u', [port('u1', 'input')]);
    const edges = [cable('e', source, target), ...(reason === 'capacity' ? [cable('f', source, second)] : [])];
    install([source, target, second], edges);
    const result = commit('s', move('output', 0, 'input', 0), ['s1']);
    expect(Array.isArray(result) && result[0].side).toBe('input');
    const after = useCanvasStore.getState();
    expect(after.edges).toEqual(edges.map(reverseCable));
    expect(after.past).toHaveLength(1);
    after.undo(); expect(useCanvasStore.getState().nodes[0]).toEqual(source);
    expect(useCanvasStore.getState().edges).toEqual(edges);
    after.redo(); expect(useCanvasStore.getState().nodes[0].ports).toEqual(result);
    expect(useCanvasStore.getState().edges).toEqual(edges.map(reverseCable));
  });
  it('does not validate unrelated legacy issues on position-only moves', () => {
    const source = node('s', [port('s1', 'bidirectional', { position: 'left' })], 'patchbay'), target = node('t', [port('t1', 'input', { signalType: 'ethernet' })]);
    const edge = cable('e', source, target); install([source, target], [edge]);
    expect(commit('s', move('input', 0, 'output', 0), ['s1'])).toEqual([{ ...source.ports[0], position: 'right', groupId: 's1' }]);
    expect(useCanvasStore.getState().edges).toEqual([edge]);
  });
  it.each([undefined, 'top', 'left'] as const)('preserves ordinary draft and live metadata with position %s', position => {
    const placement = position === undefined ? {} : { position };
    const draft = { side: 'input' as const, type: '  AUX  ', amount: 1, signalType: 'analog_audio' as const, aliases: ['', 'Alias'], groupId: 'existing', ...placement };
    const original = { input: [draft], output: [] };
    const operation = move('input', 0, 'output', 0);
    const moved = moveGroups(original, operation);
    expect(moved).toEqual({ input: [], output: [{ ...draft, side: 'output' }] });
    expect(Object.hasOwn(moved.output[0], 'position')).toBe(position !== undefined);
    expect(original.input[0]).toBe(draft);

    const raw = port('aux7', 'input', { label: '  AUX  7  ', groupId: 'existing', ...placement });
    const device = node('device', [raw]);
    const result = moveLivePorts([device], [], device.id, operation, [raw.id]);
    expect(result).toEqual([{ ...raw, side: 'output' }]);
    expect(Array.isArray(result) && Object.hasOwn(result[0], 'position')).toBe(position !== undefined);
    expect(device.ports).toEqual([raw]);
    expect(raw.side).toBe('input');
  });
  it('commits prior editing separately from an ordinary capability move', () => {
    const source = node('s', [port('s1', 'input')]); install([source]);
    const store = useCanvasStore.getState(); store.beginTransaction(); store.updateNode('s', { label: 'Edited name' });
    expect(commit('s', move('input', 0, 'output', 0), ['s1'])).toEqual([{ ...source.ports[0], side: 'output', groupId: 's1' }]);
    expect(useCanvasStore.getState().past).toHaveLength(2);
    store.undo(); expect(useCanvasStore.getState().nodes[0].label).toBe('Edited name');
    expect(useCanvasStore.getState().nodes[0].ports).toEqual(source.ports);
    store.undo(); expect(useCanvasStore.getState().nodes[0].label).toBe('s');
  });
  it('keeps pending transactions on rejection and rejects stale identity', () => {
    const source = node('s', [port('s1', 'output')]), target = node('t', [port('t1', 'input')]);
    install([source, target], [cable('e', source, target)]);
    const store = useCanvasStore.getState(); store.beginTransaction(); store.updateNode('s', { label: 'Pending' });
    const before = useCanvasStore.getState();
    expect(commit('s', move('output', 0, 'input', 0), ['foreign'])).toMatch(/changed/);
    expect(useCanvasStore.getState().transaction).toBe(before.transaction);
    expect(commit('s', move('output', 0, 'output', 1), ['s1'])).toBeUndefined();
    expect(useCanvasStore.getState().past).toEqual([]);
    expect(liveGroupsBySide(source.ports).output[0].ids).toEqual(['s1']);
  });

  it.each([undefined, 'patchbay', 'ethernet-switch'] as const)('toggles connected groups in %s while preserving IDs, names, aliases, cables, and face', layout => {
    const source = node('s', [port('s1', 'output', { position: layout === 'ethernet-switch' ? 'bottom' : undefined })], layout);
    const target = node('t', [port('t1', 'input')]), edge = cable('e', source, target);
    install([source, target], [edge]);
    const bidi = { ...source.ports[0], ...groupCapability(true, 'output', layout) };
    useCanvasStore.getState().updateNode('s', { ports: [bidi] });
    expect(liveGroupsBySide([bidi], layout).output[0].side).toBe('bidirectional');
    expect(useCanvasStore.getState().edges).toEqual([edge]);
    const fixed = { ...bidi, ...groupCapability(false, 'output', layout) };
    useCanvasStore.getState().updateNode('s', { ports: [fixed] });
    expect(fixed).toMatchObject({ ...source.ports[0], position: bidi.position });
    expect(useCanvasStore.getState().edges).toEqual([edge]);
    useCanvasStore.getState().undo(); expect(useCanvasStore.getState().nodes[0].ports).toEqual([bidi]);
    useCanvasStore.getState().redo(); expect(useCanvasStore.getState().nodes[0].ports).toEqual([fixed]);
    expect(useCanvasStore.getState().edges).toEqual([edge]);
  });
});
