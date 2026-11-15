import { describe, expect, it } from 'vitest';
import { readJson } from './http';
import { errorCode, requestRoute } from './monitoring';
describe('bounded API input and private monitoring', () => {
  it('limits chunked requests without Content-Length', async () => {
    const request = new Request('http://localhost/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},body:new ReadableStream({start(controller) {controller.enqueue(new TextEncoder().encode('{"value":"'));controller.enqueue(new Uint8Array(4096));controller.close();}}),duplex:'half'} as RequestInit);
    await expect(readJson(request,100)).rejects.toMatchObject({status:413});
  });
  it('rejects invalid JSON, non-objects, and wrong media types', async () => {
    for (const body of ['null','[]','{broken']) await expect(readJson(new Request('http://localhost',{method:'POST',headers:{'Content-Type':'application/json'},body}))).rejects.toMatchObject({status:400});
    await expect(readJson(new Request('http://localhost',{method:'POST',body:'{}'}))).rejects.toMatchObject({status:415});
  });
  it('redacts project identifiers and arbitrary errors', () => {
    expect(requestRoute('/api/projects/private-id')).toBe('/api/projects/:id');
    expect(requestRoute('/api/projects/private-id/share')).toBe('/api/projects/:id/share');
    expect(requestRoute('/view/private-token/')).toBe('/view/:token');
    expect(errorCode(new Error('private project contents'))).toBe('INTERNAL_ERROR');
    expect(errorCode({errcode:13})).toBe('SQLITE_FULL'); expect(errorCode({errcode:5})).toBe('SQLITE_BUSY');
  });
});
