import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RefObject } from 'react';
import { useCanvasStore } from '../../store/canvasStore';
import type { Edge, XY } from '../../types/graph';
import { reconnectCables } from '../../graph/connections';
import type { CableEnd } from '../../graph/connections';
import type { GraphIndex, ResolvedEdge } from '../../graph/indexes';
import { portDirection, portPosition, toWorld } from './geometry';
import type { EdgeRouteInput, PortFace } from './geometry';
import { routeManualConnection } from './manualRouting';

/** A resolved cable with its port positions on the canvas. */
export type PlacedEdge = ResolvedEdge & { source: XY; target: XY; sourceDirection: PortFace; targetDirection: PortFace };
export type Replug = { ids: string[]; end: CableEnd; to: XY; revision: number; nodeId?: string; portId?: string; plan?: Edge[]; error?: string };

/**
 * Moving the selected cables' source or target ends to another port, by
 * dragging a cable or one of its end handles. The gesture is abandoned if the
 * diagram or the cable selection changes underneath it.
 */
export function useCableReconnect({ svgRef, readOnly, readOnlyRef, gestureCancel, replugRef, onStart, setNotice, geometryRevision, selectedEdgeIds }: {
  svgRef: RefObject<SVGSVGElement | null>; readOnly: boolean; readOnlyRef: RefObject<boolean>;
  gestureCancel: RefObject<(() => void) | null>; replugRef: RefObject<Replug | null>;
  onStart: () => void; setNotice: (notice: string) => void; geometryRevision: number; selectedEdgeIds: string[];
}) {
  const [replug, setReplug] = useState<Replug | null>(null);
  const finishReplug = useCallback((nodeId: string, portId: string) => {
    const current = replugRef.current, latest = useCanvasStore.getState();
    if (!current || readOnlyRef.current || latest.geometryRevision !== current.revision
      || JSON.stringify(latest.selectedEdgeIds) !== JSON.stringify(current.ids)) return;
    const error = latest.reconnectEdges(current.ids, current.end, nodeId, portId);
    setNotice(error ?? `Reconnected ${current.ids.length} cable${current.ids.length === 1 ? '' : 's'}.`);
  }, [readOnlyRef, replugRef, setNotice]);
  const findReplugDrop = useCallback((current: Replug, clientX: number, clientY: number): Replug => {
    const svg = svgRef.current!, state = useCanvasStore.getState();
    const to = toWorld({ x: clientX, y: clientY }, svg, state.viewport);
    const element = document.elementFromPoint(clientX, clientY);
    const nodeId = element?.closest('[data-node-id]')?.getAttribute('data-node-id');
    const node = state.nodes.find(node => node.id === nodeId);
    if (!node) return { ...current, to, nodeId: undefined, portId: undefined, plan: undefined, error: 'Drop on a component or a compatible port.' };
    const explicitPort = element?.closest('[data-port-id]')?.getAttribute('data-port-id');
    const candidates = explicitPort ? node.ports.filter(port => port.id === explicitPort) : [...node.ports].sort((a, b) => {
      const first = portPosition(node, a.id), second = portPosition(node, b.id);
      return (first.x - to.x) ** 2 + (first.y - to.y) ** 2 - (second.x - to.x) ** 2 - (second.y - to.y) ** 2;
    });
    let error = 'No compatible destination ports.';
    for (const port of candidates) {
      const plan = reconnectCables(state.nodes, state.edges, current.ids, current.end, node.id, port.id);
      if (typeof plan !== 'string') return { ...current, to, nodeId: node.id, portId: port.id, plan, error: undefined };
      error = plan;
    }
    return { ...current, to, nodeId: node.id, portId: undefined, plan: undefined, error };
  }, [svgRef]);
  /** Starts reconnecting: follows the pointer when given an event, otherwise waits for a port click. */
  const startReplug = useCallback((ids: string[], end: CableEnd, event?: React.PointerEvent<SVGElement>) => {
    if (readOnlyRef.current || !svgRef.current || !ids.length || event && (event.button !== 0 || !event.isPrimary)) return;
    event?.preventDefault(); event?.stopPropagation();
    gestureCancel.current?.(); onStart(); setNotice('');
    const svg = svgRef.current, state = useCanvasStore.getState(), first = state.edges.find(edge => edge.id === ids[0]);
    const node = state.nodes.find(node => node.id === (end === 'source' ? first?.sourceNodeId : first?.targetNodeId));
    if (!first || !node) return;
    const initial: Replug = { ids: [...ids], end, to: portPosition(node, end === 'source' ? first.sourcePortId : first.targetPortId), revision: state.geometryRevision };
    let stopped = false, moved = !event;
    const stop = (ev?: PointerEvent) => {
      if (stopped || ev && event && ev.pointerId !== event.pointerId) return;
      stopped = true;
      const pending = replugRef.current;
      if (ev?.type === 'pointerup' && moved && pending) {
        const drop = findReplugDrop(pending, ev.clientX, ev.clientY);
        if (drop.plan && drop.nodeId && drop.portId) finishReplug(drop.nodeId, drop.portId);
        else setNotice(drop.error ?? 'No cables were moved.');
      }
      gestureCancel.current = null; replugRef.current = null; setReplug(null);
      if (event) {
        svg.onpointermove = null; svg.onpointerup = null; svg.onpointercancel = null; svg.onlostpointercapture = null;
        if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      }
    };
    gestureCancel.current = () => stop();
    replugRef.current = initial;
    if (!event) { setReplug(initial); return; }
    const start = { x: event.clientX, y: event.clientY };
    svg.setPointerCapture(event.pointerId);
    svg.onpointermove = ev => {
      if (ev.pointerId !== event.pointerId) return;
      if (!(ev.buttons & 1)) return stop(ev);
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      moved = true;
      const next = findReplugDrop(replugRef.current ?? initial, ev.clientX, ev.clientY);
      replugRef.current = next; setReplug(next);
    };
    svg.onpointerup = stop; svg.onpointercancel = stop; svg.onlostpointercapture = stop;
  }, [findReplugDrop, finishReplug, gestureCancel, onStart, readOnlyRef, replugRef, setNotice, svgRef]);
  /** Pressing on a cable selects it and starts moving whichever end is nearer. */
  const cableDown = useCallback((edge: Edge, event: React.PointerEvent<SVGElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.stopPropagation();
    const state = useCanvasStore.getState();
    if (event.shiftKey || event.ctrlKey || event.metaKey) return state.selectEdge(edge.id, true);
    if (!state.selectedEdgeIds.includes(edge.id)) state.selectEdge(edge.id);
    if (readOnlyRef.current || !svgRef.current) return;
    const point = toWorld({ x: event.clientX, y: event.clientY }, svgRef.current, state.viewport);
    const source = state.nodes.find(node => node.id === edge.sourceNodeId), target = state.nodes.find(node => node.id === edge.targetNodeId);
    if (!source || !target) return;
    const a = portPosition(source, edge.sourcePortId), b = portPosition(target, edge.targetPortId);
    const end = (point.x - a.x) ** 2 + (point.y - a.y) ** 2 < (point.x - b.x) ** 2 + (point.y - b.y) ** 2 ? 'source' : 'target';
    startReplug(useCanvasStore.getState().selectedEdgeIds, end, event);
  }, [readOnlyRef, startReplug, svgRef]);
  useEffect(() => {
    const current = replugRef.current;
    if (current && (readOnly || geometryRevision !== current.revision || JSON.stringify(selectedEdgeIds) !== JSON.stringify(current.ids))) gestureCancel.current?.();
  }, [geometryRevision, selectedEdgeIds, readOnly, gestureCancel, replugRef]);
  useEffect(() => () => gestureCancel.current?.(), [gestureCancel]);
  return { replug, startReplug, cableDown, finishReplug };
}

/** Handles on both ends of every selected cable. */
export function ReconnectHandles({ edges, zoom, onStart }: {
  edges: PlacedEdge[]; zoom: number; onStart: (end: CableEnd, event?: React.PointerEvent<SVGElement>) => void;
}) {
  return <g className="cable-reconnect-handles">{edges.flatMap(item => (['source', 'target'] as const).map(end => <circle key={`${item.edge.id}-${end}`} className="cable-end"
    data-node-id={end === 'source' ? item.sourceNode.id : item.targetNode.id} data-port-id={end === 'source' ? item.sourcePort.id : item.targetPort.id}
    cx={item[end].x} cy={item[end].y} r={12 / zoom} vectorEffect="non-scaling-stroke" role="button" tabIndex={0}
    aria-label={`Reconnect ${end} of ${item.edge.label || item.sourcePort.label}`}
    onPointerDown={event => onStart(end, event)}
    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onStart(end); } }} />))}</g>;
}

/** Dashed previews of the cables being moved, green once the drop would succeed. */
export function ReconnectPreview({ replug, routeInputs, graphIndex, zoom }: {
  replug: Replug; routeInputs: EdgeRouteInput[]; graphIndex: GraphIndex; zoom: number;
}) {
  const moving = useMemo(() => new Set(replug.ids), [replug.ids]);
  const planned = useMemo(() => new Map(replug.plan?.map(edge => [edge.id, edge])), [replug.plan]);
  return <g className="cable-reconnect-preview" pointerEvents="none">{routeInputs.filter(input => moving.has(input.id)).map(input => {
    const edge = planned.get(input.id);
    const node = edge && graphIndex.nodeById.get(replug.end === 'source' ? edge.sourceNodeId : edge.targetNodeId);
    const portId = edge && (replug.end === 'source' ? edge.sourcePortId : edge.targetPortId);
    const point = node && portId ? portPosition(node, portId) : replug.to;
    const port = node?.ports.find(port => port.id === portId);
    const route = routeManualConnection({ ...input, [replug.end]: point, [`${replug.end}Side`]: node && port ? portDirection(node, port) : input[`${replug.end}Side`] });
    return <g key={input.id}><path d={route.path} fill="none" stroke={replug.plan ? '#16a34a' : '#2563eb'} strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />{node && <circle cx={point.x} cy={point.y} r={10 / zoom} fill="none" stroke="#16a34a" strokeWidth={2} vectorEffect="non-scaling-stroke" />}</g>;
  })}</g>;
}

