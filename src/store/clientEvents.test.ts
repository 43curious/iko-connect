import {afterEach,it,expect,vi} from 'vitest';
import {reportClientEvent} from './clientEvents';
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it('reports only safe event names and throttles repeated worker errors',()=> {
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-08T12:00:00Z'));
  const fetch=vi.fn().mockResolvedValue(new Response('{}'));vi.stubGlobal('fetch',fetch);
  reportClientEvent('worker_failure');expect(fetch).not.toHaveBeenCalled();
  reportClientEvent('worker_failure','test-csrf');reportClientEvent('worker_failure','test-csrf');expect(fetch).toHaveBeenCalledOnce();
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({event:'worker_failure'});
  vi.advanceTimersByTime(30_000);reportClientEvent('worker_failure','test-csrf');expect(fetch).toHaveBeenCalledTimes(2);
});
