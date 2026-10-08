import type { Rect } from './geometry';
import type { Viewport, XY } from '../../types/graph';
export function viewportBounds(viewport: Viewport, width: number, height: number, padding = 120): Rect {
  return {x:(-viewport.x-padding)/viewport.zoom,y:(-viewport.y-padding)/viewport.zoom,w:(width+padding*2)/viewport.zoom,h:(height+padding*2)/viewport.zoom};
}
export const intersects = (a:Rect,b:Rect) => a.x<=b.x+b.w && a.x+a.w>=b.x && a.y<=b.y+b.h && a.y+a.h>=b.y;
export function pointBounds(points: readonly XY[]): Rect | undefined {
  if (!points.length) return undefined;
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const point of points) {minX=Math.min(minX,point.x);minY=Math.min(minY,point.y);maxX=Math.max(maxX,point.x);maxY=Math.max(maxY,point.y);}
  return {x:minX,y:minY,w:maxX-minX,h:maxY-minY};
}
export function mergeBounds(bounds: Iterable<Rect>): Rect | undefined {
  let result: Rect | undefined;
  for(const rect of bounds) {
    if(!result) {result={...rect};continue;}
    const x=Math.min(result.x,rect.x), y=Math.min(result.y,rect.y);
    result={x,y,w:Math.max(result.x+result.w,rect.x+rect.w)-x,h:Math.max(result.y+result.h,rect.y+rect.h)-y};
  }
  return result;
}
