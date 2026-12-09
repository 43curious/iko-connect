import { describe, expect, it } from 'vitest';
import { createGeometryIndex } from '../../graph/indexes';
import type { Node, Port } from '../../types/graph';
import { normalizeCanvasData } from '../../store/canvasDocument';
import {
  GRID, HALF_GRID, NODE_WIDTH, cableCorridorGap, cableObstacleRect, ethernetLabelDepth,
  ethernetPortPitch, isEthernetSwitch, isSinglePortNode, nodeHeight, nodeWidth,
  portDirection, portPosition, portSide, shortestNodeY, switchNameStripeY,
} from './geometry';

const port = (id: string, side: Port['side'], signalType: Port['signalType'] = 'analog_audio', position?: Port['position']): Port => ({ id, label: id, side, signalType, position });
const node = (id: string, x = 0, y = 0): Node => ({ id, label: id, category: 'Custom', headerColor: '#000', position: { x, y }, ports: [] });

describe('component geometry', () => {
  it('places compact input and output ports on opposite title bars', () => {
    const output: Node = { ...node('output'), ports: [port('out', 'output')] };
    const input: Node = { ...node('input'), ports: [port('in', 'input')] };

    expect(isSinglePortNode(output)).toBe(true);
    expect(nodeHeight(output)).toBe(GRID * 2);
    expect(portPosition(output, 'out')).toEqual({ x: NODE_WIDTH, y: GRID });
    expect(portPosition(input, 'in')).toEqual({ x: 0, y: GRID });
    expect(cableObstacleRect(output).x).toBe(-GRID - HALF_GRID);
    expect(cableObstacleRect(input).x + cableObstacleRect(input).w).toBe(NODE_WIDTH + GRID + HALF_GRID);
  });

  it('keeps Ethernet switch rails symmetric and title bars away from occupied rails', () => {
    const ports = Array.from({ length: 24 }, (_, i) => port(`eth-${i}`, 'bidirectional', 'ethernet', 'top'));
    const ethernetSwitch: Node = { ...node('switch'), layout: 'ethernet-switch', ports };
    const first = portPosition(ethernetSwitch, ports[0].id), last = portPosition(ethernetSwitch, ports.at(-1)!.id);

    expect(isEthernetSwitch(ethernetSwitch)).toBe(true);
    expect(ethernetPortPitch(ethernetSwitch)).toBe(GRID);
    expect(first.x + last.x).toBe(nodeWidth(ethernetSwitch));
    expect(nodeHeight(ethernetSwitch)).toBe(100);
    expect(switchNameStripeY(ethernetSwitch)).toBe(0);
    expect(first.y).toBe(nodeHeight(ethernetSwitch));
    expect(last.y).toBe(nodeHeight(ethernetSwitch));
    expect(cableObstacleRect(ethernetSwitch).y).toBe(-GRID - HALF_GRID);
    expect(cableObstacleRect(ethernetSwitch).y + cableObstacleRect(ethernetSwitch).h).toBe(nodeHeight(ethernetSwitch) + HALF_GRID);
  });

  it.each(['input', 'output', 'bidirectional'] as const)('projects switch %s capability to its rendered physical rail only when layout is supplied', side => {
    for (const position of [undefined, 'top', 'bottom', 'left', 'right'] as const) {
      const socket = port('legacy', side, 'power', position);
      const device = { ...node('switch'), ports: [socket], layout: 'ethernet-switch' as const };
      const column = position === 'bottom' ? 'output' : 'input';
      expect(portSide(socket, device.layout)).toBe(column);
      expect(portDirection(device, socket)).toBe(column === 'input' ? 'north' : 'south');
      expect(portPosition(device, socket.id).y).toBe(column === 'input' ? 0 : nodeHeight(device));
      expect(portSide(socket)).toBe(side === 'bidirectional' ? position === 'bottom' || position === 'right' ? 'output' : 'input' : side);
      expect(portSide(socket, 'patchbay')).toBe(portSide(socket));
    }
  });

  it.each(['top', 'bottom'] as const)('places a single fixed-input power socket on the switch %s rail', position => {
    const socket = port('power', 'input', 'power', position);
    const device: Node = { ...node('switch', 120, 240), layout: 'ethernet-switch', ports: [socket] };
    const geometry = createGeometryIndex([device]).byNodeId.get(device.id)!;
    const point = portPosition(device, socket.id);
    expect(geometry).toBeDefined();
    expect(point).toEqual({
      x: device.position.x + nodeWidth(device) / 2,
      y: device.position.y + (position === 'top' ? 0 : nodeHeight(device)),
    });
    expect(socket.side).toBe('input');
  });

  it('puts legacy top and bottom switch Ethernet ports on one bottom rail', () => {
    const ports = [port('top', 'bidirectional', 'ethernet', 'top'), port('bottom', 'bidirectional', 'ethernet', 'bottom')];
    const ethernetSwitch: Node = { ...node('switch'), layout: 'ethernet-switch', ports };

    expect(portDirection(ethernetSwitch, ports[0])).toBe('south');
    expect(portDirection(ethernetSwitch, ports[1])).toBe('south');
    expect(portPosition(ethernetSwitch, 'top').y).toBe(nodeHeight(ethernetSwitch));
    expect(portPosition(ethernetSwitch, 'bottom').y).toBe(nodeHeight(ethernetSwitch));
    expect(nodeHeight(ethernetSwitch)).toBe(100);
  });

  it('turns a switch\'s Ethernet rail to the top when its ports face up, ignoring legacy per-port positions', () => {
    const ports = [port('a', 'bidirectional', 'ethernet', 'bottom'), port('b', 'bidirectional', 'ethernet', 'top'), port('power', 'input', 'analog_audio', 'bottom')];
    const down: Node = { ...node('switch'), layout: 'ethernet-switch', ports }, up: Node = { ...down, ethernetFace: 'top' };
    expect(ports.map(item => portDirection(down, item))).toEqual(['south', 'south', 'south']);
    expect(ports.map(item => portDirection(up, item))).toEqual(['north', 'north', 'south']);
    expect(portPosition(up, 'a').y).toBe(0);
    expect(portPosition(up, 'b').y).toBe(0);
    expect(portPosition(up, 'power').y).toBe(nodeHeight(up));
    // Only Ethernet facing up: the name stripe moves to the free bottom edge.
    const upOnly: Node = { ...up, ports: ports.slice(0, 2) };
    expect(switchNameStripeY(upOnly)).toBe(nodeHeight(upOnly) - 40);
    expect(switchNameStripeY({ ...upOnly, ethernetFace: 'bottom' })).toBe(0);
    expect(nodeWidth(upOnly)).toBe(nodeWidth({ ...upOnly, ethernetFace: undefined }));
  });

  it('recomputes cached port positions when a switch\'s Ethernet face changes', () => {
    const down: Node = { ...node('switch'), layout: 'ethernet-switch', ports: [port('a', 'bidirectional', 'ethernet')] };
    const before = createGeometryIndex([down]), up = { ...down, ethernetFace: 'top' as const };
    const after = createGeometryIndex([up], before).byNodeId.get(up.id)!.ports.get('a')!;
    expect(after).toEqual({ position: { x: portPosition(up, 'a').x, y: 0 }, direction: 'north' });
  });

  it('places non-switch Ethernet ports on a centered bottom rail', () => {
    const ethernet = port('network', 'input', 'ethernet');
    const device: Node = { ...node('device', 120, 240), ports: [ethernet, port('audio', 'output')] };

    expect(portSide(ethernet)).toBe('input');
    expect(portDirection(device, ethernet)).toBe('south');
    expect(portPosition(device, ethernet.id)).toEqual({ x: device.position.x + nodeWidth(device) / 2, y: device.position.y + nodeHeight(device) });
  });

  it('places mixed patchbay Ethernet sockets on the bottom and other sockets on the sides', () => {
    const ports = ['left', 'right'].flatMap(face => (['analog_audio', 'ethernet', 'sdi'] as const).map((signal, i) => port(`${face}-${i}`, 'bidirectional', signal, face === 'left' ? 'left' : 'right')));
    const patch: Node = { ...node('room', 120, 240), layout: 'patchbay', ports };
    expect(nodeWidth(patch)).toBe(228);
    expect(nodeHeight(patch)).toBe(168);
    expect(ports.map(item => portDirection(patch, item))).toEqual(['west', 'south', 'west', 'east', 'south', 'east']);
    expect(ports.map(item => portPosition(patch, item.id))).toEqual([
      { x: 120, y: 288 }, { x: 216, y: 408 }, { x: 120, y: 336 },
      { x: 348, y: 288 }, { x: 252, y: 408 }, { x: 348, y: 336 },
    ]);
    const single: Node = { ...patch, ports: [ports[1]] };
    expect(nodeHeight(single)).toBe(144);
    expect(portPosition(single, ports[1].id)).toEqual({ x: 228, y: 384 });
    expect(cableObstacleRect(single).x + cableObstacleRect(single).w).toBe(120 + NODE_WIDTH + HALF_GRID);
  });

  it.each([
    ['top', 'input'],
    ['bottom', 'output'],
  ] as const)('imports legacy passive Ethernet on %s with bottom routing', (position, side) => {
    const socket: Port = { ...port('socket', 'bidirectional', 'ethernet', position), label: 'ETH 1', aliases: ['Control'], groupId: 'network' };
    const legacy: Node = { ...node('room', 120, 240), category: 'Patch Bays', ports: [socket] };
    const data = normalizeCanvasData(JSON.parse(JSON.stringify({ nodes: [legacy], edges: [] })))!;
    const patch = data.nodes[0], imported = patch.ports[0];

    expect(patch.layout).toBe('patchbay');
    expect(patch.id).toBe(legacy.id);
    expect(patch.label).toBe(legacy.label);
    expect(imported).toEqual(socket);
    expect(imported.position).toBe(position);
    expect(portSide(imported)).toBe(side);
    expect(portPosition(patch, imported.id)).toEqual({ x: patch.position.x + nodeWidth(patch) / 2, y: patch.position.y + nodeHeight(patch) });
    expect(portDirection(patch, imported)).toBe('south');
  });

  it.each([undefined, 'patchbay', 'ethernet-switch'] as const)('places every Ethernet capability and stored position on the bottom for layout %s', layout => {
    for (const side of ['input', 'output', 'bidirectional'] as const) {
      const ports = ([undefined, 'top', 'bottom', 'left', 'right'] as const).map((position, i) => port(`ETH ${i + 1}`, side, 'ethernet', position));
      const device: Node = { ...node('device', 120, 240), layout, ports };
      const before = structuredClone(device), points = ports.map(socket => portPosition(device, socket.id));
      expect(points.every(point => point.y === device.position.y + nodeHeight(device))).toBe(true);
      expect(ports.every(socket => portDirection(device, socket) === 'south')).toBe(true);
      expect(new Set(points.map(point => point.x)).size).toBe(ports.length);
      expect(device).toEqual(before);
    }
  });

  it('uses median port alignment and scalable cable corridors', () => {
    const source: Node = { ...node('source'), ports: [port('out', 'output')] };
    const targets = [0, 120, 240].map((y, i): Node => ({ ...node(`target-${i}`, 400, y), ports: [port('in', 'input')] }));

    expect(shortestNodeY(source, targets.map(target => ({ node: target, ownPortId: 'out', otherPortId: 'in' })))).toBe(120);
    expect(cableCorridorGap(0)).toBe(GRID * 3);
    expect(cableCorridorGap(100)).toBe(36 * GRID);
  });
});
