import {expect,it} from 'vitest';
import {openCanvasFile} from './share';
it('imports a version-zero export while preserving sockets and manual bends',async()=> {
  const node={id:'device',label:'Device',category:'Custom',headerColor:'#123456',position:{x:0,y:0},ports:[{id:'socket',label:'SDI 1',side:'bidirectional'}]};
  const edge={id:'cable',sourceNodeId:'device',sourcePortId:'socket',targetNodeId:'device',targetPortId:'socket',waypoints:[{x:16,y:32},{x:64,y:32}]};
  const result=await openCanvasFile(JSON.stringify({type:'iko-connect',version:0,readOnly:false,canvas:{nodes:[node],edges:[edge],spaces:['Rack']}}));
  expect(result).toMatchObject({version:1,canvas:{nodes:[{ports:[{id:'socket',signalType:'sdi'}]}],edges:[edge],spaces:[{name:'Rack'}]}});
  expect(await openCanvasFile(JSON.stringify({type:'iko-connect',version:99,readOnly:false,canvas:{nodes:[node],edges:[edge]}}))).toBeNull();
});
