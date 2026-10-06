import type { Viewport } from '../../types/graph';

type Bounds = { x: number; y: number; w: number; h: number };

export const componentFocusViewport = (component: Bounds, area: Bounds): Viewport => {
  const zoom = Math.min(2, area.w * .72 / component.w, area.h * .72 / component.h);
  return {
    x: area.x + area.w / 2 - (component.x + component.w / 2) * zoom,
    y: area.y + area.h / 2 - (component.y + component.h / 2) * zoom,
    zoom,
  };
};

export const shouldStartCanvasPan = (button: number, spacePressed: boolean, insideGroup: boolean) =>
  button === 1 || spacePressed && !insideGroup;

export const historyShortcut = (key: string, control: boolean, meta: boolean, shift: boolean): 'undo' | 'redo' | undefined =>
  (control || meta) && key.toLowerCase() === 'z' ? shift ? 'redo' : 'undo' : undefined;
