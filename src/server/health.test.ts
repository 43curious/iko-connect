import { afterEach, expect, it, vi } from 'vitest';
import { GET as health } from '../pages/api/health';
import { GET as metrics } from '../pages/api/metrics';
import type { APIContext } from 'astro';
import database from './db';
import { measureDatabase, snapshot } from './monitoring';
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});
const context=(headers:HeadersInit={}): APIContext => ({request:new Request('http://localhost/api/metrics',{headers})} as APIContext);
it('readiness detects storage failures and always restores the normal busy timeout',async()=> {
  expect((await health(context())).status).toBe(200);
  const exec=vi.spyOn(database,'exec').mockImplementationOnce(()=>{throw new Error('storage unavailable');});
  expect((await health(context())).status).toBe(503);expect(exec).toHaveBeenLastCalledWith('PRAGMA busy_timeout = 5000');
});
it('metrics are disabled without configuration and require the configured bearer',async()=> {
  vi.stubEnv('IKO_MONITOR_TOKEN','');expect((await metrics(context())).status).toBe(404);
  vi.stubEnv('IKO_MONITOR_TOKEN','test-only-monitoring');expect((await metrics(context())).status).toBe(401);
  const response=await metrics(context({Authorization:'Bearer test-only-monitoring'}));expect(response.status).toBe(200);
  expect(await response.json()).toHaveProperty('database.calls');
});
it('storage timing and failure counters omit the failed operation content',()=> {
  const before=snapshot().database.calls;
  expect(()=>measureDatabase(()=>{throw {errcode:13,message:'private contents'};})).toThrow();
  const result=snapshot();expect(result.database.calls).toBe(before+1);expect(result.counters.SQLITE_FULL).toBeGreaterThan(0);
  expect(JSON.stringify(result)).not.toContain('private contents');
});
