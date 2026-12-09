import { nodeHeight, nodeWidth, portPositions } from '../components/canvas/geometry';
import type { PortFace, Rect } from '../components/canvas/geometry';
import type { Edge, Node, Port, XY } from '../types/graph';

export type GraphIndex = {
  nodeById: Map<string, Node>;
  portByNodeId: Map<string, Map<string, Port>>;
  nodesBySpace: Map<string, Node[]>;
  nodesByVlanId: Map<string, Node[]>;
};

export type ResolvedEdge = {
  edge: Edge;
  sourceNode: Node;
  sourcePort: Port;
  targetNode: Node;
  targetPort: Port;
};

export const createGraphIndex = (nodes: Node[]): GraphIndex => {
  const nodeById = new Map<string, Node>();
  const portByNodeId = new Map<string, Map<string, Port>>();
  const nodesBySpace = new Map<string, Node[]>();
  const nodesByVlanId = new Map<string, Node[]>();
  for (const node of nodes) {
    nodeById.set(node.id, node);
    portByNodeId.set(node.id, new Map(node.ports.map(port => [port.id, port])));
    const space = node.space ?? '';
    const group = nodesBySpace.get(space) ?? [];
    group.push(node);
    nodesBySpace.set(space, group);
    for (const vlanId of node.vlanIds ?? []) {
      const members = nodesByVlanId.get(vlanId) ?? [];
      members.push(node);
      nodesByVlanId.set(vlanId, members);
    }
  }
  return { nodeById, portByNodeId, nodesBySpace, nodesByVlanId };
};

export const resolveEdge = (edge: Edge, index: GraphIndex): ResolvedEdge | null => {
  const sourceNode = index.nodeById.get(edge.sourceNodeId), targetNode = index.nodeById.get(edge.targetNodeId);
  const sourcePort = index.portByNodeId.get(edge.sourceNodeId)?.get(edge.sourcePortId);
  const targetPort = index.portByNodeId.get(edge.targetNodeId)?.get(edge.targetPortId);
  return sourceNode && targetNode && sourcePort && targetPort ? { edge, sourceNode, sourcePort, targetNode, targetPort } : null;
};

export const resolveEdges = (edges: Edge[], index: GraphIndex) => edges.flatMap(edge => {
  const resolved = resolveEdge(edge, index);
  return resolved ? [resolved] : [];
});

export type NodeGeometry = {
  node: Node;
  width: number;
  height: number;
  rect: Rect;
  ports: Map<string, { position: XY; direction: PortFace }>;
};

export type GeometryIndex = { byNodeId: Map<string, NodeGeometry> };

export const createGeometryIndex = (nodes: Node[], previous?: GeometryIndex): GeometryIndex => {
  const byNodeId = new Map<string, NodeGeometry>();
  for (const node of nodes) {
    const cached = previous?.byNodeId.get(node.id);
    if (cached && (cached.node === node || cached.node.position === node.position && cached.node.ports === node.ports && cached.node.layout === node.layout && cached.node.ethernetFace === node.ethernetFace)) {
      byNodeId.set(node.id, cached);
      continue;
    }
    const width = nodeWidth(node), height = nodeHeight(node);
    byNodeId.set(node.id, {
      node,
      width, height,
      rect: { ...node.position, w: width, h: height },
      ports: portPositions(node, width, height),
    });
  }
  return { byNodeId };
};
