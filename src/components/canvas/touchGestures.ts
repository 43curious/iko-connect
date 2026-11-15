import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Viewport, XY } from '../../types/graph';
import { useCanvasStore } from '../../store/canvasStore';

/** Keep the initial world-space anchor under the moving pinch center. */
export function pinchViewport(viewport: Viewport, anchor: XY, center: XY, scale: number): Viewport {
  const zoom = Math.max(.2, Math.min(3, viewport.zoom * scale));
  return { x: center.x - (anchor.x - viewport.x) / viewport.zoom * zoom,
    y: center.y - (anchor.y - viewport.y) / viewport.zoom * zoom, zoom };
}

type Gesture = { viewport: Viewport; anchor: XY; distance: number };
/** Native capture sees the second finger before a node/route handler can consume it. */
export function useCanvasTouch(svgRef: RefObject<SVGSVGElement | null>, readOnly: boolean, cancelEditing: () => void, placingBend: boolean) {
  const placing = useRef(placingBend);
  placing.current = placingBend;
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const points = new Map<number, XY>(), targets = new Map<number, Element>();
    let gesture: Gesture | undefined, frame = 0, pending: Viewport | undefined, cancelling = false;
    const center = () => {
      const values = [...points.values()].slice(0, 2), rect = svg.getBoundingClientRect();
      const a = values[0], b = values[1] ?? a;
      return { point: { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top }, distance: values.length > 1 ? Math.hypot(a.x - b.x, a.y - b.y) : 0 };
    };
    const apply = () => { frame = 0; if (pending) useCanvasStore.getState().setViewport(pending); pending = undefined; };
    const start = () => { const current = center(); gesture = { viewport: useCanvasStore.getState().viewport, anchor: current.point, distance: current.distance }; };
    const consume = (event: PointerEvent) => { event.preventDefault(); event.stopImmediatePropagation(); };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' || cancelling) return;
      points.set(event.pointerId, { x: event.clientX, y: event.clientY }); targets.set(event.pointerId, event.target as Element);
      if (points.size > 1) {
        consume(event);
        // Cancel a node, cable, bend or space drag before switching to navigation.
        cancelling = true;
        for (const [id, target] of targets) {
          for (let element: Element | null = target; element && svg.contains(element); element = element.parentElement) {
            if (!element.hasPointerCapture(id)) continue;
            element.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: id, pointerType: 'touch', isPrimary: true }));
            if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
            break;
          }
        }
        cancelling = false; cancelEditing();
        if (frame) cancelAnimationFrame(frame); apply();
        for (const id of points.keys()) svg.setPointerCapture(id);
        start();
      } else if (!placing.current && (!(event.target as Element).closest('.device-layer, .cable-layer, .route-edit-handles, .cable-reconnect-handles, .space-box') || readOnly && !(event.target as Element).closest('.cable-layer'))) {
        consume(event); useCanvasStore.getState().selectNode(null); svg.setPointerCapture(event.pointerId); start();
      }
    };
    const move = (event: PointerEvent) => {
      if (!points.has(event.pointerId) || cancelling) return;
      points.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (!gesture) return;
      consume(event);
      const current = center();
      pending = pinchViewport(gesture.viewport, gesture.anchor, current.point, gesture.distance ? current.distance / gesture.distance : 1);
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const stop = (event: PointerEvent) => {
      if (!points.has(event.pointerId) || cancelling) return;
      points.delete(event.pointerId); targets.delete(event.pointerId);
      if (!gesture) return;
      consume(event);
      if (frame) cancelAnimationFrame(frame); apply();
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      if (points.size) start(); else gesture = undefined;
    };
    svg.addEventListener('pointerdown', down, true); svg.addEventListener('pointermove', move, true);
    svg.addEventListener('pointerup', stop, true); svg.addEventListener('pointercancel', stop, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      svg.removeEventListener('pointerdown', down, true); svg.removeEventListener('pointermove', move, true);
      svg.removeEventListener('pointerup', stop, true); svg.removeEventListener('pointercancel', stop, true);
    };
  }, [svgRef, readOnly, cancelEditing]);
}
