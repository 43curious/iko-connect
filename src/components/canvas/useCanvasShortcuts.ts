import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { useCanvasStore } from '../../store/canvasStore';
import type { Edge, Node } from '../../types/graph';
import { historyShortcut } from './canvasInteractions';
import { GRID } from './geometry';

type Clipboard = { nodes: Node[]; edges: Edge[] };

/**
 * Canvas keyboard shortcuts: Escape, Delete, undo/redo, copy/paste, select
 * all, zoom and fit, Z to focus, and Space held to pan. Read-only views keep
 * navigation and swallow editing keys.
 */
export function useCanvasShortcuts({ readOnlyRef, gestureCancel, setSpace, placingBend, stopPlacingBend, cancelEditing, cancelFocus, fit, focusComponent }: {
  readOnlyRef: RefObject<boolean>; gestureCancel: RefObject<(() => void) | null>; setSpace: (held: boolean) => void;
  placingBend: boolean; stopPlacingBend: () => void; cancelEditing: () => void;
  cancelFocus: () => void; fit: () => void; focusComponent: () => void;
}) {
  const clipboard = useRef<Clipboard | null>(null);
  const pasteCount = useRef(0);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (e.key === 'Escape' && gestureCancel.current) { gestureCancel.current(); return; }
      if (e.key === 'Escape' && placingBend) { stopPlacingBend(); return; }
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
        if (e.key === 'Escape') { cancelEditing(); state.selectEdge(null); }
        if ((e.ctrlKey || e.metaKey) && e.key === '0') { e.preventDefault(); state.setViewport({ ...state.viewport, zoom: 1 }); }
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); fit(); }
        return;
      }
      if (e.key === 'Escape') { cancelEditing(); state.selectNode(null); }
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
  }, [cancelEditing, cancelFocus, fit, focusComponent, gestureCancel, placingBend, readOnlyRef, setSpace, stopPlacingBend]);
}
