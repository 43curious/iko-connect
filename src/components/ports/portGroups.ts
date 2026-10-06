import type { Edge, Node, Port, SignalType } from '../../types/graph';
import { portSide } from '../canvas/geometry';
import { recognizedLayout } from '../../nodes/NodeTypes';

export const PORT_SIDES = ['input', 'output'] as const;
export type Column = typeof PORT_SIDES[number];
export type Columns<G> = Record<Column, readonly G[]>;
export type PortSide = Column;
export type Groups<G> = Columns<G>;
export type GroupMove = { from: { side: Column; index: number }; to: { side: Column; boundary: number } };

export function groupPlacement(side: Port['side'], destination: Column, layout?: Node['layout']): Pick<Port, 'side' | 'position'> {
  if (layout === 'ethernet-switch') return { side, position: destination === 'input' ? 'top' : 'bottom' };
  if (side !== 'bidirectional' && layout !== 'patchbay') return { side: destination };
  return {
    side: side === 'bidirectional' ? side : destination,
    position: destination === 'input' ? 'left' : 'right',
  };
}

export const groupCapability = (bidirectional: boolean, column: Column, layout?: Node['layout']) =>
  groupPlacement(bidirectional ? 'bidirectional' : column, column, layout);

export function moveGroups<G extends EditablePortGroup & { side: Port['side'] }>(groups: Columns<G>, move: GroupMove, layout?: Node['layout']): Columns<G> {
  if (layout === 'ethernet-switch' && move.to.side === 'input' && groups[move.from.side]?.[move.from.index]?.signalType === 'ethernet') return groups;
  const next = transferGroup(groups, move);
  if (next === groups || move.from.side === move.to.side) return next;
  const moving = groups[move.from.side][move.from.index];
  return { ...next, [move.to.side]: next[move.to.side].map(group => group === moving ? { ...group, ...groupPlacement(group.side, move.to.side, layout) } : group) };
}
export type EditablePortGroup = { type: string; amount: number; side?: Port['side']; signalType?: SignalType; position?: Port['position'] };

export function transferGroup<G>(groups: Groups<G>, { from, to }: GroupMove): Groups<G> {
  const source = groups[from.side], target = groups[to.side];
  if (!source || !target || !Number.isInteger(from.index) || !Number.isInteger(to.boundary)
    || from.index < 0 || from.index >= source.length || to.boundary < 0 || to.boundary > target.length
    || from.side === to.side && (to.boundary === from.index || to.boundary === from.index + 1)) return groups;
  const nextSource = [...source], [group] = nextSource.splice(from.index, 1);
  const nextTarget = from.side === to.side ? nextSource : [...target];
  nextTarget.splice(to.boundary - (from.side === to.side && from.index < to.boundary ? 1 : 0), 0, group);
  return { ...groups, [from.side]: nextSource, [to.side]: nextTarget };
}

export type LivePortGroup = EditablePortGroup & { side: Port['side']; signalType: SignalType; ids: string[]; aliases: (string[] | undefined)[]; groupId?: string; before?: string; after?: string };
export const compact = (value: string) => value.replace(/\s{2,}/g, ' ').trim();
const portInfo = (label: string) => { const match = label.match(/^(.*\s)\d+(\D*)$/); return match ? { type: compact(`${match[1]}${match[2]}`), before: match[1], after: match[2] } : { type: label }; };
export const groupLivePorts = (ports: Port[]): LivePortGroup[] => Object.values(ports.reduce<Record<string, LivePortGroup>>((all, port) => {
  const info = portInfo(port.label), key = JSON.stringify([port.side, port.position, port.groupId ?? info.type, port.signalType]);
  (all[key] ??= { ...info, side: port.side, position: port.position, amount: 0, signalType: port.signalType, ids: [], aliases: [], groupId: port.groupId }).amount++;
  all[key].ids.push(port.id); all[key].aliases.push(port.aliases); return all;
}, {}));
export const liveGroupsBySide = (ports: Port[], layout?: Node['layout']): Columns<LivePortGroup> => ({
  input: groupLivePorts(ports.filter(port => portSide(port, layout) === 'input')),
  output: groupLivePorts(ports.filter(port => portSide(port, layout) === 'output')),
});

export function moveLivePorts(nodes: Node[], _edges: Edge[], nodeId: string, move: GroupMove, expectedIds: readonly string[]): Port[] | string | undefined {
  const node = nodes.find(item => item.id === nodeId);
  if (!node) return 'The component no longer exists.';
  const layout = recognizedLayout(node.layout, node.category, node.catalogId);
  const groups = liveGroupsBySide(node.ports, layout), moving = groups[move.from.side]?.[move.from.index];
  if (!moving || moving.ids.length !== expectedIds.length || moving.ids.some((id, index) => id !== expectedIds[index])) return 'This group changed. Try moving it again.';
  if (layout === 'ethernet-switch' && moving.signalType === 'ethernet' && move.to.side === 'input') return 'Ethernet connectors always stay on the bottom.';
  const next = transferGroup(groups, move);
  if (next === groups) return undefined;
  const originals = new Map(node.ports.map(port => [port.id, port]));
  const ports = PORT_SIDES.flatMap(side => next[side].flatMap(group => group.ids.map(id => {
    const port = originals.get(id)!;
    return group === moving && move.from.side !== move.to.side ? { ...port, ...groupPlacement(port.side, side, layout), groupId: port.groupId ?? moving.ids[0] } : port;
  })));
  if (move.from.side === move.to.side) return ports;
  const affected = new Set(moving.ids);
  if (liveGroupsBySide(ports, layout)[move.to.side].some(group => group.ids.some(id => affected.has(id)) && group.ids.some(id => !affected.has(id))))
    return 'These groups share an identity. Move the destination group to another section first.';
  return ports;
}
