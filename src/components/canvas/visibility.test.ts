import { it, expect } from 'vitest';
import { viewportBounds, intersects, pointBounds, mergeBounds } from './visibility';
it('retains cables crossing the screen when both endpoints are offscreen',()=> {
  const viewport=viewportBounds({x:0,y:0,zoom:1},1000,800,0);
  const crossing=pointBounds([{x:-1000,y:300},{x:3000,y:300}])!;
  expect(intersects(crossing,viewport)).toBe(true);
  expect(intersects({x:2000,y:300,w:10,h:10},viewport)).toBe(false);
});
it('accounts for pan, zoom and padding and includes far-off manual bends in Fit extents',()=> {
  expect(viewportBounds({x:-200,y:100,zoom:2},1000,800,0)).toEqual({x:100,y:-50,w:500,h:400});
  expect(mergeBounds([{x:0,y:0,w:100,h:100},pointBounds([{x:100,y:100},{x:5000,y:-2000}])!])).toEqual({x:0,y:-2000,w:5000,h:2100});
});
