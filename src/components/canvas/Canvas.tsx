import { flushSync } from 'react-dom';
import { intersects, viewportBounds, pointBounds, mergeBounds } from './visibility';
import type { Rect } from './geometry';
import { reportClientEvent } from '../../store/clientEvents';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useCanvasStore } from '../../store/canvasStore';
import type { Edge, Node, Port, XY } from '../../types/graph';
import CanvasEdge from './CanvasEdge';
import CanvasNode from './CanvasNode';
import { CABLE_LANE_SPACING, GRID, HALF_GRID, PORT_MARGIN, ROUTING_PITCH, nodeHeight, nodeWidth, pointsToSvgPath, portDirection, portPosition, orthogonalPathHitsRect, cableObstacleRect, routeEdges, routeOrthogonalConnection, snapXY, straightPath, toWorld } from './geometry';
import type { EdgeRouteInput, RoutedEdge } from './geometry';
import { RoutingWorkerClient } from './routingWorkerClient';
import type { CanvasDocument } from './share';
import type { PublishedRoute } from '../../server/projectShares';
import { findCrossings } from './router';
import type { CanvasData } from '../../store/canvasDocument';
import { canvasDataFromState } from '../../store/canvasDocument';
import { readLocalViewport, writeLocalViewport } from '../../store/localViewport';
import { clearCloudDraft, readCloudDraft, writeCloudDraft } from '../../store/cloudDraft';
import { createRevisionSaver } from '../../store/revisionSaver';
import { listenForAccountDeletion } from '../../store/accountLifecycle';
import { useCanvasTouch } from './touchGestures';
import type { SaveNotice } from '../../store/revisionSaver';
import { createGeometryIndex, createGraphIndex, resolveEdges } from '../../graph/indexes';
import { cableCategory } from '../../graph/cableCategories';
import { CABLE_HIGHLIGHT_GROUPS, isCableDimmed, matchesCable, parseHighlight } from '../../graph/cableHighlight';
import type { CableHighlight } from '../../graph/cableHighlight';
import type { GeometryIndex } from '../../graph/indexes';
import { componentFocusViewport, historyShortcut, shouldStartCanvasPan } from './canvasInteractions';
import { SIGNAL_TYPES } from '../../nodes/NodeTypes';
import { fanOutByNode, reconnectCables } from '../../graph/connections';
import type { CableEnd } from '../../graph/connections';
import { insertRouteWaypoint, ManualRouteCache, moveRouteWaypoint, nearestRoutePoint, routeManualConnection, routeWaypoints, snapCablePoint } from './manualRouting';
import { Button, buttonVariants } from '../ui/button';
import { Switch } from '../ui/switch';
import { NativeSelect, NativeSelectOption, NativeSelectOptGroup } from '../ui/native-select';
import { ArrowLeft, Check, CloudOff, FileDown, LoaderCircle, Printer, Undo2, Redo2, X, Plus, Minus, Maximize2 } from 'lucide-react';

type Endpoint = { node: Node; port: Port };
type Draft = (Endpoint & { to: XY }) | null;
type Clipboard = { nodes: Node[]; edges: Edge[] };
type Replug = { ids: string[]; end: CableEnd; to: XY; revision: number; nodeId?: string; portId?: string; plan?: Edge[]; error?: string };
type RouteEdit = { adding: boolean; bend: number | null; draft: XY[] | null };
const idleRouteEdit: RouteEdit = { adding: false, bend: null, draft: null };
const FloatingToolbar = lazy(() => import('../panels/FloatingToolbar'));

const NO_POINTS: XY[] = [];
const LOCAL_ROUTE_LIMIT = 32;
const LOCAL_ROUTE_OPTIONS = { portMargin: PORT_MARGIN, laneSpacing: CABLE_LANE_SPACING, obstacleClearance: HALF_GRID };
const contains = (outer: Rect, inner: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const samePoint = (a: XY, b: XY) => a.x === b.x && a.y === b.y;
const sameRouteInput = (a: EdgeRouteInput | undefined, b: EdgeRouteInput) => !!a
  && a.sourceNodeId === b.sourceNodeId && a.targetNodeId === b.targetNodeId
  && samePoint(a.source, b.source) && samePoint(a.target, b.target)
  && a.sourceSide === b.sourceSide && a.targetSide === b.targetSide && a.category === b.category
  && JSON.stringify(a.waypoints ?? []) === JSON.stringify(b.waypoints ?? []);

/** Crossings drawn as hops on this cable's horizontal runs, ignoring cables that are being moved. */
const cableHops = (route: RoutedEdge, moving: ReadonlySet<string>) => {
  const hops = route.crossings.filter(crossing => !moving.has(crossing.withEdgeId)
    && route.points[crossing.segmentIndex]?.y === route.points[crossing.segmentIndex + 1]?.y).map(crossing => crossing.point);
  return hops.length ? hops : undefined;
};

type CloudProject = { id: string; title: string; document: CanvasData; revision: number; csrfToken: string; disableCulling?: boolean };
type ProjectView = { title: string; document: CanvasData; automaticRouting: boolean; routes?: PublishedRoute[]; publishedAt?: number | null };

export default function Canvas({ project, view }: { project?: CloudProject; view?: ProjectView }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [touchTargets] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const [canvasSize, setCanvasSize] = useState({width:0,height:0});
  const [exportAll, setExportAll] = useState(false);
  const cableBoundsRef = useRef<Rect | undefined>(undefined);
  useEffect(() => {
    if (!svgRef.current) return;
    const observer = new ResizeObserver(entries => { const {width,height}=entries[0].contentRect; setCanvasSize({width,height}); });
    observer.observe(svgRef.current); return () => observer.disconnect();
  }, []);
  // Pan and zoom never re-render the scene: the transform is written straight
  // to the DOM, and React only hears about the viewport when the zoom level
  // changes or the view leaves the culling window (a screen of margin each side).
  const sceneRef = useRef<SVGGElement>(null);
  const zoom = useCanvasStore(state => state.viewport.zoom);
  const [cullWindow, setCullWindow] = useState<Rect | null>(null);
  useLayoutEffect(() => {
    const apply = (viewport: { x: number; y: number; zoom: number }) => {
      sceneRef.current?.setAttribute('transform', `translate(${viewport.x} ${viewport.y}) scale(${viewport.zoom})`);
      if (!canvasSize.width) return;
      const seen = viewportBounds(viewport, canvasSize.width, canvasSize.height, 0);
      setCullWindow(current => current && contains(current, seen) ? current
        : viewportBounds(viewport, canvasSize.width, canvasSize.height, Math.max(canvasSize.width, canvasSize.height) / 2));
    };
    apply(useCanvasStore.getState().viewport);
    return useCanvasStore.subscribe((next, previous) => { if (next.viewport !== previous.viewport) apply(next.viewport); });
  }, [canvasSize.width, canvasSize.height]);
  const gestureCancel = useRef<(() => void) | null>(null);
  const replugRef = useRef<Replug | null>(null);
  const [replug, setReplug] = useState<Replug | null>(null);
  const [cableSelectionBox, setCableSelectionBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [replugNotice, setReplugNotice] = useState('');
  // Refusals from the store (such as the project size limit) share the status line.
  const storeNotice = useCanvasStore(state => state.notice);
  useEffect(() => {
    if (!storeNotice) return;
    setReplugNotice(storeNotice);
    const timer = setTimeout(() => useCanvasStore.getState().clearNotice(), 100);
    return () => clearTimeout(timer);
  }, [storeNotice]);
  const clipboard = useRef<Clipboard | null>(null);
  const pasteCount = useRef(0);
  const routeCache = useRef(new Map<string, RoutedEdge>());
  const routeInputCache = useRef(new Map<string, EdgeRouteInput>());
  const manualRouteCache = useRef(new ManualRouteCache());
  const routingClient = useRef<RoutingWorkerClient | null>(null);
  const geometryCache = useRef<GeometryIndex | undefined>(undefined);
  const fitAfterRouting = useRef(false);
  const readOnlyRef = useRef(!!view);
  const wheelFrame = useRef(0);
  const focusFrame = useRef(0);
  const wheelPending = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const draftFrame = useRef(0);
  const draftPending = useRef<XY | null>(null);
  const draftRef = useRef<Draft>(null);
  const s = useCanvasStore(useShallow(state => ({
    nodes: state.nodes, edges: state.edges, spaces: state.spaces, vlans: state.vlans,
    selectedNodeId: state.selectedNodeId, selectedEdgeId: state.selectedEdgeId, selectedEdgeIds: state.selectedEdgeIds, selectedVlanId: state.selectedVlanId, selectedNodeIds: state.selectedNodeIds,
    draggingNodeId: state.draggingNodeId, geometryRevision: state.geometryRevision,
    setViewport: state.setViewport, selectNode: state.selectNode, selectEdge: state.selectEdge,
    deleteNode: state.deleteNode, deleteEdge: state.deleteEdge, undo: state.undo, redo: state.redo,
    pasteNodes: state.pasteNodes, selectAll: state.selectAll, moveSpace: state.moveSpace,
    importCanvas: state.importCanvas, loadShared: state.loadShared, autoAlign: state.autoAlign,
  })));
  const [draft, setDraft] = useState<Draft>(null);
  const [connection, setConnection] = useState<Endpoint | null>(null);
  const [space, setSpace] = useState(false);
  const [readOnly, setReadOnly] = useState(!!view);
  const [routeVersion, setRouteVersion] = useState(0);
  const [routing, setRouting] = useState(false);
  // The routing mode belongs to the document, so every device shows it the same way.
  const automaticRouting = useCanvasStore(state => state.routing === 'automatic');
  const [cableHighlight, setCableHighlight] = useState<CableHighlight>(null);
  const [routeEdit, setRouteEdit] = useState<RouteEdit>(idleRouteEdit);
  const [bendPreview, setBendPreview] = useState<XY | null>(null);
  useEffect(() => { setBendPreview(null); }, [routeEdit.adding, s.selectedEdgeId]);
  useEffect(() => { setRouteEdit(idleRouteEdit); }, [s.selectedEdgeId, readOnly]);
  const [saveNotice, setSaveNotice] = useState<SaveNotice>({ state: 'saved', localUnavailable: false });
  const saveState = saveNotice.state;
  const projectSaver = useRef<ReturnType<typeof createRevisionSaver<CanvasData>> | null>(null);
  const discardDraft = useRef(false);
  useEffect(() => {
    if (!project) return;
    const accountId = document.querySelector<HTMLMetaElement>('meta[name="iko-account"]')?.content;
    if (accountId) return listenForAccountDeletion(accountId, () => { discardDraft.current = true; projectSaver.current?.dispose(); });
  }, [project]);
  const [copyNotice, setCopyNotice] = useState('');
  const graphIndex = useMemo(() => createGraphIndex(s.nodes), [s.nodes]);
  const geometryIndex = useMemo(() => {
    const next = createGeometryIndex(s.nodes, geometryCache.current);
    geometryCache.current = next;
    return next;
  }, [s.nodes]);
  const resolvedEdges = useMemo(() => resolveEdges(s.edges, graphIndex).flatMap(resolved => {
    const source = geometryIndex.byNodeId.get(resolved.sourceNode.id)?.ports.get(resolved.sourcePort.id);
    const target = geometryIndex.byNodeId.get(resolved.targetNode.id)?.ports.get(resolved.targetPort.id);
    return source && target ? [{ ...resolved, source: source.position, target: target.position, sourceDirection: source.direction, targetDirection: target.direction }] : [];
  }), [s.edges, graphIndex, geometryIndex]);
  const highlightGroups = useMemo(() => CABLE_HIGHLIGHT_GROUPS.map(group => ({
    ...group,
    options: group.options.map(option => ({ ...option, count: resolvedEdges.filter(item => matchesCable(option.highlight, item.sourcePort, item.targetPort)).length })),
  })), [resolvedEdges]);
  const highlightOption = highlightGroups.flatMap(group => group.options).find(option => option.highlight === cableHighlight);
  const routeInputs = useMemo<EdgeRouteInput[]>(() => resolvedEdges.map(resolved => ({
    id: resolved.edge.id, source: resolved.source, target: resolved.target,
    sourceNodeId: resolved.sourceNode.id, targetNodeId: resolved.targetNode.id,
    sourceSide: resolved.sourceDirection, targetSide: resolved.targetDirection, waypoints: resolved.edge.waypoints,
    category: cableCategory(resolved.sourcePort),
  })), [resolvedEdges]);

  const clearDraft = useCallback(() => {
    if (draftFrame.current) cancelAnimationFrame(draftFrame.current);
    draftFrame.current = 0; draftPending.current = null; draftRef.current = null; setDraft(null);
  }, []);
  const cancelTouchEditing = useCallback(() => {
    gestureCancel.current?.(); clearDraft(); setConnection(null); setRouteEdit(idleRouteEdit);
  }, [clearDraft]);
  useCanvasTouch(svgRef, readOnly, cancelTouchEditing, routeEdit.adding);

  useEffect(() => {
    const client = new RoutingWorkerClient({
      createWorker: () => new Worker(new URL('./routing.worker.ts', import.meta.url), { type: 'module' }),
      onRoutes: (response, job) => {
        routeCache.current = new Map(response.routes.map(route => [route.id, route]));
        routeInputCache.current = new Map(job.edges.map(input => [input.id, input]));
        setRouteVersion(version => version + 1);
      },
      onError: () => reportClientEvent('worker_failure', project?.csrfToken),
      onStateChange: setRouting,
      onTelemetry: telemetry => {
        if (typeof performance !== 'undefined') {
          performance.clearMeasures('iko-connect:cable-routing');
          performance.measure('iko-connect:cable-routing', {
            start: Math.max(0, performance.now() - telemetry.roundTripMs),
            duration: telemetry.roundTripMs,
            detail: telemetry,
          });
        }
        if (import.meta.env.DEV) console.debug('Cable routing telemetry', telemetry);
      },
    });
    routingClient.current = client;
    return () => { client.dispose(); routingClient.current = null; };
  }, []);

  useEffect(() => {
    const store = useCanvasStore.getState();
    if (view) {
      // Older documents carry no routing mode: use the one chosen for the link.
      store.loadShared({ ...view.document, routing: view.document.routing ?? (view.automaticRouting ? 'automatic' : 'manual') });
      // Shared links open fitted to the screen (phones included), not at the
      // owner's last pan/zoom.
      const frame = requestAnimationFrame(() => requestAnimationFrame(() => fit()));
      return () => cancelAnimationFrame(frame);
    }
    let blocked = false, recovered = false, revision = project?.revision ?? 0;
    if (project) {
      store.loadShared(project.document);
      const draft = readCloudDraft(project.id);
      if (draft && JSON.stringify(draft.document) !== JSON.stringify(project.document)) {
        const conflict = draft.revision !== project.revision;
        if (window.confirm(conflict
          ? 'A local unsaved draft conflicts with the server. Recover it to save a copy? It will not overwrite the server.'
          : 'Recover unsaved local changes for this project?')) {
          store.loadShared(draft.document);
          recovered = true; blocked = conflict; revision = draft.revision;
        } else clearCloudDraft(project.id);
      } else if (draft) clearCloudDraft(project.id);
      const viewport = readLocalViewport(project.id);
      if (viewport) store.setViewport(viewport);
    } else store.loadFromStorage();
    const saver = project ? createRevisionSaver({
      revision, initialState: blocked ? 'conflict' : 'saved',
      // The viewport is per person (kept locally); the server copy stays fixed
      // so panning never creates revisions, drafts or conflicts.
      getDocument: () => ({ ...canvasDataFromState(useCanvasStore.getState()), viewport: project.document.viewport }),
      writeDraft: (rev, document) => { const okay = writeCloudDraft(project.id, rev, document); if (!okay) reportClientEvent('draft_failure', project.csrfToken); return okay; },
      clearDraft: () => clearCloudDraft(project.id),
      onNotice: setSaveNotice,
      save: async (document, rev) => {
        const body = JSON.stringify({ document, revision: rev });
        const response = await fetch(`/api/projects/${project.id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': project.csrfToken },
          body, keepalive: new Blob([body]).size < 60_000, signal: AbortSignal.timeout(15_000),
        });
        const result = await response.json().catch(() => ({})) as { revision?: number };
        return { status: response.status, revision: result.revision };
      },
    }) : null;
    projectSaver.current = saver;
    if (blocked) setSaveNotice({ state: 'conflict', localUnavailable: false });
    let previous = useCanvasStore.getState(), saveTimer = 0, viewportTimer = 0, activeDirty = false;
    const localSave = () => { if (saveTimer) clearTimeout(saveTimer); saveTimer = window.setTimeout(() => store.saveToStorage(), 250); };
    const viewportSave = () => {
      if (!project) return localSave();
      if (viewportTimer) clearTimeout(viewportTimer);
      viewportTimer = window.setTimeout(() => writeLocalViewport(project.id, useCanvasStore.getState().viewport), 250);
    };
    const unsubscribe = useCanvasStore.subscribe(next => {
      const changed = next.nodes !== previous.nodes || next.edges !== previous.edges || next.spaces !== previous.spaces || next.vlans !== previous.vlans || next.routing !== previous.routing;
      const committed = (!!previous.transaction && !next.transaction) || (!!previous.draggingNodeId && !next.draggingNodeId);
      if (!readOnlyRef.current) {
        if (next.transaction || next.draggingNodeId) { activeDirty ||= changed; if (changed) saver?.editing(); }
        else if (changed || committed && activeDirty) {
          if (saver) saver.changed(true); else localSave();
          activeDirty = false;
        }
        if (next.viewport !== previous.viewport) viewportSave();
      }
      previous = next;
    });
    const checkpoint = () => {
      if (readOnlyRef.current || discardDraft.current) return;
      if (saver) {
        if (activeDirty) saver.changed();
        saver.checkpoint(); void saver.flush();
      } else store.saveToStorage();
    };
    const hidden = () => { if (document.visibilityState === 'hidden') checkpoint(); };
    const online = () => saver?.retry();
    if (recovered) saver?.changed();
    if (!project) localSave();
    window.addEventListener('online', online); window.addEventListener('pagehide', checkpoint);
    document.addEventListener('visibilitychange', hidden); window.addEventListener('pointerup', clearDraft);
    return () => {
      unsubscribe(); if (activeDirty) saver?.changed(); saver?.checkpoint(); saver?.dispose(); projectSaver.current = null;
      if (saveTimer) clearTimeout(saveTimer);
      if (viewportTimer) { clearTimeout(viewportTimer); if (project) writeLocalViewport(project.id, useCanvasStore.getState().viewport); }
      if (wheelFrame.current) cancelAnimationFrame(wheelFrame.current);
      if (draftFrame.current) cancelAnimationFrame(draftFrame.current);
      window.removeEventListener('pagehide', checkpoint); window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pointerup', clearDraft);
    };
  }, [clearDraft, project, view]);

  const saveProjectCopy = async () => {
    if (!project) return;
    const snapshot = canvasDataFromState(useCanvasStore.getState());
    setCopyNotice('Saving a copy…');
    try {
      const response = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': project.csrfToken }, body: JSON.stringify({ title: `${project.title} (copy)`, document: snapshot }) });
      const result = await response.json() as { id?: string };
      if (!response.ok || !result.id) throw new Error('copy');
      const latest = useCanvasStore.getState();
      if (snapshot.nodes === latest.nodes && snapshot.edges === latest.edges && snapshot.spaces === latest.spaces && snapshot.vlans === latest.vlans && snapshot.viewport === latest.viewport) {
        discardDraft.current = true; projectSaver.current?.dispose(); clearCloudDraft(project.id); window.location.assign(`/app/${result.id}/`);
      } else setCopyNotice('Copy saved. Newer edits remain here; save another copy to include them.');
    } catch { setCopyNotice('Could not save a copy. Download your changes or sign in again.'); }
  };
  const downloadDraft = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ type: 'iko-connect', version: 1, readOnly: false, canvas: canvasDataFromState(useCanvasStore.getState()) }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'iko-connect-unsaved.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const finishReplug = useCallback((nodeId: string, portId: string) => {
    const current = replugRef.current, latest = useCanvasStore.getState();
    if (!current || readOnlyRef.current || latest.geometryRevision !== current.revision
      || JSON.stringify(latest.selectedEdgeIds) !== JSON.stringify(current.ids)) return;
    const error = latest.reconnectEdges(current.ids, current.end, nodeId, portId);
    setReplugNotice(error ?? `Reconnected ${current.ids.length} cable${current.ids.length === 1 ? '' : 's'}.`);
  }, []);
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
  }, []);
  const startReplug = useCallback((ids: string[], end: CableEnd, event?: React.PointerEvent<SVGElement>) => {
    if (readOnlyRef.current || !svgRef.current || !ids.length || event && (event.button !== 0 || !event.isPrimary)) return;
    event?.preventDefault(); event?.stopPropagation();
    gestureCancel.current?.(); clearDraft(); setConnection(null); setRouteEdit(idleRouteEdit); setReplugNotice('');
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
        else setReplugNotice(drop.error ?? 'No cables were moved.');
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
  }, [clearDraft, findReplugDrop, finishReplug]);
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
  }, [startReplug]);
  useEffect(() => {
    const current = replugRef.current;
    if (current && (readOnly || s.geometryRevision !== current.revision || JSON.stringify(s.selectedEdgeIds) !== JSON.stringify(current.ids))) gestureCancel.current?.();
  }, [s.geometryRevision, s.selectedEdgeIds, readOnly]);
  useEffect(() => () => gestureCancel.current?.(), []);
  const selectCableBox = (event: React.PointerEvent<SVGSVGElement>) => {
    const svg = event.currentTarget, state = useCanvasStore.getState();
    const start = toWorld({ x: event.clientX, y: event.clientY }, svg, state.viewport);
    const additive = event.shiftKey || event.ctrlKey || event.metaKey, previous = state.selectedEdgeIds;
    const revision = state.geometryRevision;
    let box = { x: start.x, y: start.y, w: 0, h: 0 }, moved = false, stopped = false;
    event.preventDefault(); gestureCancel.current?.(); setConnection(null);
    const stop = (ev?: PointerEvent) => {
      if (stopped || ev && ev.pointerId !== event.pointerId) return;
      stopped = true;
      if (ev?.type === 'pointerup' && useCanvasStore.getState().geometryRevision === revision) {
        const ids = moved ? resolvedEdges.filter(item => orthogonalPathHitsRect(edgeRoutes.get(item.edge.id)?.points ?? [], box)).map(item => item.edge.id) : [];
        state.selectEdges(additive ? [...previous, ...ids] : ids);
      }
      gestureCancel.current = null; setCableSelectionBox(null);
      svg.onpointermove = null; svg.onpointerup = null; svg.onpointercancel = null; svg.onlostpointercapture = null;
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    };
    gestureCancel.current = () => stop();
    svg.setPointerCapture(event.pointerId);
    svg.onpointermove = ev => {
      if (ev.pointerId !== event.pointerId) return;
      if (!(ev.buttons & 1)) return stop(ev);
      const to = toWorld({ x: ev.clientX, y: ev.clientY }, svg, useCanvasStore.getState().viewport);
      moved ||= Math.hypot(to.x - start.x, to.y - start.y) * state.viewport.zoom >= 4;
      box = { x: Math.min(start.x, to.x), y: Math.min(start.y, to.y), w: Math.abs(to.x - start.x), h: Math.abs(to.y - start.y) };
      if (moved) setCableSelectionBox(box);
    };
    svg.onpointerup = stop; svg.onpointercancel = stop; svg.onlostpointercapture = stop;
  };
  const panStart = (e: React.PointerEvent<SVGSVGElement>) => {
    const insideGroup = !!(e.target as Element).closest('g');
    if (!(readOnlyRef.current && e.button === 0) && !shouldStartCanvasPan(e.button, space, insideGroup)) {
      if (e.button === 0 && e.isPrimary && !insideGroup) selectCableBox(e);
      return;
    }
    e.preventDefault();
    setConnection(null);
    const store = useCanvasStore.getState();
    if (!store.selectedEdgeIds.length || readOnlyRef.current) store.selectNode(null);
    const start = { x: e.clientX, y: e.clientY, viewport: store.viewport };
    const svg = e.currentTarget, buttonMask = e.button === 1 ? 4 : 1;
    let frame = 0, pending: { x: number; y: number } | null = null;
    const apply = () => {
      frame = 0;
      if (!pending || Math.hypot(pending.x - start.x, pending.y - start.y) < 3) return;
      store.setViewport({ ...start.viewport, x: start.viewport.x + pending.x - start.x, y: start.viewport.y + pending.y - start.y });
    };
    const stop = (ev: PointerEvent) => {
      if (frame) cancelAnimationFrame(frame);
      apply();
      svg.releasePointerCapture(ev.pointerId); svg.onpointermove = null; svg.onpointerup = null; svg.onpointercancel = null;
    };
    svg.setPointerCapture(e.pointerId);
    svg.onpointermove = ev => {
      if ((ev.buttons & buttonMask) === 0) return stop(ev);
      pending = { x: ev.clientX, y: ev.clientY };
      if (!frame) frame = requestAnimationFrame(apply);
    };
    svg.onpointerup = stop; svg.onpointercancel = stop;
  };
  const cancelFocus = useCallback(() => {
    if (focusFrame.current) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = 0;
  }, []);
  useEffect(() => cancelFocus, [cancelFocus]);
  const focusComponent = useCallback(() => {
    const state = useCanvasStore.getState(), svg = svgRef.current;
    const node = state.nodes.find(node => node.id === state.selectedNodeId);
    if (!svg || !node || state.draggingNodeId) return;
    cancelFocus();
    const bounds = svg.getBoundingClientRect();
    const sidebar = document.querySelector('.side-stack')?.getBoundingClientRect();
    const right = sidebar ? Math.max(0, Math.min(bounds.width, sidebar.left - bounds.left - 24)) : bounds.width;
    // A full-width mobile sidebar leaves no useful area beside it.
    const width = right >= 240 ? right : bounds.width;
    const destination = componentFocusViewport({ x: node.position.x, y: node.position.y, w: nodeWidth(node), h: nodeHeight(node) }, {
      x: 24, y: 24, w: Math.max(1, width - 48), h: Math.max(1, bounds.height - 88),
    });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { state.setViewport(destination); return; }
    const start = state.viewport, started = performance.now();
    let previous = start;
    const animate = (now: number) => {
      focusFrame.current = 0;
      const current = useCanvasStore.getState();
      if (current.viewport !== previous || current.selectedNodeId !== node.id) return;
      const progress = Math.min(1, (now - started) / 360), eased = 1 - (1 - progress) ** 3;
      previous = progress === 1 ? destination : {
        x: start.x + (destination.x - start.x) * eased,
        y: start.y + (destination.y - start.y) * eased,
        zoom: start.zoom + (destination.zoom - start.zoom) * eased,
      };
      current.setViewport(previous);
      if (progress < 1) focusFrame.current = requestAnimationFrame(animate);
    };
    focusFrame.current = requestAnimationFrame(animate);
  }, [cancelFocus]);
  const wheel = useCallback((e: WheelEvent) => {
    cancelFocus();
    e.preventDefault();
    e.stopPropagation();
    const viewport = wheelPending.current ?? useCanvasStore.getState().viewport;
    if (!e.ctrlKey && !e.metaKey) {
      wheelPending.current = { ...viewport, x: viewport.x - (e.shiftKey ? e.deltaY || e.deltaX : e.deltaX), y: viewport.y - (e.shiftKey ? 0 : e.deltaY) };
    } else {
      const r = svgRef.current?.getBoundingClientRect();
      if (!r) return;
      const world = { x: (e.clientX - r.left - viewport.x) / viewport.zoom, y: (e.clientY - r.top - viewport.y) / viewport.zoom };
      const zoom = Math.min(3, Math.max(0.2, viewport.zoom * Math.exp(-e.deltaY * 0.001)));
      wheelPending.current = { x: e.clientX - r.left - world.x * zoom, y: e.clientY - r.top - world.y * zoom, zoom };
    }
    if (!wheelFrame.current) wheelFrame.current = requestAnimationFrame(() => {
      wheelFrame.current = 0;
      if (wheelPending.current) useCanvasStore.getState().setViewport(wheelPending.current);
      wheelPending.current = null;
    });
  }, [cancelFocus]);
  useEffect(() => {
    const canvas = svgRef.current;
    if (!canvas) return;
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [wheel]);
  const fit = useCallback(() => {
    cancelFocus();
    const { nodes, setViewport } = useCanvasStore.getState();
    if (!svgRef.current || !nodes.length) return;
    const r = svgRef.current.getBoundingClientRect(), pad = 64;
    const panelWidth = document.querySelector('.side-stack')?.getBoundingClientRect().width ?? 0;
    const width = Math.max(200, r.width - panelWidth - (panelWidth ? 32 : 0));
    const box = cableBoundsRef.current;
    const cables = box ? {x:box.x,y:box.y,width:box.w,height:box.h} : undefined;
    const minX = Math.min(...nodes.map(n => n.position.x), cables?.x ?? Infinity), minY = Math.min(...nodes.map(n => n.position.y), cables?.y ?? Infinity);
    const maxX = Math.max(...nodes.map(n => n.position.x + nodeWidth(n)), cables ? cables.x + cables.width : -Infinity);
    const maxY = Math.max(...nodes.map(n => n.position.y + nodeHeight(n)), cables ? cables.y + cables.height : -Infinity);
    const zoom = Math.min(3, Math.max(.2, Math.min((width - pad * 2) / (maxX - minX), (r.height - pad * 2) / (maxY - minY))));
    setViewport({ x: (width - (maxX - minX) * zoom) / 2 - minX * zoom, y: (r.height - (maxY - minY) * zoom) / 2 - minY * zoom, zoom });
  }, [cancelFocus]);
  /** Zoom around the centre of the canvas, keeping what is in the middle in place. */
  const zoomBy = useCallback((factor: number) => {
    cancelFocus();
    const { viewport, setViewport } = useCanvasStore.getState(), r = svgRef.current?.getBoundingClientRect();
    const next = Math.min(3, Math.max(0.2, viewport.zoom * factor)), cx = (r?.width ?? 0) / 2, cy = (r?.height ?? 0) / 2;
    setViewport({ x: cx - (cx - viewport.x) * next / viewport.zoom, y: cy - (cy - viewport.y) * next / viewport.zoom, zoom: next });
  }, [cancelFocus]);
  useEffect(() => {
    if (fitAfterRouting.current && !routing) {
      fitAfterRouting.current = false;
      requestAnimationFrame(fit);
    }
  }, [routeVersion, routing, fit]);
  const dragSpace = (name: string, e: React.PointerEvent<SVGGElement>) => {
    // Only primary-button gestures move a space. Middle-button gestures bubble
    // to the SVG canvas so panning works exactly as it does over blank areas.
    if (e.button !== 0) return;
    e.stopPropagation();
    const state = useCanvasStore.getState();
    state.beginTransaction();
    const start = { x: e.clientX, y: e.clientY }, zoom = state.viewport.zoom;
    const g = e.currentTarget;
    let frame = 0, pending: { x: number; y: number } | null = null, applied = { x: 0, y: 0 };
    const apply = () => {
      frame = 0;
      if (!pending) return;
      const total = snapXY({ x: (pending.x - start.x) / zoom, y: (pending.y - start.y) / zoom });
      const delta = { x: total.x - applied.x, y: total.y - applied.y };
      if (delta.x || delta.y) { useCanvasStore.getState().moveSpace(name, delta.x, delta.y); applied = total; }
    };
    const stop = (ev: PointerEvent) => {
      if (frame) cancelAnimationFrame(frame);
      apply();
      if (ev.type === 'pointercancel') useCanvasStore.getState().cancelTransaction();
      else useCanvasStore.getState().commitTransaction();
      g.releasePointerCapture(ev.pointerId); g.onpointermove = null; g.onpointerup = null; g.onpointercancel = null;
    };
    g.setPointerCapture(e.pointerId);
    g.onpointermove = ev => {
      if ((ev.buttons & 1) === 0) return stop(ev);
      pending = { x: ev.clientX, y: ev.clientY };
      if (!frame) frame = requestAnimationFrame(apply);
    };
    g.onpointerup = stop; g.onpointercancel = stop;
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (e.key === 'Escape' && gestureCancel.current) { gestureCancel.current(); return; }
      if (e.key === 'Escape' && routeEdit.adding) { setRouteEdit(current => ({ ...current, adding: false })); setBendPreview(null); return; }
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
      const state = useCanvasStore.getState();
      if (e.key === 'Escape') cancelFocus();
      if (e.key.toLowerCase() === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing) {
        if (e.shiftKey) { e.preventDefault(); if (!e.repeat) fit(); }
        else if (state.selectedNodeId && !e.repeat) { e.preventDefault(); focusComponent(); }
        return;
      }
      if (e.code === 'Space') setSpace(true);
      if (readOnlyRef.current) {
        if (e.key === 'Delete' || e.key === 'Backspace' || historyShortcut(e.key, e.ctrlKey, e.metaKey, e.shiftKey)
          || (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') e.preventDefault();
        if (e.key === 'Escape') { clearDraft(); setConnection(null); state.selectEdge(null); }
        if ((e.ctrlKey || e.metaKey) && e.key === '0') { e.preventDefault(); state.setViewport({ ...state.viewport, zoom: 1 }); }
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); fit(); }
        return;
      }
      if (e.key === 'Escape') { clearDraft(); setConnection(null); state.selectNode(null); }
      if (e.key === 'Delete' || e.key === 'Backspace') { if (state.selectedNodeId) state.deleteNode(state.selectedNodeId); if (state.selectedEdgeIds.length) state.deleteEdges(state.selectedEdgeIds); }
      const historyAction = historyShortcut(e.key, e.ctrlKey, e.metaKey, e.shiftKey);
      if (historyAction) { e.preventDefault(); historyAction === 'redo' ? state.redo() : state.undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const ids = state.selectedNodeIds.length ? state.selectedNodeIds : state.selectedNodeId ? [state.selectedNodeId] : [];
        if (ids.length) {
          const selected = new Set(ids);
          clipboard.current = { nodes: state.nodes.filter(node => selected.has(node.id)), edges: state.edges.filter(edge => selected.has(edge.sourceNodeId) && selected.has(edge.targetNodeId)) };
          pasteCount.current = 0; e.preventDefault();
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && clipboard.current) {
        pasteCount.current++;
        state.pasteNodes(clipboard.current.nodes, clipboard.current.edges, { x: GRID * 2 * pasteCount.current, y: GRID * 2 * pasteCount.current });
        e.preventDefault();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); state.selectAll(); }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') state.setViewport({ ...state.viewport, zoom: 1 });
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') fit();
    };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') setSpace(false); };
    const blur = () => setSpace(false);
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, [cancelFocus, clearDraft, fit, focusComponent, routeEdit.adding]);

  useEffect(() => {
    const client = routingClient.current;
    if (!client) return;
    if (!automaticRouting) {
      client.cancel(); routeCache.current.clear(); routeInputCache.current.clear();
      return;
    }
    if (s.draggingNodeId) { client.cancel(); return; }
    // A published version needs no routing unless a route no longer fits.
    if (publishedRoutes.size && routeInputs.every(input => publishedRoutes.has(input.id))) { client.cancel(); return; }
    if (!routeInputs.length) {
      client.cancel();
      routeCache.current.clear(); routeInputCache.current.clear(); setRouteVersion(version => version + 1);
      return;
    }
    client.schedule({
      edges: routeInputs,
      nodes: s.nodes,
      options: { portMargin: PORT_MARGIN, laneSpacing: CABLE_LANE_SPACING, obstacleClearance: HALF_GRID },
    });
    // routeInputs/nodes are intentionally invalidated by geometryRevision.
  }, [s.geometryRevision, s.draggingNodeId, automaticRouting]);

  type DrawnRoute = { path: string; points: XY[]; blocked?: boolean; hops?: XY[] };
  // A published version carries the routes its owner saw. Each is used only
  // if it still starts and ends on its cable's ports; anything else is routed.
  const publishedRoutes = useMemo(() => {
    if (!view?.routes?.length) return new Map<string, DrawnRoute>();
    const inputs = new Map(routeInputs.map(input => [input.id, input]));
    const usable = view.routes.filter(route => {
      const input = inputs.get(route.id);
      return input && samePoint(route.points[0], input.source) && samePoint(route.points.at(-1)!, input.target);
    });
    const crossings = findCrossings(usable);
    return new Map(usable.map((route): [string, DrawnRoute] => {
      const hops = cableHops({ id: route.id, status: 'routed', points: route.points, path: '', crossings: crossings.get(route.id) ?? [] }, new Set());
      return [route.id, { path: pointsToSvgPath(route.points), points: route.points, ...(route.blocked ? { blocked: true } : {}), ...(hops ? { hops } : {}) }];
    }));
  }, [view, routeInputs]);
  const edgeRoutes = useMemo((): Map<string, DrawnRoute> => {
    if (!automaticRouting) return manualRouteCache.current.route(routeInputs);
    const draggedNode = s.draggingNodeId ? graphIndex.nodeById.get(s.draggingNodeId) : undefined;
    const cachedRoute = (input: EdgeRouteInput) => sameRouteInput(routeInputCache.current.get(input.id), input) ? routeCache.current.get(input.id) : undefined;
    // While dragging, reroute the device's own cables and any cable the
    // device now sits on.
    const draggedRect = draggedNode && cableObstacleRect(draggedNode);
    const moving = new Set(draggedNode ? routeInputs.filter(input => input.sourceNodeId === draggedNode.id || input.targetNodeId === draggedNode.id
      || orthogonalPathHitsRect(routeCache.current.get(input.id)?.points ?? [], draggedRect!)).map(input => input.id) : []);
    // Cables the worker has not routed yet (a dragged device's, or new ones)
    // are routed here, against every device, so they never cut through
    // equipment and then jump. Drag positions snap to the grid, so this runs
    // once per grid step; very large sets wait for the worker instead.
    const pending = routeInputs.filter(input => !publishedRoutes.has(input.id) && (moving.has(input.id) || !cachedRoute(input)?.path));
    let local = new Map<string, RoutedEdge>();
    if (pending.length && pending.length <= LOCAL_ROUTE_LIMIT) {
      try { local = new Map(routeEdges(pending, s.nodes, LOCAL_ROUTE_OPTIONS).map(route => [route.id, route])); }
      catch { /* Fall back to the simple routes below; the worker result follows. */ }
    }
    return new Map<string, DrawnRoute>(routeInputs.map((input): [string, DrawnRoute] => {
      const published = publishedRoutes.get(input.id);
      if (published) return [input.id, published];
      const cached = cachedRoute(input);
      // A cached route always has geometry; anything else falls back to a
      // flagged manual route below so a cable is never hidden.
      if (cached?.path && !moving.has(input.id)) return [input.id, { ...cached, hops: cableHops(cached, moving) }];
      const routed = local.get(input.id);
      if (routed?.path) return [input.id, routed.blocked ? { path: routed.path, points: routed.points, blocked: true } : { path: routed.path, points: routed.points }];
      const points = routeOrthogonalConnection(input.source, input.target, {
        sourceSide: input.sourceSide, targetSide: input.targetSide,
        portMargin: PORT_MARGIN, waypoints: input.waypoints,
      });
      return [input.id, { path: pointsToSvgPath(points), points, blocked: cached ? true : undefined }];
    }));
  }, [routeInputs, routeVersion, s.draggingNodeId, s.nodes, graphIndex, automaticRouting, publishedRoutes]);
  const portDown = useCallback((node: Node, port: Port, e: React.PointerEvent<SVGCircleElement>) => {
    e.stopPropagation();
    if (replugRef.current) return;
    const next = { node, port, to: portPosition(node, port.id) };
    draftRef.current = next; setDraft(next);
  }, []);
  const portUp = useCallback((node: Node, port: Port, e: React.PointerEvent<SVGCircleElement>) => {
    e.stopPropagation();
    const current = draftRef.current;
    if (current) setReplugNotice(useCanvasStore.getState().addEdge(current.node.id, current.port.id, node.id, port.id) ?? '');
    clearDraft();
  }, [clearDraft]);
  const moveDraft = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!draftRef.current || !svgRef.current) return;
    draftPending.current = snapXY(toWorld({ x: e.clientX, y: e.clientY }, svgRef.current, useCanvasStore.getState().viewport));
    if (!draftFrame.current) draftFrame.current = requestAnimationFrame(() => {
      draftFrame.current = 0;
      const point = draftPending.current;
      if (!point) return;
      setDraft(current => {
        const next = current ? { ...current, to: point } : null;
        draftRef.current = next;
        return next;
      });
      draftPending.current = null;
    });
  }, []);
  const portClick = useCallback((node: Node, port: Port) => {
    if (replugRef.current) { finishReplug(node.id, port.id); gestureCancel.current?.(); return; }
    if (!connection) return setConnection({ node, port });
    if (connection.node.id === node.id && connection.port.id === port.id) return setConnection(null);
    const clicked = { node, port };
    const forward = ['output', 'bidirectional'].includes(connection.port.side) && ['input', 'bidirectional'].includes(port.side);
    const source = forward ? connection : clicked, target = forward ? clicked : connection;
    if (['output', 'bidirectional'].includes(source.port.side) && ['input', 'bidirectional'].includes(target.port.side)) {
      setReplugNotice(useCanvasStore.getState().addEdge(source.node.id, source.port.id, target.node.id, target.port.id) ?? '');
      setConnection(null);
    } else setConnection({ node, port });
  }, [connection, finishReplug]);

  const openDocument = useCallback((document: CanvasDocument, merge = false) => {
    if (view) return;
    if (merge && !document.readOnly) return useCanvasStore.getState().importCanvas(document.canvas);
    readOnlyRef.current = document.readOnly;
    setReadOnly(document.readOnly);
    useCanvasStore.getState().loadShared(document.canvas);
  }, [view]);
  const selectedNodes = useMemo(() => new Set(s.selectedNodeIds), [s.selectedNodeIds]);
  const fanOut = useMemo(() => fanOutByNode(s.edges), [s.edges]);
  const selectedCables = useMemo(() => new Set(s.selectedEdgeIds), [s.selectedEdgeIds]);
  const edgeBounds = useMemo(() => new Map(resolvedEdges.map(item => [item.edge.id, pointBounds(edgeRoutes.get(item.edge.id)?.points.length ? edgeRoutes.get(item.edge.id)!.points : [item.source,item.target])!])), [resolvedEdges,edgeRoutes]);
  cableBoundsRef.current = useMemo(() => mergeBounds(edgeBounds.values()), [edgeBounds]);
    const culling = !project?.disableCulling && !exportAll && canvasSize.width > 0 && (s.nodes.length >= 100 || resolvedEdges.length >= 300);
  const visibleNodes = useMemo(() => culling && cullWindow ? s.nodes.filter(node => selectedNodes.has(node.id) || s.selectedNodeId === node.id || intersects(geometryIndex.byNodeId.get(node.id)!.rect, cullWindow)) : s.nodes,
    [culling, cullWindow, s.nodes, selectedNodes, s.selectedNodeId, geometryIndex]);
  const visibleEdges = useMemo(() => culling && cullWindow ? resolvedEdges.filter(item => selectedCables.has(item.edge.id) || intersects(edgeBounds.get(item.edge.id)!, cullWindow)) : resolvedEdges,
    [culling, cullWindow, resolvedEdges, selectedCables, edgeBounds]);
  // Below this zoom, port text is under 4px on screen: large diagrams draw an overview.
  const overview = culling && zoom < 0.35;
  const exportSnapshot = useCallback(() => {
    flushSync(() => setExportAll(true));
    try {
      const current = svgRef.current; if (!current) return undefined;
      const clone = current.cloneNode(true) as SVGSVGElement;
      clone.querySelectorAll('.route-edit-handles, .cable-reconnect-handles, .cable-reconnect-preview, .cable-selection-box').forEach(element=>element.remove());
      const scene = current.querySelector<SVGGElement>('[data-canvas-scene]')!, box=scene.getBBox();
      clone.querySelector('[data-canvas-scene]')?.removeAttribute('transform');
      const x=box.x-32,y=box.y-32,width=Math.max(200,box.width+64),height=Math.max(200,box.height+64);
      clone.setAttribute('viewBox',`${x} ${y} ${width} ${height}`);clone.setAttribute('width',String(width));clone.setAttribute('height',String(height));
      clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
      const background=clone.querySelector(':scope > rect'); if(background){background.setAttribute('x',String(x));background.setAttribute('y',String(y));background.setAttribute('width',String(width));background.setAttribute('height',String(height));}
      // Export text styling explicitly; the standalone file has no application stylesheet.
      const originals=current.querySelectorAll('text'), copies=clone.querySelectorAll('text');
      copies.forEach((text,index)=> {const style=getComputedStyle(originals[index]);for(const property of ['font-family','font-size','font-weight','fill']) text.style.setProperty(property,style.getPropertyValue(property));});
      return clone;
    } finally { flushSync(() => setExportAll(false)); }
  }, []);
  // Publishing copies the saved document and the routes on screen, so wait
  // for pending saves and routing to settle first.
  const edgeRoutesRef = useRef(edgeRoutes); edgeRoutesRef.current = edgeRoutes;
  const routingRef = useRef(routing); routingRef.current = routing;
  const prepareShare = useCallback(async (): Promise<PublishedRoute[] | string> => {
    const saver = projectSaver.current, settle = () => new Promise(resolve => setTimeout(resolve, 100));
    if (saver?.dirty) await saver.flush();
    for (let i = 0; i < 100 && (saver?.dirty || routingRef.current); i++) await settle();
    if (saver?.dirty) return 'Your latest changes are not saved yet. Publish again once the project shows Saved.';
    if (useCanvasStore.getState().routing !== 'automatic') return [];
    return [...edgeRoutesRef.current].filter(([, route]) => route.points.length > 1)
      .map(([id, route]) => ({ id, points: route.points, ...(route.blocked ? { blocked: true as const } : {}) }));
  }, []);
  /** Read-only export: the whole diagram as SVG, or printed (save as PDF) from a hidden frame. */
  const exportView = useCallback((format: 'svg' | 'pdf') => {
    const svg = exportSnapshot(); if (!svg || !view) return;
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title'); title.textContent = view.title; svg.prepend(title);
    const markup = new XMLSerializer().serializeToString(svg);
    const name = view.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'diagram';
    if (format === 'svg') {
      const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' })); link.download = `${name}.svg`;
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return;
    }
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
    const escapedName = name.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
    frame.srcdoc = `<!doctype html><title>${escapedName}</title><style>@page{margin:10mm}html,body{margin:0}svg{display:block;width:100%;height:auto;max-height:100vh}</style>${markup}`;
    frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 60_000); };
    document.body.append(frame);
  }, [exportSnapshot, view]);
  const autoAlign = useCallback(() => {
    const state = useCanvasStore.getState();
    state.autoAlign();
    fitAfterRouting.current ||= !!state.edges.length && useCanvasStore.getState().geometryRevision !== state.geometryRevision;
    requestAnimationFrame(fit);
  }, [fit]);
  const selectedResolvedEdge = resolvedEdges.find(item => item.edge.id === s.selectedEdgeId);
  const selectedRoute = selectedResolvedEdge && edgeRoutes.get(selectedResolvedEdge.edge.id);
  const bendPoints = routeEdit.draft ?? routeWaypoints(selectedRoute?.points ?? [], selectedResolvedEdge?.edge.waypoints);
  const editingRoute = !!selectedResolvedEdge && !readOnly && bendPoints.length <= 256;
  const selectedInput = routeInputs.find(input => input.id === s.selectedEdgeId);
  const guideRoute = selectedInput && routeManualConnection({ ...selectedInput, waypoints: bendPoints });
  const guidePoints = guideRoute?.points ?? [];
  const previewPins = editingRoute && routeEdit.adding && bendPreview
    ? insertRouteWaypoint(selectedRoute?.points.length ? selectedRoute.points : guidePoints, bendPoints, bendPreview).waypoints : null;
  const placementGuide = selectedInput && previewPins ? routeManualConnection({ ...selectedInput, waypoints: previewPins }) : null;
  const toggleAutomaticRouting = (enabled: boolean) => {
    routingClient.current?.cancel();
    routeCache.current.clear(); routeInputCache.current.clear();
    setRouteEdit(idleRouteEdit);
    useCanvasStore.getState().setRouting(enabled ? 'automatic' : 'manual');
  };
  const saveBends = (points: XY[]) => {
    if (!selectedResolvedEdge || readOnlyRef.current) return;
    const store = useCanvasStore.getState();
    if (points.length) store.setEdgeWaypoints(selectedResolvedEdge.edge.id, points, false);
    else store.resetEdgeRoute(selectedResolvedEdge.edge.id);
  };
  const insertBend = (point: XY) => {
    const next = insertRouteWaypoint(selectedRoute?.points.length ? selectedRoute.points : guidePoints, bendPoints, point);
    if (next.index < 0) return;
    saveBends(next.waypoints);
    setRouteEdit({ adding: false, bend: next.index, draft: null });
    setBendPreview(null);
    requestAnimationFrame(() => svgRef.current?.querySelectorAll<SVGElement>('.route-bend')[next.index]?.focus());
  };
  const addBend = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!editingRoute || !routeEdit.adding || event.button !== 0 || space || readOnlyRef.current || !svgRef.current) return;
    event.preventDefault(); event.stopPropagation();
    insertBend(snapCablePoint(toWorld({ x: event.clientX, y: event.clientY }, svgRef.current, useCanvasStore.getState().viewport)));
  };
  const previewBend = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!editingRoute || !routeEdit.adding || !svgRef.current) return;
    const point = snapCablePoint(toWorld({ x: event.clientX, y: event.clientY }, svgRef.current, useCanvasStore.getState().viewport));
    setBendPreview(previous => previous?.x === point.x && previous.y === point.y ? previous : point);
  };
  const addBendOnCable = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!editingRoute || routeEdit.draft || space || readOnlyRef.current || !svgRef.current
      || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest('.device-layer, .route-edit-handles, .cable-reconnect-handles')) return;
    const point = toWorld({ x: event.clientX, y: event.clientY }, svgRef.current, useCanvasStore.getState().viewport);
    const nearest = nearestRoutePoint(selectedRoute?.points.length ? selectedRoute.points : guidePoints, point);
    if (!nearest || nearest.distance * useCanvasStore.getState().viewport.zoom > 12) return;
    event.preventDefault(); event.stopPropagation();
    gestureCancel.current?.();
    insertBend(snapCablePoint(nearest.point));
  };
  const removeBend = (index: number) => {
    saveBends(bendPoints.filter((_, i) => i !== index));
    setRouteEdit(current => ({ ...current, bend: null, draft: null }));
    requestAnimationFrame(() => {
      const handles = svgRef.current?.querySelectorAll<SVGElement>('.route-bend');
      handles?.[Math.min(index, handles.length - 1)]?.focus();
    });
  };
  const dragBend = (index: number, event: React.PointerEvent<SVGElement>, run = false) => {
    if (event.button !== 0 || !event.isPrimary || !svgRef.current || readOnlyRef.current) return;
    event.preventDefault(); event.stopPropagation();
    gestureCancel.current?.();
    const circle = event.currentTarget, svg = svgRef.current, id = selectedResolvedEdge!.edge.id;
    const store = useCanvasStore.getState(), revision = store.geometryRevision;
    const start = toWorld({ x: event.clientX, y: event.clientY }, svg, store.viewport);
    const original = bendPoints;
    let pending = original, stopped = false;
    setRouteEdit(current => ({ ...current, adding: false, bend: run ? null : index }));
    const stop = (ev?: PointerEvent) => {
      if (stopped || ev && ev.pointerId !== event.pointerId) return;
      stopped = true;
      const latest = useCanvasStore.getState();
      if (ev?.type === 'pointerup' && circle.isConnected && latest.selectedEdgeId === id && latest.geometryRevision === revision
        && !readOnlyRef.current && pending !== original) latest.setEdgeWaypoints(id, pending, false);
      gestureCancel.current = null;
      setRouteEdit(current => ({ ...current, draft: null }));
      circle.onpointermove = null; circle.onpointerup = null; circle.onpointercancel = null; circle.onlostpointercapture = null;
      if (circle.hasPointerCapture(event.pointerId)) circle.releasePointerCapture(event.pointerId);
    };
    gestureCancel.current = () => stop();
    circle.setPointerCapture(event.pointerId);
    circle.onpointermove = ev => {
      if (ev.pointerId !== event.pointerId) return;
      if (!(ev.buttons & 1)) return stop(ev);
      const point = toWorld({ x: ev.clientX, y: ev.clientY }, svg, useCanvasStore.getState().viewport);
      const delta = snapCablePoint({ x: point.x - start.x, y: point.y - start.y });
      pending = moveRouteWaypoint(original, index, delta, run);
      setRouteEdit(current => ({ ...current, draft: pending }));
    };
    circle.onpointerup = stop; circle.onpointercancel = stop; circle.onlostpointercapture = stop;
  };
  const bendKey = (index: number, event: React.KeyboardEvent<SVGElement>, run = false) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault(); event.stopPropagation();
      if (!run && !routeEdit.draft) removeBend(index);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (routeEdit.draft) {
      if (event.key !== 'Escape') { event.preventDefault(); event.stopPropagation(); }
      return;
    }
    const x = (Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')) * ROUTING_PITCH;
    const y = (Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')) * ROUTING_PITCH;
    if (x || y) {
      event.preventDefault(); event.stopPropagation();
      saveBends(moveRouteWaypoint(bendPoints, index, { x, y }, run));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); event.stopPropagation(); setRouteEdit(current => ({ ...current, bend: run ? null : index }));
    }
  };
  const draggingCables = useMemo(() => new Set(replug?.ids), [replug?.ids]);
  const replugEdges = useMemo(() => new Map(replug?.plan?.map(edge => [edge.id, edge])), [replug?.plan]);
  const selectedVlan = s.vlans.find(vlan => vlan.id === s.selectedVlanId);
  const highlightedNodes = useMemo(() => new Set(selectedVlan ? (graphIndex.nodesByVlanId.get(selectedVlan.id) ?? []).map(node => node.id) : []), [selectedVlan, graphIndex]);
  const spaceBoxes = useMemo(() => s.spaces.map(space => {
    const ns = graphIndex.nodesBySpace.get(space.name) ?? [];
    if (!ns.length) return null;
    const pad = 32, minX = Math.min(...ns.map(node => node.position.x)) - pad, minY = Math.min(...ns.map(node => node.position.y)) - pad;
    const maxX = Math.max(...ns.map(node => node.position.x + geometryIndex.byNodeId.get(node.id)!.width)) + pad;
    const maxY = Math.max(...ns.map(node => node.position.y + geometryIndex.byNodeId.get(node.id)!.height)) + pad;
    return { ...space, x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }).filter(Boolean) as { name: string; color: string; x: number; y: number; w: number; h: number }[], [s.spaces, graphIndex, geometryIndex]);

  return <div className={`app${readOnly ? ' read-only' : ''}`} onPointerDownCapture={cancelFocus}>
    {view && <header className="project-bar"><a className="ui-brand" href="/"><span className="ui-mark" aria-hidden="true"><i /><i /><i /></span><span>Iko Connect</span></a><span className="editor-header-divider" aria-hidden="true" /><b>{view.title}</b><span className="diagram-count">{s.nodes.length} devices · {s.edges.length} cables</span><div className="view-export"><Button variant="ghost" size="sm" aria-label="Download SVG" title="Download the whole diagram as SVG" onClick={() => exportView('svg')}><FileDown /><span>SVG</span></Button><Button variant="ghost" size="sm" aria-label="Print or save as PDF" title="Print the whole diagram, or save it as PDF" onClick={() => exportView('pdf')}><Printer /><span>PDF</span></Button></div></header>}
    {project && <header className="project-bar"><a className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} href="/app/" aria-label={`Back to projects from ${project.title}`} title="Back to projects"><ArrowLeft /></a><a className="ui-brand" href="/app/"><span className="ui-mark" aria-hidden="true"><i /><i /><i /></span><span>Iko Connect</span></a><span className="editor-header-divider" aria-hidden="true" /><b>{project.title}</b><span className={`save-status ${saveState}`} role="status" aria-label={saveState === 'saved' ? 'Project saved' : saveState === 'saving' ? 'Saving project' : saveState === 'conflict' ? 'Save conflict' : 'Project not saved'} title={saveState === 'conflict' ? 'Conflict — reload or save a copy' : undefined}>{saveState === 'saved' ? <Check /> : saveState === 'saving' ? <LoaderCircle /> : <CloudOff />}<span>{saveState === 'saved' ? 'Saved' : saveState === 'saving' ? 'Saving…' : saveState === 'conflict' ? 'Save conflict' : 'Not saved'}</span></span><span className="diagram-count">{s.nodes.length} devices · {s.edges.length} cables</span>{!readOnly && <div className="history-controls"><Button variant="ghost" size="icon-sm" aria-label="Undo" title="Undo (⌘/Ctrl Z)" onClick={s.undo}><Undo2 /></Button><Button variant="ghost" size="icon-sm" aria-label="Redo" title="Redo (⇧⌘/Ctrl Z)" onClick={s.redo}><Redo2 /></Button></div>}</header>}
    {project && (['offline', 'conflict', 'expired', 'error'].includes(saveState) || saveNotice.localUnavailable) && <aside className="save-recovery" aria-label="Save recovery">
      <span>{saveState === 'conflict' ? 'Another tab saved a newer version. Your changes are kept separately.' : saveState === 'expired' ? 'Your session expired. Sign in again to continue saving.' : saveState === 'error' ? 'The server could not accept this project. Download a copy of your changes.' : 'Changes are not saved to the server yet.'}{saveNotice.localUnavailable ? ' Browser draft storage is unavailable; download a copy before leaving.' : ''}</span>
      <Button size="sm" variant="outline" disabled={['conflict', 'expired', 'error'].includes(saveState)} onClick={() => projectSaver.current?.retry()}>Retry save</Button>
      <Button size="sm" variant="outline" onClick={saveProjectCopy}>Save a copy</Button>
      <Button size="sm" variant="outline" onClick={downloadDraft}>Download changes</Button>
      {saveState === 'expired' && <a href={`/login/?next=${encodeURIComponent(`/app/${project.id}/`)}`}>Sign in again</a>}
      <Button size="sm" variant="ghost" onClick={() => { if (window.confirm('Reload the server version and discard these local edits? Download a copy first if you need them.')) { discardDraft.current = true; projectSaver.current?.dispose(); clearCloudDraft(project.id); window.location.reload(); } }}>Reload server version</Button>
      {copyNotice && <span role="status">{copyNotice}</span>}
    </aside>}
    <svg ref={svgRef} className={`canvas${editingRoute && routeEdit.adding ? ' placing-bend' : ''}`} onPointerDownCapture={addBend} onPointerDown={panStart} onPointerMove={event => { moveDraft(event); previewBend(event); }} onPointerLeave={() => setBendPreview(null)} onPointerUp={clearDraft} onDoubleClick={addBendOnCable}>
      <rect width="100%" height="100%" fill="#fafafa" />
      <g ref={sceneRef} data-canvas-scene>
        {spaceBoxes.map(b => <g className="space-box" key={b.name} onPointerDown={readOnly ? undefined : e => dragSpace(b.name, e)}><rect x={b.x} y={b.y} width={b.w} height={b.h} fill={b.color} stroke={b.color} /><text x={b.x + 10} y={b.y + 20}>{b.name}</text></g>)}
        <g className="cable-layer">{visibleEdges.map(item => {
          const route = !automaticRouting && routeEdit.draft && item.edge.id === s.selectedEdgeId ? guideRoute : edgeRoutes.get(item.edge.id);
          return <CanvasEdge key={item.edge.id} edge={item.edge} sourcePort={item.sourcePort} source={item.source} target={item.target} selected={selectedCables.has(item.edge.id)} manual={!automaticRouting} dimmed={isCableDimmed(cableHighlight, item.sourcePort, item.targetPort, selectedCables.has(item.edge.id), selectedCables.size > 0)} path={route?.path} points={route?.points ?? NO_POINTS} hops={route && 'hops' in route ? route.hops as XY[] | undefined : undefined} blocked={!!(route && 'blocked' in route && route.blocked)} overview={overview && !selectedCables.has(item.edge.id)} onCableDown={cableDown} />;
        })}</g>
        <g className="device-layer">{visibleNodes.map(n => <CanvasNode key={n.id} node={n} geometry={geometryIndex.byNodeId.get(n.id)!} selected={s.selectedNodeId === n.id || selectedNodes.has(n.id)} highlightColor={highlightedNodes.has(n.id) ? selectedVlan?.color : undefined} readOnly={readOnly} touchTargets={touchTargets} reconnecting={!!replug} connection={connection ? { nodeId: connection.node.id, port: connection.port } : undefined} fanOut={fanOut.get(n.id)} overview={overview && !selectedNodes.has(n.id) && s.selectedNodeId !== n.id} onPortDown={portDown} onPortUp={portUp} onPortClick={portClick} />)}</g>
        {cableSelectionBox && <rect className="cable-selection-box" {...{ x: cableSelectionBox.x, y: cableSelectionBox.y, width: cableSelectionBox.w, height: cableSelectionBox.h }} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
        {!readOnly && <g className="cable-reconnect-handles">{resolvedEdges.filter(item => selectedCables.has(item.edge.id)).flatMap(item => (['source', 'target'] as const).map(end => <circle key={`${item.edge.id}-${end}`} className="cable-end" data-node-id={end === 'source' ? item.sourceNode.id : item.targetNode.id} data-port-id={end === 'source' ? item.sourcePort.id : item.targetPort.id} cx={item[end].x} cy={item[end].y} r={12 / zoom} vectorEffect="non-scaling-stroke" role="button" tabIndex={0} aria-label={`Reconnect ${end} of ${item.edge.label || item.sourcePort.label}`} onPointerDown={event => startReplug(s.selectedEdgeIds, end, event)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); startReplug(s.selectedEdgeIds, end); } }} />))}</g>}
        {replug && <g className="cable-reconnect-preview" pointerEvents="none">{routeInputs.filter(input => draggingCables.has(input.id)).map(input => {
          const planned = replugEdges.get(input.id);
          const node = planned && graphIndex.nodeById.get(replug.end === 'source' ? planned.sourceNodeId : planned.targetNodeId);
          const portId = planned && (replug.end === 'source' ? planned.sourcePortId : planned.targetPortId);
          const point = node && portId ? portPosition(node, portId) : replug.to;
          const port = node?.ports.find(port => port.id === portId);
          const route = routeManualConnection({ ...input, [replug.end]: point, [`${replug.end}Side`]: node && port ? portDirection(node, port) : input[`${replug.end}Side`] });
          return <g key={input.id}><path d={route.path} fill="none" stroke={replug.plan ? '#16a34a' : '#2563eb'} strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />{node && <circle cx={point.x} cy={point.y} r={10 / zoom} fill="none" stroke="#16a34a" strokeWidth={2} vectorEffect="non-scaling-stroke" />}</g>;
        })}</g>}
        {editingRoute && !replug && <g className="route-edit-handles" aria-label="Cable route bends">
          {(placementGuide || automaticRouting && routeEdit.draft || !selectedRoute?.path) && <path className="route-edit-guide" d={(placementGuide ?? guideRoute)?.path} fill="none" stroke="#2563eb" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
          {placementGuide && bendPreview && <circle className="route-bend-preview" cx={bendPreview.x} cy={bendPreview.y} r={9 / zoom} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
          {bendPoints.slice(0, -1).map((point, i) => {
            const next = bendPoints[i + 1];
            if (point.x !== next.x && point.y !== next.y || Math.abs(point.x - next.x) + Math.abs(point.y - next.y) < 32 / zoom) return null;
            const horizontal = point.y === next.y, x = (point.x + next.x) / 2, y = (point.y + next.y) / 2;
            const width = horizontal ? 28 : 16, height = horizontal ? 16 : 28;
            return <g key={i}>
              <rect className={`route-run ${horizontal ? 'horizontal' : 'vertical'}`} role="button" tabIndex={0} aria-label={`Run ${i + 1}: drag or use arrow keys to move ${horizontal ? 'up or down' : 'left or right'}.`} x={x - width / 2 / zoom} y={y - height / 2 / zoom} width={width / zoom} height={height / zoom} rx={6 / zoom} vectorEffect="non-scaling-stroke" onFocus={() => setRouteEdit(current => ({ ...current, bend: null }))} onPointerDown={event => dragBend(i, event, true)} onKeyDown={event => bendKey(i, event, true)}><title>Drag to move this segment {horizontal ? 'up or down' : 'left or right'}</title></rect>
              <g transform={`translate(${x} ${y}) scale(${1 / zoom})`} pointerEvents="none" aria-hidden="true"><path d={horizontal ? 'M0 -5 V5 M-3 -2 L0 -5 L3 -2 M-3 2 L0 5 L3 2' : 'M-5 0 H5 M-2 -3 L-5 0 L-2 3 M2 -3 L5 0 L2 3'} fill="none" stroke="#2563eb" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" /></g>
            </g>;
          })}
          {bendPoints.map((point, i) => <circle key={i} className={`route-bend${routeEdit.bend === i ? ' active' : ''}`} role="button" tabIndex={0} aria-label={`Bend ${i + 1}: ${point.x}, ${point.y}. Drag or arrow keys move; double-click or Delete removes.`} cx={point.x} cy={point.y} r={9 / zoom} vectorEffect="non-scaling-stroke" onFocus={() => setRouteEdit(current => ({ ...current, bend: i }))} onPointerDown={event => dragBend(i, event)} onDoubleClick={event => { event.preventDefault(); event.stopPropagation(); gestureCancel.current?.(); removeBend(i); }} onKeyDown={event => bendKey(i, event)}><title>Drag to move this bend · Double-click to remove</title></circle>)}
        </g>}
        {!readOnly && draft && <path d={automaticRouting ? straightPath(portPosition(draft.node, draft.port.id), draft.to, s.nodes, 0, portDirection(draft.node, draft.port)) : routeManualConnection({ id: 'draft', source: portPosition(draft.node, draft.port.id), target: draft.to, sourceNodeId: draft.node.id, targetNodeId: '', sourceSide: portDirection(draft.node, draft.port) }).path} fill="none" stroke="#0f172a" strokeWidth={2} strokeDasharray="6 4" />}
      </g>
    </svg>
    <div className="zoom-controls" aria-label="Canvas controls"><Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => zoomBy(1.2)}><Plus /></Button><Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}><Minus /></Button><Button variant="ghost" size="sm" onClick={fit} title="Fit entire diagram (Shift+Z)" aria-keyshortcuts="Shift+Z"><Maximize2 />Fit</Button><Button variant="ghost" size="sm" className="zoom-level" aria-label={`Zoom ${Math.round(zoom * 100)}%. Reset to 100%`} title="Reset to 100%" onClick={() => zoomBy(1 / zoom)}>{Math.round(zoom * 100)}%</Button>{!readOnly && <div className="routing-toggle" title="Off: draw manual bends without obstacle avoidance or automatic detours"><Switch id="automatic-routing" aria-label="Automatic routing" checked={automaticRouting} onCheckedChange={toggleAutomaticRouting} /><label htmlFor="automatic-routing">Automatic routing</label></div>}<NativeSelect size="sm" className="cable-highlight-select" aria-label="Highlight cable type" title={highlightOption ? `${highlightOption.label}: ${highlightOption.count} matching cables` : `All ${resolvedEdges.length} cables`} value={highlightOption?.id ?? ''} onChange={event => setCableHighlight(parseHighlight(event.currentTarget.value))}><NativeSelectOption value="">All cables · {resolvedEdges.length}</NativeSelectOption>{highlightGroups.map(group => <NativeSelectOptGroup key={group.label} label={group.label}>{group.options.map(option => <NativeSelectOption key={option.id} value={option.id}>{option.label} · {option.count}</NativeSelectOption>)}</NativeSelectOptGroup>)}</NativeSelect></div>
    {!readOnly && <Suspense fallback={null}><FloatingToolbar exportSnapshot={exportSnapshot} svgRef={svgRef} projectId={project?.id} csrfToken={project?.csrfToken} automaticRouting={automaticRouting} prepareShare={prepareShare} onOpenCanvas={openDocument} onAutoAlign={autoAlign} /></Suspense>}
    {(replug || replugNotice) && <div className="cable-reconnect-status" role="status">{replug ? replug.plan ? `Drop to reconnect ${replug.ids.length} cables to ${graphIndex.nodeById.get(replug.nodeId!)?.label}. Green rings show destination ports.` : replug.error ?? 'Choose a destination port. Escape cancels.' : replugNotice}</div>}
    {s.selectedEdgeIds.length > 1 && !readOnly && !replug && <aside className="connection-info" aria-label="Selected cables"><header><b>{s.selectedEdgeIds.length} cables selected</b><Button variant="ghost" size="icon-sm" aria-label="Clear cable selection" onClick={() => s.selectEdge(null)}><X /></Button></header><p className="cable-batch-hint">Drag a cable or its endpoint to reconnect the whole selection. Ports are assigned in order; manual bends stay fixed.</p><div className="route-editor-actions"><Button variant="outline" size="sm" onClick={() => startReplug(s.selectedEdgeIds, 'source')}>Reconnect sources</Button><Button variant="outline" size="sm" onClick={() => startReplug(s.selectedEdgeIds, 'target')}>Reconnect targets</Button></div></aside>}
    {selectedResolvedEdge && !replug && <aside className="connection-info" aria-label="Selected cable connection"><header><div><b>Connection</b><span>{SIGNAL_TYPES[selectedResolvedEdge.sourcePort.signalType].label}</span></div><Button variant="ghost" size="icon-sm" aria-label="Close connection details" title="Close" onClick={() => s.selectEdge(null)}><X /></Button></header><div className="connection-route"><section><small>From</small><strong>{selectedResolvedEdge.sourceNode.label}</strong><span>{selectedResolvedEdge.sourcePort.label}</span></section><span className="connection-arrow" aria-hidden="true">→</span><section><small>To</small><strong>{selectedResolvedEdge.targetNode.label}</strong><span>{selectedResolvedEdge.targetPort.label}</span></section></div>
      {(() => {
        const feeds = fanOut.get(selectedResolvedEdge.sourceNode.id)?.get(selectedResolvedEdge.sourcePort.id);
        return feeds ? <p className="route-editor-warning fan-out-note" role="note">{selectedResolvedEdge.sourceNode.label} {selectedResolvedEdge.sourcePort.label} feeds {feeds} cables. Most signals need a splitter or distribution amplifier for that.</p> : null;
      })()}
      {!readOnly && <section className="route-editor" aria-label="Manual cable routing">
        <div className="route-editor-actions">
          {editingRoute && <><Button variant="outline" size="sm" aria-pressed={routeEdit.adding} disabled={bendPoints.length >= 256} onClick={() => setRouteEdit(current => ({ ...current, adding: !current.adding }))}>{routeEdit.adding ? 'Cancel add bend' : 'Add bend'}</Button><Button variant="outline" size="sm" disabled={routeEdit.bend === null || routeEdit.draft !== null} onClick={() => routeEdit.bend !== null && removeBend(routeEdit.bend)}>Remove bend</Button></>}
          <Button variant="outline" size="sm" disabled={!selectedResolvedEdge.edge.waypoints?.length} onClick={() => { useCanvasStore.getState().resetEdgeRoute(selectedResolvedEdge.edge.id); setRouteEdit(idleRouteEdit); }}>{automaticRouting ? 'Reset to automatic' : 'Clear bends'}</Button>
        </div>
        <p className="route-editor-hint">{routeEdit.adding ? 'Move the pointer to preview a bend, then click to place it. Escape cancels.' : 'Double-click a cable to add a bend. Drag a circle to move a bend, or an arrow handle to shift a segment. Double-click a bend to remove it.'}</p>
        {automaticRouting && !!(selectedRoute && 'blocked' in selectedRoute && selectedRoute.blocked) && !routing && <p className="route-editor-warning" role="status">This cable cannot avoid every component, so it is drawn dashed through them. Move devices apart or add bends to give it a clear path.</p>}
        {bendPoints.length > 256 && <p className="route-editor-warning">This route exceeds the 256-bend editing limit.</p>}
      </section>}
    </aside>}
    {automaticRouting && routing && !s.draggingNodeId && <div className="routing-badge">Routing cables…</div>}
    {readOnly && <div className="read-only-badge">Read-only view</div>}
  </div>;
}
