import { describe, expect, it } from 'vitest';
import { readForm, readJson } from './http';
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
    expect(requestRoute('/reset-password/private-token/')).toBe('/reset-password/:token');
    expect(requestRoute('/app/account/')).toBe('/app/account');
    expect(requestRoute('/forgot-password/')).toBe('/forgot-password');
    expect(errorCode(new Error('private project contents'))).toBe('INTERNAL_ERROR');
    expect(errorCode({errcode:13})).toBe('SQLITE_FULL'); expect(errorCode({errcode:5})).toBe('SQLITE_BUSY');
  });
  it('bounds account form bodies before expensive password work', async () => {
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    await expect(readForm(new Request('https://localhost', {method:'POST',headers,body:'password='+'a'.repeat(17000)}))).rejects.toMatchObject({status:413});
    expect((await readForm(new Request('https://localhost', {method:'POST',headers,body:'email=user%40example.test'}))).get('email')).toBe('user@example.test');
  });
});
