import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useCanvasStore } from '../../store/canvasStore';
import { componentFocusViewport } from './canvasInteractions';
import { nodeHeight, nodeWidth } from './geometry';
import type { Rect } from './geometry';
import { viewportBounds } from './visibility';

const contains = (outer: Rect, inner: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/**
 * Pan, zoom, fit and focus for the canvas. Pan and zoom never re-render the
 * scene: the transform is written straight to the DOM, and React only hears
 * about the viewport when the zoom level changes or the view leaves the
 * culling window (a screen of margin each side).
 */
export function useCanvasViewport(svgRef: RefObject<SVGSVGElement | null>, cableBoundsRef: RefObject<Rect | undefined>) {
  const sceneRef = useRef<SVGGElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!svgRef.current) return;
    const observer = new ResizeObserver(entries => { const { width, height } = entries[0].contentRect; setCanvasSize({ width, height }); });
    observer.observe(svgRef.current); return () => observer.disconnect();
  }, [svgRef]);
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

  const focusFrame = useRef(0);
  const wheelFrame = useRef(0);
  const wheelPending = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const cancelFocus = useCallback(() => {
    if (focusFrame.current) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = 0;
  }, []);
  useEffect(() => () => { cancelFocus(); if (wheelFrame.current) cancelAnimationFrame(wheelFrame.current); }, [cancelFocus]);

  /** Animates the view onto the selected component, beside the sidebar when there is room. */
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
  }, [cancelFocus, svgRef]);

  useEffect(() => {
    const canvas = svgRef.current;
    if (!canvas) return;
    const wheel = (e: WheelEvent) => {
      cancelFocus();
      e.preventDefault();
      e.stopPropagation();
      const viewport = wheelPending.current ?? useCanvasStore.getState().viewport;
      if (!e.ctrlKey && !e.metaKey) {
        wheelPending.current = { ...viewport, x: viewport.x - (e.shiftKey ? e.deltaY || e.deltaX : e.deltaX), y: viewport.y - (e.shiftKey ? 0 : e.deltaY) };
      } else {
        const r = canvas.getBoundingClientRect();
        const world = { x: (e.clientX - r.left - viewport.x) / viewport.zoom, y: (e.clientY - r.top - viewport.y) / viewport.zoom };
        const zoom = Math.min(3, Math.max(0.2, viewport.zoom * Math.exp(-e.deltaY * 0.001)));
        wheelPending.current = { x: e.clientX - r.left - world.x * zoom, y: e.clientY - r.top - world.y * zoom, zoom };
      }
      if (!wheelFrame.current) wheelFrame.current = requestAnimationFrame(() => {
        wheelFrame.current = 0;
        if (wheelPending.current) useCanvasStore.getState().setViewport(wheelPending.current);
        wheelPending.current = null;
      });
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [cancelFocus, svgRef]);

  /** Fits every device and cable beside the sidebar. */
  const fit = useCallback(() => {
    cancelFocus();
    const { nodes, setViewport } = useCanvasStore.getState();
    if (!svgRef.current || !nodes.length) return;
    const r = svgRef.current.getBoundingClientRect(), pad = 64;
    const panelWidth = document.querySelector('.side-stack')?.getBoundingClientRect().width ?? 0;
    const width = Math.max(200, r.width - panelWidth - (panelWidth ? 32 : 0));
    const box = cableBoundsRef.current;
    const cables = box ? { x: box.x, y: box.y, width: box.w, height: box.h } : undefined;
    const minX = Math.min(...nodes.map(n => n.position.x), cables?.x ?? Infinity), minY = Math.min(...nodes.map(n => n.position.y), cables?.y ?? Infinity);
    const maxX = Math.max(...nodes.map(n => n.position.x + nodeWidth(n)), cables ? cables.x + cables.width : -Infinity);
    const maxY = Math.max(...nodes.map(n => n.position.y + nodeHeight(n)), cables ? cables.y + cables.height : -Infinity);
    const zoom = Math.min(3, Math.max(.2, Math.min((width - pad * 2) / (maxX - minX), (r.height - pad * 2) / (maxY - minY))));
    setViewport({ x: (width - (maxX - minX) * zoom) / 2 - minX * zoom, y: (r.height - (maxY - minY) * zoom) / 2 - minY * zoom, zoom });
  }, [cancelFocus, svgRef, cableBoundsRef]);

  /** Zoom around the centre of the canvas, keeping what is in the middle in place. */
  const zoomBy = useCallback((factor: number) => {
    cancelFocus();
    const { viewport, setViewport } = useCanvasStore.getState(), r = svgRef.current?.getBoundingClientRect();
    const next = Math.min(3, Math.max(0.2, viewport.zoom * factor)), cx = (r?.width ?? 0) / 2, cy = (r?.height ?? 0) / 2;
    setViewport({ x: cx - (cx - viewport.x) * next / viewport.zoom, y: cy - (cy - viewport.y) * next / viewport.zoom, zoom: next });
  }, [cancelFocus, svgRef]);

  return { sceneRef, canvasSize, cullWindow, zoom, cancelFocus, focusComponent, fit, zoomBy };
}
