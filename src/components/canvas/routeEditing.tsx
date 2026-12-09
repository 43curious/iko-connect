import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { useCanvasStore } from '../../store/canvasStore';
import type { XY } from '../../types/graph';
import { Button } from '../ui/button';
import { ROUTING_PITCH, toWorld } from './geometry';
import type { EdgeRouteInput } from './geometry';
import { insertRouteWaypoint, moveRouteWaypoint, nearestRoutePoint, routeManualConnection, routeWaypoints, snapCablePoint } from './manualRouting';
import type { PlacedEdge } from './cableReconnect';
import type { DrawnRoute } from './useCableRouting';

export type RouteEdit = { adding: boolean; bend: number | null; draft: XY[] | null };
export const idleRouteEdit: RouteEdit = { adding: false, bend: null, draft: null };
const BEND_LIMIT = 256;

/**
 * Editing the selected cable's bends: adding them (button, then click, or a
 * double-click on the cable), dragging a bend or a whole segment, keyboard
 * moves and removal. Drags show a draft and save once, on release.
 */
export function useRouteEditing({ svgRef, readOnly, readOnlyRef, gestureCancel, space, selected, selectedRoute, selectedInput }: {
  svgRef: RefObject<SVGSVGElement | null>; readOnly: boolean; readOnlyRef: RefObject<boolean>; gestureCancel: RefObject<(() => void) | null>;
  space: boolean; selected?: PlacedEdge; selectedRoute?: DrawnRoute; selectedInput?: EdgeRouteInput;
}) {
  const [routeEdit, setRouteEdit] = useState<RouteEdit>(idleRouteEdit);
  const [bendPreview, setBendPreview] = useState<XY | null>(null);
  const selectedId = selected?.edge.id ?? null;
  useEffect(() => { setBendPreview(null); }, [routeEdit.adding, selectedId]);
  useEffect(() => { setRouteEdit(idleRouteEdit); }, [selectedId, readOnly]);

  const bendPoints = routeEdit.draft ?? routeWaypoints(selectedRoute?.points ?? [], selected?.edge.waypoints);
  const editing = !!selected && !readOnly && bendPoints.length <= BEND_LIMIT;
  const guideRoute = selectedInput && routeManualConnection({ ...selectedInput, waypoints: bendPoints });
  const guidePoints = guideRoute?.points ?? [];
  const routePoints = selectedRoute?.points.length ? selectedRoute.points : guidePoints;
  const previewPins = editing && routeEdit.adding && bendPreview ? insertRouteWaypoint(routePoints, bendPoints, bendPreview).waypoints : null;
  const placementGuide = selectedInput && previewPins ? routeManualConnection({ ...selectedInput, waypoints: previewPins }) : null;
  const pointer = (event: { clientX: number; clientY: number }) => toWorld({ x: event.clientX, y: event.clientY }, svgRef.current!, useCanvasStore.getState().viewport);

  const saveBends = (points: XY[]) => {
    if (!selected || readOnlyRef.current) return;
    const store = useCanvasStore.getState();
    if (points.length) store.setEdgeWaypoints(selected.edge.id, points, false);
    else store.resetEdgeRoute(selected.edge.id);
  };
  const insertBend = (point: XY) => {
    const next = insertRouteWaypoint(routePoints, bendPoints, point);
    if (next.index < 0) return;
    saveBends(next.waypoints);
    setRouteEdit({ adding: false, bend: next.index, draft: null });
    setBendPreview(null);
    requestAnimationFrame(() => svgRef.current?.querySelectorAll<SVGElement>('.route-bend')[next.index]?.focus());
  };
  /** Places a bend where the canvas is clicked while adding one. */
  const addBend = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!editing || !routeEdit.adding || event.button !== 0 || space || readOnlyRef.current || !svgRef.current) return;
    event.preventDefault(); event.stopPropagation();
    insertBend(snapCablePoint(pointer(event)));
  };
  const previewBend = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!editing || !routeEdit.adding || !svgRef.current) return;
    const point = snapCablePoint(pointer(event));
    setBendPreview(previous => previous?.x === point.x && previous.y === point.y ? previous : point);
  };
  /** Double-clicking the selected cable adds a bend on it. */
  const addBendOnCable = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!editing || routeEdit.draft || space || readOnlyRef.current || !svgRef.current
      || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest('.device-layer, .route-edit-handles, .cable-reconnect-handles')) return;
    const nearest = nearestRoutePoint(routePoints, pointer(event));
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
  /** Drags a bend, or with `run` the segment that starts at it. */
  const dragBend = (index: number, event: React.PointerEvent<SVGElement>, run = false) => {
    if (event.button !== 0 || !event.isPrimary || !svgRef.current || readOnlyRef.current) return;
    event.preventDefault(); event.stopPropagation();
    gestureCancel.current?.();
    const circle = event.currentTarget, svg = svgRef.current, id = selected!.edge.id;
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

  return {
    routeEdit, setRouteEdit, bendPreview, setBendPreview, bendPoints, editing, guideRoute, placementGuide,
    addBend, previewBend, addBendOnCable, removeBend, dragBend, bendKey,
  };
}
export type RouteEditing = ReturnType<typeof useRouteEditing>;

/** Bend circles and segment arrows on the selected cable, plus the guide while placing or dragging. */
export function RouteEditHandles({ edit, zoom, showGuide, cancelGesture }: {
  edit: RouteEditing; zoom: number; showGuide: boolean; cancelGesture: () => void;
}) {
  const { routeEdit, setRouteEdit, bendPoints, bendPreview, placementGuide, guideRoute } = edit;
  return <g className="route-edit-handles" aria-label="Cable route bends">
    {showGuide && <path className="route-edit-guide" d={(placementGuide ?? guideRoute)?.path} fill="none" stroke="#2563eb" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
    {placementGuide && bendPreview && <circle className="route-bend-preview" cx={bendPreview.x} cy={bendPreview.y} r={9 / zoom} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
    {bendPoints.slice(0, -1).map((point, i) => {
      const next = bendPoints[i + 1];
      if (point.x !== next.x && point.y !== next.y || Math.abs(point.x - next.x) + Math.abs(point.y - next.y) < 32 / zoom) return null;
      const horizontal = point.y === next.y, x = (point.x + next.x) / 2, y = (point.y + next.y) / 2;
      const width = horizontal ? 28 : 16, height = horizontal ? 16 : 28;
      return <g key={i}>
        <rect className={`route-run ${horizontal ? 'horizontal' : 'vertical'}`} role="button" tabIndex={0} aria-label={`Run ${i + 1}: drag or use arrow keys to move ${horizontal ? 'up or down' : 'left or right'}.`} x={x - width / 2 / zoom} y={y - height / 2 / zoom} width={width / zoom} height={height / zoom} rx={6 / zoom} vectorEffect="non-scaling-stroke" onFocus={() => setRouteEdit(current => ({ ...current, bend: null }))} onPointerDown={event => edit.dragBend(i, event, true)} onKeyDown={event => edit.bendKey(i, event, true)}><title>Drag to move this segment {horizontal ? 'up or down' : 'left or right'}</title></rect>
        <g transform={`translate(${x} ${y}) scale(${1 / zoom})`} pointerEvents="none" aria-hidden="true"><path d={horizontal ? 'M0 -5 V5 M-3 -2 L0 -5 L3 -2 M-3 2 L0 5 L3 2' : 'M-5 0 H5 M-2 -3 L-5 0 L-2 3 M2 -3 L5 0 L2 3'} fill="none" stroke="#2563eb" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" /></g>
      </g>;
    })}
    {bendPoints.map((point, i) => <circle key={i} className={`route-bend${routeEdit.bend === i ? ' active' : ''}`} role="button" tabIndex={0} aria-label={`Bend ${i + 1}: ${point.x}, ${point.y}. Drag or arrow keys move; double-click or Delete removes.`} cx={point.x} cy={point.y} r={9 / zoom} vectorEffect="non-scaling-stroke" onFocus={() => setRouteEdit(current => ({ ...current, bend: i }))} onPointerDown={event => edit.dragBend(i, event)} onDoubleClick={event => { event.preventDefault(); event.stopPropagation(); cancelGesture(); edit.removeBend(i); }} onKeyDown={event => edit.bendKey(i, event)}><title>Drag to move this bend · Double-click to remove</title></circle>)}
  </g>;
}

/** The bend buttons, hints and warnings in the selected cable's panel. */
export function RouteEditor({ edit, cable, automaticRouting, blocked }: {
  edit: RouteEditing; cable: PlacedEdge; automaticRouting: boolean; blocked: boolean;
}) {
  const { routeEdit, setRouteEdit, bendPoints, editing } = edit;
  return <section className="route-editor" aria-label="Manual cable routing">
    <div className="route-editor-actions">
      {editing && <><Button variant="outline" size="sm" aria-pressed={routeEdit.adding} disabled={bendPoints.length >= BEND_LIMIT} onClick={() => setRouteEdit(current => ({ ...current, adding: !current.adding }))}>{routeEdit.adding ? 'Cancel add bend' : 'Add bend'}</Button><Button variant="outline" size="sm" disabled={routeEdit.bend === null || routeEdit.draft !== null} onClick={() => routeEdit.bend !== null && edit.removeBend(routeEdit.bend)}>Remove bend</Button></>}
      <Button variant="outline" size="sm" disabled={!cable.edge.waypoints?.length} onClick={() => { useCanvasStore.getState().resetEdgeRoute(cable.edge.id); setRouteEdit(idleRouteEdit); }}>{automaticRouting ? 'Reset to automatic' : 'Clear bends'}</Button>
    </div>
    <p className="route-editor-hint">{routeEdit.adding ? 'Move the pointer to preview a bend, then click to place it. Escape cancels.' : 'Double-click a cable to add a bend. Drag a circle to move a bend, or an arrow handle to shift a segment. Double-click a bend to remove it.'}</p>
    {blocked && <p className="route-editor-warning" role="status">This cable cannot avoid every component, so it is drawn dashed through them. Move devices apart or add bends to give it a clear path.</p>}
    {bendPoints.length > BEND_LIMIT && <p className="route-editor-warning">This route exceeds the 256-bend editing limit.</p>}
  </section>;
}
