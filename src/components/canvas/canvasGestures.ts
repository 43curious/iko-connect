import { useCanvasStore } from '../../store/canvasStore';
import type { XY } from '../../types/graph';
import { snapXY, toWorld } from './geometry';
import type { Rect } from './geometry';

/** Pans the canvas while the pointer is held; updates are batched to one per frame. */
export function panCanvas(e: React.PointerEvent<SVGSVGElement>) {
  e.preventDefault();
  const store = useCanvasStore.getState();
  const start = { x: e.clientX, y: e.clientY, viewport: store.viewport };
  const svg = e.currentTarget, buttonMask = e.button === 1 ? 4 : 1;
  let frame = 0, pending: XY | null = null;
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
}

/**
 * Drags a selection box over blank canvas and selects the cables it touches
 * (added to the selection with Shift, Ctrl or ⌘). A click without dragging
 * clears the cable selection.
 */
export function selectCablesInBox(event: React.PointerEvent<SVGSVGElement>, { gestureCancel, showBox, cablesIn }: {
  gestureCancel: { current: (() => void) | null }; showBox: (box: Rect | null) => void; cablesIn: (box: Rect) => string[];
}) {
  const svg = event.currentTarget, state = useCanvasStore.getState();
  const start = toWorld({ x: event.clientX, y: event.clientY }, svg, state.viewport);
  const additive = event.shiftKey || event.ctrlKey || event.metaKey, previous = state.selectedEdgeIds;
  const revision = state.geometryRevision;
  let box = { x: start.x, y: start.y, w: 0, h: 0 }, moved = false, stopped = false;
  const stop = (ev?: PointerEvent) => {
    if (stopped || ev && ev.pointerId !== event.pointerId) return;
    stopped = true;
    if (ev?.type === 'pointerup' && useCanvasStore.getState().geometryRevision === revision) {
      const ids = moved ? cablesIn(box) : [];
      state.selectEdges(additive ? [...previous, ...ids] : ids);
    }
    gestureCancel.current = null; showBox(null);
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
    if (moved) showBox(box);
  };
  svg.onpointerup = stop; svg.onpointercancel = stop; svg.onlostpointercapture = stop;
}

/** Moves every device in a space by dragging its box, as one undoable step. */
export function dragSpace(name: string, e: React.PointerEvent<SVGGElement>) {
  // Only primary-button gestures move a space. Middle-button gestures bubble
  // to the SVG canvas so panning works exactly as it does over blank areas.
  if (e.button !== 0) return;
  e.stopPropagation();
  const state = useCanvasStore.getState();
  state.beginTransaction();
  const start = { x: e.clientX, y: e.clientY }, zoom = state.viewport.zoom;
  const g = e.currentTarget;
  let frame = 0, pending: XY | null = null, applied = { x: 0, y: 0 };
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
}
