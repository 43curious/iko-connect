import { expect, it } from 'vitest';
import { pinchViewport } from './touchGestures';
import { useCanvasStore } from '../../store/canvasStore';

it('anchors pinch zoom in world space while panning and clamping zoom', () => {
  const viewport = { x: 40, y: -20, zoom: .5 }, anchor = { x: 140, y: 80 }, center = { x: 180, y: 120 };
  const next = pinchViewport(viewport, anchor, center, 2);
  expect((anchor.x - viewport.x) / viewport.zoom * next.zoom + next.x).toBe(center.x);
  expect((anchor.y - viewport.y) / viewport.zoom * next.zoom + next.y).toBe(center.y);
  expect(pinchViewport(viewport, anchor, center, 100).zoom).toBe(3);
  expect(pinchViewport(viewport, anchor, center, .01).zoom).toBe(.2);
});

it('cancels a touch node drag without adding history or losing earlier edits', () => {
  const previous = useCanvasStore.getState();
  try {
    useCanvasStore.setState({ nodes: [], edges: [], spaces: [], vlans: [], past: [], future: [], transaction: null });
    useCanvasStore.getState().addCustomNode('Keep this device', [], ['SDI OUT'], { x: 48, y: 48 });
    const initial = useCanvasStore.getState(), id = initial.nodes[0].id;
    initial.beginTransaction(); initial.setDraggingNode(id); initial.moveNodeTransient(id, { x: 144, y: 144 });
    useCanvasStore.getState().cancelTransaction();
    expect(useCanvasStore.getState().nodes).toEqual(initial.nodes);
    expect(useCanvasStore.getState().past).toEqual(initial.past);
    expect(useCanvasStore.getState().draggingNodeId).toBeNull();
    expect(useCanvasStore.getState().transaction).toBeNull();
  } finally { useCanvasStore.setState(previous, true); }
});
