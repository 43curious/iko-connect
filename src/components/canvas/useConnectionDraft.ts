import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useCanvasStore } from '../../store/canvasStore';
import type { Node, Port, XY } from '../../types/graph';
import { portPosition, snapXY, toWorld } from './geometry';

export type Endpoint = { node: Node; port: Port };
export type Draft = (Endpoint & { to: XY }) | null;

/**
 * A cable being drawn from a port: press on one port, release on another.
 * Pointer moves are batched to one update per frame.
 */
export function useConnectionDraft({ svgRef, busy, setNotice }: {
  svgRef: RefObject<SVGSVGElement | null>; busy: RefObject<unknown>; setNotice: (notice: string) => void;
}) {
  const [draft, setDraft] = useState<Draft>(null);
  const draftRef = useRef<Draft>(null);
  const frame = useRef(0);
  const pending = useRef<XY | null>(null);
  const clearDraft = useCallback(() => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0; pending.current = null; draftRef.current = null; setDraft(null);
  }, []);
  useEffect(() => {
    window.addEventListener('pointerup', clearDraft);
    return () => { window.removeEventListener('pointerup', clearDraft); if (frame.current) cancelAnimationFrame(frame.current); };
  }, [clearDraft]);
  const portDown = useCallback((node: Node, port: Port, e: React.PointerEvent<SVGCircleElement>) => {
    e.stopPropagation();
    if (busy.current) return;
    const next = { node, port, to: portPosition(node, port.id) };
    draftRef.current = next; setDraft(next);
  }, [busy]);
  const portUp = useCallback((node: Node, port: Port, e: React.PointerEvent<SVGCircleElement>) => {
    e.stopPropagation();
    const current = draftRef.current;
    if (current) setNotice(useCanvasStore.getState().addEdge(current.node.id, current.port.id, node.id, port.id) ?? '');
    clearDraft();
  }, [clearDraft, setNotice]);
  const moveDraft = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!draftRef.current || !svgRef.current) return;
    pending.current = snapXY(toWorld({ x: e.clientX, y: e.clientY }, svgRef.current, useCanvasStore.getState().viewport));
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const point = pending.current;
      if (!point) return;
      setDraft(current => {
        const next = current ? { ...current, to: point } : null;
        draftRef.current = next;
        return next;
      });
      pending.current = null;
    });
  }, [svgRef]);
  return { draft, clearDraft, portDown, portUp, moveDraft };
}
