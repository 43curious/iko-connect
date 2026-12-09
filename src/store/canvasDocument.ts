import { createGraphIndex } from '../graph/indexes';
import { SIGNAL_TYPES, recognizedLayout, templateSignal } from '../nodes/NodeTypes';
import { hasEthernetPort } from '../types/graph';
import type { Edge, Node, Viewport, Vlan } from '../types/graph';

export type Space = { name: string; color: string };
export type RoutingMode = 'automatic' | 'manual';
/** `routing` is part of the document so every viewer draws cables the same way; absent in older documents. */
export type CanvasData = { nodes: Node[]; edges: Edge[]; viewport: Viewport; spaces: Space[]; vlans: Vlan[]; routing?: RoutingMode };

/** Hard limits for one project. Documents over them are refused whole, never truncated. */
export const MAX_DEVICES = 500, MAX_CABLES = 2000;
export const canvasLimitError = (devices: number, cables: number) => devices > MAX_DEVICES
  ? `A project can hold up to ${MAX_DEVICES} devices; this would make ${devices.toLocaleString('en')}. Split it into several projects.`
  : cables > MAX_CABLES ? `A project can hold up to ${MAX_CABLES.toLocaleString('en')} cables; this would make ${cables.toLocaleString('en')}. Split it into several projects.` : undefined;
/** The limit message for raw input, if it is over a limit. */
export const documentLimitError = (input: unknown) => {
  const data = input as { nodes?: unknown; edges?: unknown } | null;
  return data && Array.isArray(data.nodes) && Array.isArray(data.edges) ? canvasLimitError(data.nodes.length, data.edges.length) : undefined;
};

const finitePoint = (value: unknown): value is { x: number; y: number } => {
  const point = value as { x?: number; y?: number } | null;
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
};

export const normalizeCanvasData = (input: unknown, fallbackViewport: Viewport = { x: 0, y: 0, zoom: 1 }): CanvasData | null => {
  const data = input as Partial<CanvasData> & { spaces?: unknown[]; vlans?: unknown[] };
  if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.edges) || data.nodes.length > MAX_DEVICES || data.edges.length > MAX_CABLES) return null;
  const nodeIds = new Set<string>(), edgeIds = new Set<string>();
  for (const node of data.nodes) {
    if (!node || typeof node.id !== 'string' || !node.id || node.id.length > 128 || nodeIds.has(node.id) || !finitePoint(node.position)
      || typeof node.label !== 'string' || node.label.length > 200 || typeof node.category !== 'string' || typeof node.headerColor !== 'string'
      || node.notes != null && typeof node.notes !== 'string' || node.space != null && typeof node.space !== 'string'
      || node.emoji != null && typeof node.emoji !== 'string' || node.catalogId != null && typeof node.catalogId !== 'string'
      || node.layout != null && node.layout !== 'ethernet-switch' && node.layout !== 'patchbay'
      || node.ethernetFace != null && node.ethernetFace !== 'top' && node.ethernetFace !== 'bottom'
      || !Array.isArray(node.ports) || node.ports.length > 256) return null;
    nodeIds.add(node.id);
    const portIds = new Set<string>();
    for (const port of node.ports) {
      if (!port || typeof port.id !== 'string' || !port.id || port.id.length > 128 || portIds.has(port.id) || typeof port.label !== 'string' || port.label.length > 200
        || !['input', 'output', 'bidirectional'].includes(port.side)
        || port.position != null && !['left', 'right', 'top', 'bottom'].includes(port.position)
        || port.groupId != null && typeof port.groupId !== 'string'
        || port.aliases != null && (!Array.isArray(port.aliases) || port.aliases.length > 10 || !port.aliases.every((alias: unknown) => typeof alias === 'string' && alias.length <= 200))) return null;
      portIds.add(port.id);
    }
  }
  for (const edge of data.edges) {
    if (!edge || typeof edge.id !== 'string' || !edge.id || edge.id.length > 128 || edgeIds.has(edge.id)
      || edge.label != null && typeof edge.label !== 'string'
      || edge.waypoints != null && (!Array.isArray(edge.waypoints) || edge.waypoints.length > 256)) return null;
    edgeIds.add(edge.id);
  }
  const rawVlans = (Array.isArray(data.vlans) ? data.vlans : []) as unknown[];
  const usedVlanIds = new Set<string>(), usedTags = new Set<number>();
  const vlans = rawVlans.flatMap((value): Vlan[] => {
    const item = value as Partial<Vlan> | null;
    const tag = Number(item?.tag), id = typeof item?.id === 'string' ? item.id.trim() : '';
    if (!item || !id || usedVlanIds.has(id) || !Number.isInteger(tag) || tag < 1 || tag > 4094 || usedTags.has(tag) || typeof item.name !== 'string' || !item.name.trim() || typeof item.color !== 'string') return [];
    usedVlanIds.add(id); usedTags.add(tag);
    return [{ id, tag, name: item.name.trim(), color: item.color }];
  });
  const vlanIds = new Set(vlans.map(vlan => vlan.id));
  const nodes = data.nodes.map(node => {
    const ports = node.ports.map(port => ({
      ...port,
      signalType: node.layout === 'ethernet-switch' && /^eth(?:ernet)?\b/i.test(port.label)
        ? 'ethernet' as const
        : Object.hasOwn(SIGNAL_TYPES, port.signalType) ? port.signalType : templateSignal(port.label),
    }));
    const assignments = hasEthernetPort({ ports }) ? [...new Set((Array.isArray(node.vlanIds) ? node.vlanIds : []).filter(id => typeof id === 'string' && vlanIds.has(id)))] : [];
    const layout = recognizedLayout(node.layout, node.category, node.catalogId);
    return { ...node, ...(layout ? { layout } : {}), ports, vlanIds: assignments.length ? assignments : undefined };
  });
  const graph = createGraphIndex(nodes);
  const edges = data.edges.filter((edge): edge is Edge => !!graph.portByNodeId.get(edge.sourceNodeId)?.has(edge.sourcePortId)
    && !!graph.portByNodeId.get(edge.targetNodeId)?.has(edge.targetPortId))
    .map(edge => ({ ...edge, waypoints: edge.waypoints?.filter(finitePoint) }));
  const rawSpaces = (Array.isArray(data.spaces) ? data.spaces : []) as unknown[];
  const spaces = rawSpaces.flatMap((space, i): Space[] => {
    if (typeof space === 'string' && space.trim()) return [{ name: space.trim(), color: i ? '#bbf7d0' : '#c7d2fe' }];
    const item = space as Partial<Space> | null;
    return item && typeof item.name === 'string' && item.name.trim() && typeof item.color === 'string' ? [{ name: item.name.trim(), color: item.color }] : [];
  });
  const viewport = data.viewport && Number.isFinite(data.viewport.x) && Number.isFinite(data.viewport.y) && Number.isFinite(data.viewport.zoom) && data.viewport.zoom >= 0.2 && data.viewport.zoom <= 3
    ? data.viewport : fallbackViewport;
  const routing = data.routing === 'automatic' || data.routing === 'manual' ? data.routing : undefined;
  return { nodes, edges, viewport, spaces, vlans, ...(routing ? { routing } : {}) };
};

export const canvasDataFromState = (state: Pick<CanvasData, 'nodes' | 'edges' | 'viewport' | 'spaces' | 'vlans'> & { routing?: RoutingMode }): CanvasData => ({
  nodes: state.nodes, edges: state.edges, viewport: state.viewport, spaces: state.spaces, vlans: state.vlans,
  ...(state.routing ? { routing: state.routing } : {}),
});

/** Before routing lived in the document it was a per-browser toggle; honour that once for older documents. */
const LEGACY_ROUTING_KEY = 'iko-connect-automatic-routing';
export const documentRouting = (data: Pick<CanvasData, 'routing'>): RoutingMode => {
  if (data.routing) return data.routing;
  try { if (typeof localStorage !== 'undefined' && localStorage.getItem(LEGACY_ROUTING_KEY) === 'false') return 'manual'; }
  catch { /* Storage may be unavailable. */ }
  return 'automatic';
};

export const uniqueSpaceName = (name: string, used: Set<string>) => {
  if (!used.has(name)) { used.add(name); return name; }
  let suffix = 1;
  while (used.has(`${name}-${suffix}`)) suffix++;
  const unique = `${name}-${suffix}`;
  used.add(unique);
  return unique;
};
