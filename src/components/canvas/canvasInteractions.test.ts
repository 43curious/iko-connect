import { describe, expect, it } from 'vitest';
import { componentFocusViewport, historyShortcut, shouldStartCanvasPan } from './canvasInteractions';

describe('component focus', () => {
  const area = { x: 24, y: 24, w: 960, h: 800 };

  it('zooms a selected component to readable size in the open area left of the sidebar', () => {
    const component = { x: 1800, y: -400, w: 216, h: 240 };
    const viewport = componentFocusViewport(component, area);
    expect(viewport.zoom).toBe(2);
    expect((component.x + component.w / 2) * viewport.zoom + viewport.x).toBe(area.x + area.w / 2);
    expect((component.y + component.h / 2) * viewport.zoom + viewport.y).toBe(area.y + area.h / 2);
  });

  it.each([{ w: 216, h: 2400 }, { w: 2400, h: 120 }])('keeps large components fully visible with surrounding space: %o', size => {
    const component = { x: -1200, y: 1600, ...size };
    const viewport = componentFocusViewport(component, area);
    const left = component.x * viewport.zoom + viewport.x, top = component.y * viewport.zoom + viewport.y;
    expect(left).toBeGreaterThan(area.x);
    expect(top).toBeGreaterThan(area.y);
    expect(left + component.w * viewport.zoom).toBeLessThan(area.x + area.w);
    expect(top + component.h * viewport.zoom).toBeLessThan(area.y + area.h);
  });
});

describe('canvas pan gestures', () => {
  it('allows middle-button panning over blank areas and SVG groups', () => {
    expect(shouldStartCanvasPan(1, false, false)).toBe(true);
    expect(shouldStartCanvasPan(1, false, true)).toBe(true);
  });

  it('preserves left-button space selection and blank-space panning behavior', () => {
    expect(shouldStartCanvasPan(0, false, false)).toBe(false);
    expect(shouldStartCanvasPan(0, false, true)).toBe(false);
    expect(shouldStartCanvasPan(0, true, false)).toBe(true);
    expect(shouldStartCanvasPan(0, true, true)).toBe(false);
  });
});

describe('history shortcuts', () => {
  it('supports only Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z', () => {
    expect(historyShortcut('z', true, false, false)).toBe('undo');
    expect(historyShortcut('Z', false, true, true)).toBe('redo');
    expect(historyShortcut('y', true, false, false)).toBeUndefined();
    expect(historyShortcut('z', false, false, false)).toBeUndefined();
  });
});
