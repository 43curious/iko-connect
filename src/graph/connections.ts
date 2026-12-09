import type { Edge, Node, Port } from '../types/graph';
import { createGraphIndex, resolveEdge } from './indexes';

export type CableEnd = 'source' | 'target';
export const canConnect = (source: Port, target: Port) => ['output', 'bidirectional'].includes(source.side) && ['input', 'bidirectional'].includes(target.side);
export const portsAreCompatible = (a: Port, b: Port) => a.signalType === b.signalType && (canConnect(a, b) || canConnect(b, a));
const key = (nodeId: string, portId: string) => JSON.stringify([nodeId, portId]);

/** Reversing a circuit keeps its pins in travel order and its identity intact. */
export const reverseCable = (edge: Edge): Edge => ({
  ...edge,
  sourceNodeId: edge.targetNodeId,
  sourcePortId: edge.targetPortId,
  targetNodeId: edge.sourceNodeId,
  targetPortId: edge.sourcePortId,
  ...(edge.waypoints ? { waypoints: [...edge.waypoints].reverse() } : {}),
});

/** Follow capability edits; physical moves and bidirectional ports keep circuit direction. */
export const followPortDirections = (edges: Edge[], before: Node, after: Node): Edge[] => {
  const previous = new Map(before.ports.map(port => [port.id, port]));
  const reversedSources = new Set<string>(), reversedTargets = new Set<string>();
  for (const port of after.ports) {
    const original = previous.get(port.id);
    if (!original || original.side === port.side) continue;
    if (port.side === 'input') reversedSources.add(port.id);
    if (port.side === 'output') reversedTargets.add(port.id);
  }
  return edges.map(edge => edge.sourceNodeId === after.id && reversedSources.has(edge.sourcePortId)
    || edge.targetNodeId === after.id && reversedTargets.has(edge.targetPortId) ? reverseCable(edge) : edge);
};

/** Plan an all-or-nothing move. Shared source sockets retain their fan-out. */
export const reconnectCables = (nodes: Node[], edges: Edge[], ids: string[], end: CableEnd, nodeId: string, startPortId: string): Edge[] | string => {
  const index = createGraphIndex(nodes), selected = new Set(ids);
  const destination = index.nodeById.get(nodeId), start = destination?.ports.findIndex(port => port.id === startPortId) ?? -1;
  if (!selected.size || !destination || start < 0) return 'Choose a destination port.';
  const moving = edges.filter(edge => selected.has(edge.id)).map(edge => resolveEdge(edge, index));
  if (moving.length !== selected.size || moving.some(edge => !edge)) return 'A selected cable no longer exists.';
  const resolved = moving.flatMap(edge => edge ? [edge] : []).sort((a, b) => {
    const first = end === 'source' ? a.sourceNode : a.targetNode, second = end === 'source' ? b.sourceNode : b.targetNode;
    const firstPort = end === 'source' ? a.sourcePort : a.targetPort, secondPort = end === 'source' ? b.sourcePort : b.targetPort;
    return first.position.y - second.position.y || first.position.x - second.position.x || first.id.localeCompare(second.id)
      || first.ports.indexOf(firstPort) - second.ports.indexOf(secondPort) || a.edge.id.localeCompare(b.edge.id);
  });
  const assigned = new Map<string, Port>(), replacements = new Map<string, Edge>();
  let cursor = start;
  for (const connection of resolved) {
    const { edge, sourcePort, targetPort } = connection;
    const originalKey = key(end === 'source' ? edge.sourceNodeId : edge.targetNodeId, end === 'source' ? edge.sourcePortId : edge.targetPortId);
    let port = assigned.get(originalKey);
    const compatible = (candidate: Port) => end === 'source'
      ? candidate.signalType === targetPort.signalType && canConnect(candidate, targetPort)
      : candidate.signalType === sourcePort.signalType && canConnect(sourcePort, candidate);
    if (!port) {
      if (!assigned.size && !compatible(destination.ports[start])) return 'The destination port has an incompatible signal or direction.';
      port = destination.ports.slice(cursor).find(compatible);
      if (!port) return 'Not enough compatible destination ports for this batch.';
      cursor = destination.ports.indexOf(port) + 1; assigned.set(originalKey, port);
    }
    const next = end === 'source' ? { ...edge, sourceNodeId: nodeId, sourcePortId: port.id } : { ...edge, targetNodeId: nodeId, targetPortId: port.id };
    if (next.sourceNodeId === next.targetNodeId && next.sourcePortId === next.targetPortId) return 'A cable cannot connect a port to itself.';
    replacements.set(edge.id, next);
  }
  const result = edges.map(edge => replacements.get(edge.id) ?? edge);
  const targets = new Set<string>(), bidirectional = new Set<string>(), pairs = new Set<string>();
  // Unselected circuits reserve their sockets first. Never replace another cable silently.
  const ordered = [...result.filter(edge => !selected.has(edge.id)), ...result.filter(edge => selected.has(edge.id))];
  for (const edge of ordered) {
    const connection = resolveEdge(edge, index);
    if (!connection) continue;
    const source = key(edge.sourceNodeId, edge.sourcePortId), target = key(edge.targetNodeId, edge.targetPortId), pair = JSON.stringify([source, target]);
    if (selected.has(edge.id) && (targets.has(target) || pairs.has(pair)
      || connection.sourcePort.side === 'bidirectional' && bidirectional.has(source)
      || connection.targetPort.side === 'bidirectional' && bidirectional.has(target))) return 'A destination socket is already occupied. No cables were moved.';
    targets.add(target); pairs.add(pair);
    if (connection.sourcePort.side === 'bidirectional') bidirectional.add(source);
    if (connection.targetPort.side === 'bidirectional') bidirectional.add(target);
  }
  return result;
};

/** Output connectors that feed more than one cable, by node id then port id. */
export const fanOutByNode = (edges: readonly Pick<Edge, 'sourceNodeId' | 'sourcePortId'>[]) => {
  const counts = new Map<string, Map<string, number>>();
  for (const edge of edges) {
    const ports = counts.get(edge.sourceNodeId) ?? counts.set(edge.sourceNodeId, new Map()).get(edge.sourceNodeId)!;
    ports.set(edge.sourcePortId, (ports.get(edge.sourcePortId) ?? 0) + 1);
  }
  const shared = new Map<string, Map<string, number>>();
  for (const [nodeId, ports] of counts) {
    const fanned = new Map([...ports].filter(([, count]) => count > 1));
    if (fanned.size) shared.set(nodeId, fanned);
  }
  return shared;
};
