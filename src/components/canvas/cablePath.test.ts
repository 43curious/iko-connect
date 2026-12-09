import { describe, expect, it } from 'vitest';
import { cableLabelAnchor, pointsToCableSvgPath, pointsToRoundedSvgPath } from './geometry';

describe('cable path hops', () => {
  const route = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 200, y: 80 }];

  it('matches the rounded path when there is nothing to hop', () => {
    expect(pointsToCableSvgPath(route)).toBe(pointsToRoundedSvgPath(route));
  });

  it('draws an upward arc on a horizontal run at each crossing', () => {
    const path = pointsToCableSvgPath(route, [{ x: 50, y: 0 }]);
    expect(path).toContain('H46 A4,4 0 0 1 54,0');
    expect(path.endsWith('H200')).toBe(true);
  });

  it('keeps the bulge upward when the run is drawn right to left', () => {
    const path = pointsToCableSvgPath([{ x: 200, y: 0 }, { x: 0, y: 0 }], [{ x: 100, y: 0 }]);
    expect(path).toContain('H104 A4,4 0 0 0 96,0');
  });

  it('merges hops closer than their width into one arc', () => {
    const path = pointsToCableSvgPath([{ x: 0, y: 0 }, { x: 200, y: 0 }], [{ x: 100, y: 0 }, { x: 108, y: 0 }]);
    expect(path).toContain('H96 A8,4 0 0 1 112,0');
    expect(path.match(/A/g)).toHaveLength(1);
  });

  it('ignores crossings on vertical runs and next to corners', () => {
    expect(pointsToCableSvgPath(route, [{ x: 100, y: 40 }, { x: 98, y: 0 }])).toBe(pointsToRoundedSvgPath(route));
  });
});

describe('cable label anchor', () => {
  it('sits on the middle of the longest run', () => {
    expect(cableLabelAnchor([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 300 }, { x: 80, y: 300 }]))
      .toEqual({ point: { x: 40, y: 150 }, horizontal: false });
  });
});
