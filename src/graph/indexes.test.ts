import { describe, expect, it } from 'vitest';
import type { Edge, Node, Port } from '../types/graph';
import { nodeHeight, nodeWidth, portDirection, portPosition } from '../components/canvas/geometry';
import { createGeometryIndex, createGraphIndex, resolveEdge } from './indexes';

const port = (id: string, side: Port['side']): Port => ({ id, label: id, side, signalType: 'analog_audio' });
const node = (id: string, x: number, side: Port['side']): Node => ({ id, label: id, category: 'Custom', headerColor: '#000', position: { x, y: 0 }, ports: [port('shared-port-id', side)] });

describe('graph indexes', () => {
  it('matches individual socket geometry across mixed ports, aliases, groups and layouts', () => {
    const ports: Port[] = Array.from({ length: 96 }, (_, i) => ({ ...port(String(i), (['input', 'output', 'bidirectional'] as const)[i % 3]),
      label: `${i % 5 ? 'SDI' : 'AUDIO'} ${i + 1}`, signalType: i % 4 ? 'sdi' : 'ethernet',
      position: (['left', 'right', 'top', 'bottom'] as const)[i % 4], aliases: ['Long port alias for measuring rails'],
    }));
    for (const layout of [undefined, 'patchbay', 'ethernet-switch'] as const) {
      for (const sockets of [[], ports, [ports[0]], [ports[1]], ports.filter(p => p.signalType !== 'ethernet')]) {
        const device: Node = { ...node('device', -120, 'output'), position: { x: -120, y: 72 }, ports: sockets, layout };
        const geometry = createGeometryIndex([device]).byNodeId.get(device.id)!;
        expect(geometry.width).toBe(nodeWidth(device)); expect(geometry.height).toBe(nodeHeight(device));
        for (const socket of sockets) expect(geometry.ports.get(socket.id)).toEqual({ position: portPosition(device, socket.id), direction: portDirection(device, socket) });
      }
    }
  });
  it.skipIf(!process.env.GEOMETRY_BENCH)('measures initial high-port-count canvas geometry', () => {
    const nodes: Node[] = Array.from({ length: 40 }, (_, i) => ({ ...node(String(i), i * 300, 'output'),
      ports: Array.from({ length: 256 }, (_, p) => ({ ...port(String(p), p % 2 ? 'input' : 'output'), label: `Group ${Math.floor(p / 16)} PORT ${p + 1}` })),
    }));
    createGeometryIndex(nodes);
    const samples = Array.from({ length: 7 }, () => {
      const start = performance.now(); createGeometryIndex(nodes); return performance.now() - start;
    }).sort((a, b) => a - b);
    console.log(JSON.stringify({ nodes: nodes.length, ports: 10240, medianMs: samples[3] }));
  });
  it('resolves ports within their owning node and rejects dangling edges', () => {
    const source = node('source', 0, 'output'), target = node('target', 400, 'input');
    const index = createGraphIndex([source, target]);
    const edge: Edge = { id: 'edge', sourceNodeId: source.id, sourcePortId: 'shared-port-id', targetNodeId: target.id, targetPortId: 'shared-port-id' };

    expect(resolveEdge(edge, index)).toMatchObject({ sourceNode: source, sourcePort: source.ports[0], targetNode: target, targetPort: target.ports[0] });
    expect(resolveEdge({ ...edge, targetPortId: 'missing' }, index)).toBeNull();
  });

  it('indexes components in every assigned VLAN', () => {
    const first = { ...node('first', 0, 'output'), vlanIds: ['vlan-10', 'vlan-20'] };
    const second = { ...node('second', 200, 'input'), vlanIds: ['vlan-20'] };
    const index = createGraphIndex([first, second]);

    expect(index.nodesByVlanId.get('vlan-10')?.map(item => item.id)).toEqual(['first']);
    expect(index.nodesByVlanId.get('vlan-20')?.map(item => item.id)).toEqual(['first', 'second']);
  });

  it('matches existing geometry and reuses unchanged entries', () => {
    const source = node('source', 0, 'output'), target = node('target', 400, 'input');
    const first = createGeometryIndex([source, target]);
    const moved = { ...source, position: { x: 24, y: 48 } };
    const second = createGeometryIndex([moved, target], first);

    expect(second.byNodeId.get(target.id)).toBe(first.byNodeId.get(target.id));
    expect(second.byNodeId.get(source.id)).not.toBe(first.byNodeId.get(source.id));
    const measured = second.byNodeId.get(source.id)!;
    expect(measured.width).toBe(nodeWidth(moved));
    expect(measured.height).toBe(nodeHeight(moved));
    expect(measured.ports.get(source.ports[0].id)).toEqual({ position: portPosition(moved, source.ports[0].id), direction: portDirection(moved, source.ports[0]) });
  });
});
