import { it, expect } from 'vitest';
import { migrateDocument } from './documentMigrations';
it('upgrades legacy spaces and inferred signals while retaining topology and manual bends', () => {
  const node = {id:'device',label:'Device',category:'Custom',headerColor:'#123456',position:{x:0,y:0},ports:[{id:'socket',label:'SDI 1',side:'bidirectional'}]};
  const edge = {id:'cable',sourceNodeId:'device',sourcePortId:'socket',targetNodeId:'device',targetPortId:'socket',waypoints:[{x:16,y:32},{x:64,y:32}]};
  const doc = migrateDocument({nodes:[node],edges:[edge],spaces:['Rack']},0)!;
  expect(doc.nodes[0].ports[0].id).toBe('socket'); expect(doc.nodes[0].ports[0].signalType).toBe('sdi');
  expect(doc.edges[0]).toEqual(edge); expect(doc.spaces[0].name).toBe('Rack'); expect(migrateDocument(doc,99)).toBeNull();
});
