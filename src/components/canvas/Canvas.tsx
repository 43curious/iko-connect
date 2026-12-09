import { flushSync } from 'react-dom';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useCanvasStore } from '../../store/canvasStore';
import type { XY } from '../../types/graph';
import CanvasEdge from './CanvasEdge';
import CanvasNode from './CanvasNode';
import { orthogonalPathHitsRect, portDirection, portPosition, straightPath } from './geometry';
import type { EdgeRouteInput, Rect } from './geometry';
import type { CanvasDocument } from './share';
import type { PublishedRoute } from '../../server/projectShares';
import { intersects, mergeBounds, pointBounds } from './visibility';
import { useCanvasTouch } from './touchGestures';
import { createGeometryIndex, createGraphIndex, resolveEdges } from '../../graph/indexes';
import type { GeometryIndex } from '../../graph/indexes';
import { cableCategory } from '../../graph/cableCategories';
import { CABLE_HIGHLIGHT_GROUPS, isCableDimmed, matchesCable } from '../../graph/cableHighlight';
import type { CableHighlight } from '../../graph/cableHighlight';
import { shouldStartCanvasPan } from './canvasInteractions';
import { fanOutByNode } from '../../graph/connections';
import { routeManualConnection } from './manualRouting';
import { useCanvasViewport } from './useCanvasViewport';
import { useProjectSync } from './useProjectSync';
import type { CloudProject, ProjectView } from './useProjectSync';
import { useCableRouting } from './useCableRouting';
import { ReconnectHandles, ReconnectPreview, useCableReconnect } from './cableReconnect';
import type { PlacedEdge, Replug } from './cableReconnect';
import { idleRouteEdit, RouteEditHandles, RouteEditor, useRouteEditing } from './routeEditing';
import { useConnectionDraft } from './useConnectionDraft';
import type { Endpoint } from './useConnectionDraft';
import { useCanvasShortcuts } from './useCanvasShortcuts';
import { dragSpace, panCanvas, selectCablesInBox } from './canvasGestures';
import { cloneForExport, exportDiagram } from './canvasExport';
import { CableSelectionPanel, CanvasControls, ConnectionPanel, ProjectBar, SaveRecovery, ViewBar } from './CanvasChrome';

const FloatingToolbar = lazy(() => import('../panels/FloatingToolbar'));
const NO_POINTS: XY[] = [];

/**
 * The diagram editor and viewer. A `project` is edited and saved to the
 * server, a `view` is a published read-only copy, and neither means the
 * browser's own local diagram.
 */
export default function Canvas({ project, view }: { project?: CloudProject; view?: ProjectView }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [touchTargets] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const [exportAll, setExportAll] = useState(false);
  const cableBoundsRef = useRef<Rect | undefined>(undefined);
  const { sceneRef, canvasSize, cullWindow, zoom, cancelFocus, focusComponent, fit, zoomBy } = useCanvasViewport(svgRef, cableBoundsRef);
  const gestureCancel = useRef<(() => void) | null>(null);
  const replugRef = useRef<Replug | null>(null);
  const [cableSelectionBox, setCableSelectionBox] = useState<Rect | null>(null);
  // One status line for reconnections, new cables and refusals from the store
  // (such as the project size limit).
  const [notice, setNotice] = useState('');
  const storeNotice = useCanvasStore(state => state.notice);
  useEffect(() => {
    if (!storeNotice) return;
    setNotice(storeNotice);
    const timer = setTimeout(() => useCanvasStore.getState().clearNotice(), 100);
    return () => clearTimeout(timer);
  }, [storeNotice]);
  const geometryCache = useRef<GeometryIndex | undefined>(undefined);
  const fitAfterRouting = useRef(false);
  const readOnlyRef = useRef(!!view);
  const s = useCanvasStore(useShallow(state => ({
    nodes: state.nodes, edges: state.edges, spaces: state.spaces, vlans: state.vlans,
    selectedNodeId: state.selectedNodeId, selectedEdgeId: state.selectedEdgeId, selectedEdgeIds: state.selectedEdgeIds, selectedVlanId: state.selectedVlanId, selectedNodeIds: state.selectedNodeIds,
    draggingNodeId: state.draggingNodeId, geometryRevision: state.geometryRevision,
    selectEdge: state.selectEdge, undo: state.undo, redo: state.redo,
  })));
  const [connection, setConnection] = useState<Endpoint | null>(null);
  const [readOnly, setReadOnly] = useState(!!view);
  // The routing mode belongs to the document, so every device shows it the same way.
  const automaticRouting = useCanvasStore(state => state.routing === 'automatic');
  const [cableHighlight, setCableHighlight] = useState<CableHighlight>(null);
  const sync = useProjectSync({ project, view, readOnlyRef, onViewLoaded: fit });

  const graphIndex = useMemo(() => createGraphIndex(s.nodes), [s.nodes]);
  const geometryIndex = useMemo(() => {
    const next = createGeometryIndex(s.nodes, geometryCache.current);
    geometryCache.current = next;
    return next;
  }, [s.nodes]);
  const resolvedEdges = useMemo(() => resolveEdges(s.edges, graphIndex).flatMap((resolved): PlacedEdge[] => {
    const source = geometryIndex.byNodeId.get(resolved.sourceNode.id)?.ports.get(resolved.sourcePort.id);
    const target = geometryIndex.byNodeId.get(resolved.targetNode.id)?.ports.get(resolved.targetPort.id);
    return source && target ? [{ ...resolved, source: source.position, target: target.position, sourceDirection: source.direction, targetDirection: target.direction }] : [];
  }), [s.edges, graphIndex, geometryIndex]);
  const highlightGroups = useMemo(() => CABLE_HIGHLIGHT_GROUPS.map(group => ({
    ...group,
    options: group.options.map(option => ({ ...option, count: resolvedEdges.filter(item => matchesCable(option.highlight, item.sourcePort, item.targetPort)).length })),
  })), [resolvedEdges]);
  const routeInputs = useMemo<EdgeRouteInput[]>(() => resolvedEdges.map(resolved => ({
    id: resolved.edge.id, source: resolved.source, target: resolved.target,
    sourceNodeId: resolved.sourceNode.id, targetNodeId: resolved.targetNode.id,
    sourceSide: resolved.sourceDirection, targetSide: resolved.targetDirection, waypoints: resolved.edge.waypoints,
    category: cableCategory(resolved.sourcePort),
  })), [resolvedEdges]);
  const { edgeRoutes, routing, routeVersion, resetRoutes } = useCableRouting({
    routeInputs, nodes: s.nodes, graphIndex, geometryRevision: s.geometryRevision, draggingNodeId: s.draggingNodeId,
    automaticRouting, publishedRouteList: view?.routes, csrfToken: project?.csrfToken,
  });

  const { draft, clearDraft, portDown, portUp, moveDraft } = useConnectionDraft({ svgRef, busy: replugRef, setNotice });
  const cancelEditing = useCallback(() => { clearDraft(); setConnection(null); }, [clearDraft]);

  // Space held down pans with the primary button.
  const [space, setSpace] = useState(false);
  const selectedCable = resolvedEdges.find(item => item.edge.id === s.selectedEdgeId);
  const selectedRoute = selectedCable && edgeRoutes.get(selectedCable.edge.id);
  const selectedInput = routeInputs.find(input => input.id === s.selectedEdgeId);
  const edit = useRouteEditing({ svgRef, readOnly, readOnlyRef, gestureCancel, space, selected: selectedCable, selectedRoute, selectedInput });
  const { routeEdit, setRouteEdit, setBendPreview } = edit;

  const beforeReplug = useCallback(() => { cancelEditing(); setRouteEdit(idleRouteEdit); }, [cancelEditing, setRouteEdit]);
  const { replug, startReplug, cableDown, finishReplug } = useCableReconnect({
    svgRef, readOnly, readOnlyRef, gestureCancel, replugRef, onStart: beforeReplug, setNotice,
    geometryRevision: s.geometryRevision, selectedEdgeIds: s.selectedEdgeIds,
  });

  const cancelTouchEditing = useCallback(() => { gestureCancel.current?.(); beforeReplug(); }, [beforeReplug]);
  useCanvasTouch(svgRef, readOnly, cancelTouchEditing, routeEdit.adding);
  const stopPlacingBend = useCallback(() => { setRouteEdit(current => ({ ...current, adding: false })); setBendPreview(null); }, [setRouteEdit, setBendPreview]);
  useCanvasShortcuts({ readOnlyRef, gestureCancel, setSpace, placingBend: routeEdit.adding, stopPlacingBend, cancelEditing, cancelFocus, fit, focusComponent });

  useEffect(() => {
    if (fitAfterRouting.current && !routing) {
      fitAfterRouting.current = false;
      requestAnimationFrame(fit);
    }
  }, [routeVersion, routing, fit]);

  const panStart = (e: React.PointerEvent<SVGSVGElement>) => {
    const insideGroup = !!(e.target as Element).closest('g');
    if (!(readOnlyRef.current && e.button === 0) && !shouldStartCanvasPan(e.button, space, insideGroup)) {
      if (e.button === 0 && e.isPrimary && !insideGroup) {
        e.preventDefault(); gestureCancel.current?.(); setConnection(null);
        selectCablesInBox(e, {
          gestureCancel, showBox: setCableSelectionBox,
          cablesIn: box => resolvedEdges.filter(item => orthogonalPathHitsRect(edgeRoutes.get(item.edge.id)?.points ?? [], box)).map(item => item.edge.id),
        });
      }
      return;
    }
    setConnection(null);
    const store = useCanvasStore.getState();
    if (!store.selectedEdgeIds.length || readOnlyRef.current) store.selectNode(null);
    panCanvas(e);
  };
  /** Click one port, then another, to connect them in whichever direction their sides allow. */
  const portClick = useCallback((node: Endpoint['node'], port: Endpoint['port']) => {
    if (replugRef.current) { finishReplug(node.id, port.id); gestureCancel.current?.(); return; }
    if (!connection) return setConnection({ node, port });
    if (connection.node.id === node.id && connection.port.id === port.id) return setConnection(null);
    const clicked = { node, port };
    const forward = ['output', 'bidirectional'].includes(connection.port.side) && ['input', 'bidirectional'].includes(port.side);
    const source = forward ? connection : clicked, target = forward ? clicked : connection;
    if (['output', 'bidirectional'].includes(source.port.side) && ['input', 'bidirectional'].includes(target.port.side)) {
      setNotice(useCanvasStore.getState().addEdge(source.node.id, source.port.id, target.node.id, target.port.id) ?? '');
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
  const edgeBounds = useMemo(() => new Map(resolvedEdges.map(item => {
    const points = edgeRoutes.get(item.edge.id)?.points;
    return [item.edge.id, pointBounds(points?.length ? points : [item.source, item.target])!];
  })), [resolvedEdges, edgeRoutes]);
  cableBoundsRef.current = useMemo(() => mergeBounds(edgeBounds.values()), [edgeBounds]);
  const culling = !project?.disableCulling && !exportAll && canvasSize.width > 0 && (s.nodes.length >= 100 || resolvedEdges.length >= 300);
  const visibleNodes = useMemo(() => culling && cullWindow ? s.nodes.filter(node => selectedNodes.has(node.id) || s.selectedNodeId === node.id || intersects(geometryIndex.byNodeId.get(node.id)!.rect, cullWindow)) : s.nodes,
    [culling, cullWindow, s.nodes, selectedNodes, s.selectedNodeId, geometryIndex]);
  const visibleEdges = useMemo(() => culling && cullWindow ? resolvedEdges.filter(item => selectedCables.has(item.edge.id) || intersects(edgeBounds.get(item.edge.id)!, cullWindow)) : resolvedEdges,
    [culling, cullWindow, resolvedEdges, selectedCables, edgeBounds]);
  // Below this zoom, port text is under 4px on screen: large diagrams draw an overview.
  const overview = culling && zoom < 0.35;
  /** The whole diagram, culling off, as a standalone SVG element. */
  const exportSnapshot = useCallback(() => {
    flushSync(() => setExportAll(true));
    try { return svgRef.current ? cloneForExport(svgRef.current) : undefined; }
    finally { flushSync(() => setExportAll(false)); }
  }, []);
  // Publishing copies the saved document and the routes on screen, so wait
  // for pending saves and routing to settle first.
  const edgeRoutesRef = useRef(edgeRoutes); edgeRoutesRef.current = edgeRoutes;
  const routingRef = useRef(routing); routingRef.current = routing;
  const prepareShare = useCallback(async (): Promise<PublishedRoute[] | string> => {
    const saver = sync.projectSaver.current, settle = () => new Promise(resolve => setTimeout(resolve, 100));
    if (saver?.dirty) await saver.flush();
    for (let i = 0; i < 100 && (saver?.dirty || routingRef.current); i++) await settle();
    if (saver?.dirty) return 'Your latest changes are not saved yet. Publish again once the project shows Saved.';
    if (useCanvasStore.getState().routing !== 'automatic') return [];
    return [...edgeRoutesRef.current].filter(([, route]) => route.points.length > 1)
      .map(([id, route]) => ({ id, points: route.points, ...(route.blocked ? { blocked: true as const } : {}) }));
  }, [sync.projectSaver]);
  const exportView = (format: 'svg' | 'pdf') => {
    const svg = exportSnapshot(); if (svg && view) exportDiagram(svg, view.title, format);
  };
  const autoAlign = useCallback(() => {
    const state = useCanvasStore.getState();
    state.autoAlign();
    fitAfterRouting.current ||= !!state.edges.length && useCanvasStore.getState().geometryRevision !== state.geometryRevision;
    requestAnimationFrame(fit);
  }, [fit]);
  const toggleAutomaticRouting = (enabled: boolean) => {
    resetRoutes();
    setRouteEdit(idleRouteEdit);
    useCanvasStore.getState().setRouting(enabled ? 'automatic' : 'manual');
  };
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

  const blockedRoute = !!selectedRoute?.blocked;
  const draftPath = draft && (automaticRouting
    ? straightPath(portPosition(draft.node, draft.port.id), draft.to, s.nodes, 0, portDirection(draft.node, draft.port))
    : routeManualConnection({ id: 'draft', source: portPosition(draft.node, draft.port.id), target: draft.to, sourceNodeId: draft.node.id, targetNodeId: '', sourceSide: portDirection(draft.node, draft.port) }).path);
  const cableTitle = (id: string) => graphIndex.nodeById.get(id)?.label;

  return <div className={`app${readOnly ? ' read-only' : ''}`} onPointerDownCapture={cancelFocus}>
    {view && <ViewBar title={view.title} devices={s.nodes.length} cables={s.edges.length} onExport={exportView} />}
    {project && <ProjectBar title={project.title} saveState={sync.saveNotice.state} devices={s.nodes.length} cables={s.edges.length} history={readOnly ? undefined : { undo: s.undo, redo: s.redo }} />}
    {project && <SaveRecovery notice={sync.saveNotice} projectId={project.id} copyNotice={sync.copyNotice} onRetry={() => sync.projectSaver.current?.retry()} onCopy={sync.saveProjectCopy} onDownload={sync.downloadDraft} onReload={sync.reloadServerVersion} />}
    <svg ref={svgRef} className={`canvas${edit.editing && routeEdit.adding ? ' placing-bend' : ''}`} onPointerDownCapture={edit.addBend} onPointerDown={panStart} onPointerMove={event => { moveDraft(event); edit.previewBend(event); }} onPointerLeave={() => setBendPreview(null)} onPointerUp={clearDraft} onDoubleClick={edit.addBendOnCable}>
      <rect width="100%" height="100%" fill="#fafafa" />
      <g ref={sceneRef} data-canvas-scene>
        {spaceBoxes.map(b => <g className="space-box" key={b.name} onPointerDown={readOnly ? undefined : e => dragSpace(b.name, e)}><rect x={b.x} y={b.y} width={b.w} height={b.h} fill={b.color} stroke={b.color} /><text x={b.x + 10} y={b.y + 20}>{b.name}</text></g>)}
        <g className="cable-layer">{visibleEdges.map(item => {
          const route = !automaticRouting && routeEdit.draft && item.edge.id === s.selectedEdgeId ? edit.guideRoute : edgeRoutes.get(item.edge.id);
          const selected = selectedCables.has(item.edge.id);
          return <CanvasEdge key={item.edge.id} edge={item.edge} sourcePort={item.sourcePort} source={item.source} target={item.target} selected={selected} manual={!automaticRouting} dimmed={isCableDimmed(cableHighlight, item.sourcePort, item.targetPort, selected, selectedCables.size > 0)} path={route?.path} points={route?.points ?? NO_POINTS} hops={route && 'hops' in route ? route.hops as XY[] | undefined : undefined} blocked={!!(route && 'blocked' in route && route.blocked)} overview={overview && !selected} onCableDown={cableDown} />;
        })}</g>
        <g className="device-layer">{visibleNodes.map(n => <CanvasNode key={n.id} node={n} geometry={geometryIndex.byNodeId.get(n.id)!} selected={s.selectedNodeId === n.id || selectedNodes.has(n.id)} highlightColor={highlightedNodes.has(n.id) ? selectedVlan?.color : undefined} readOnly={readOnly} touchTargets={touchTargets} reconnecting={!!replug} connection={connection ? { nodeId: connection.node.id, port: connection.port } : undefined} fanOut={fanOut.get(n.id)} overview={overview && !selectedNodes.has(n.id) && s.selectedNodeId !== n.id} onPortDown={portDown} onPortUp={portUp} onPortClick={portClick} />)}</g>
        {cableSelectionBox && <rect className="cable-selection-box" x={cableSelectionBox.x} y={cableSelectionBox.y} width={cableSelectionBox.w} height={cableSelectionBox.h} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
        {!readOnly && <ReconnectHandles edges={resolvedEdges.filter(item => selectedCables.has(item.edge.id))} zoom={zoom} onStart={(end, event) => startReplug(s.selectedEdgeIds, end, event)} />}
        {replug && <ReconnectPreview replug={replug} routeInputs={routeInputs} graphIndex={graphIndex} zoom={zoom} />}
        {edit.editing && !replug && <RouteEditHandles edit={edit} zoom={zoom} showGuide={!!(edit.placementGuide || automaticRouting && routeEdit.draft || !selectedRoute?.path)} cancelGesture={() => gestureCancel.current?.()} />}
        {!readOnly && draftPath && <path d={draftPath} fill="none" stroke="#0f172a" strokeWidth={2} strokeDasharray="6 4" />}
      </g>
    </svg>
    <CanvasControls zoom={zoom} zoomBy={zoomBy} fit={fit} automaticRouting={automaticRouting} onRoutingChange={readOnly ? undefined : toggleAutomaticRouting}
      highlightGroups={highlightGroups} highlight={cableHighlight} cableCount={resolvedEdges.length} onHighlight={setCableHighlight} />
    {!readOnly && <Suspense fallback={null}><FloatingToolbar exportSnapshot={exportSnapshot} svgRef={svgRef} projectId={project?.id} csrfToken={project?.csrfToken} automaticRouting={automaticRouting} prepareShare={prepareShare} onOpenCanvas={openDocument} onAutoAlign={autoAlign} /></Suspense>}
    {(replug || notice) && <div className="cable-reconnect-status" role="status">{replug ? replug.plan ? `Drop to reconnect ${replug.ids.length} cables to ${cableTitle(replug.nodeId!)}. Green rings show destination ports.` : replug.error ?? 'Choose a destination port. Escape cancels.' : notice}</div>}
    {s.selectedEdgeIds.length > 1 && !readOnly && !replug && <CableSelectionPanel count={s.selectedEdgeIds.length} onClear={() => s.selectEdge(null)} onReconnect={end => startReplug(s.selectedEdgeIds, end)} />}
    {selectedCable && !replug && <ConnectionPanel cable={selectedCable} feeds={fanOut.get(selectedCable.sourceNode.id)?.get(selectedCable.sourcePort.id)} onClose={() => s.selectEdge(null)}>
      {!readOnly && <RouteEditor edit={edit} cable={selectedCable} automaticRouting={automaticRouting} blocked={automaticRouting && blockedRoute && !routing} />}
    </ConnectionPanel>}
    {automaticRouting && routing && !s.draggingNodeId && <div className="routing-badge">Routing cables…</div>}
    {readOnly && <div className="read-only-badge">Read-only view</div>}
  </div>;
}
