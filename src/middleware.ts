import { defineMiddleware } from 'astro:middleware';
import { readSession } from './server/auth';
import { randomUUID } from 'node:crypto';
import { recordRequest, errorCode } from './server/monitoring';
import { json, RequestError } from './server/http';

const protectedPage = (pathname: string) => pathname === '/app' || pathname.startsWith('/app/');

export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered) return next();
  const started = performance.now(), requestId = randomUUID();
  let code: string | undefined;
  let response: Response;
  try {
    context.locals.session = readSession(context.cookies);
    const { pathname, search } = context.url;

    if (protectedPage(pathname) && !context.locals.session) {
      const nextPath = `${pathname}${search}`;
      response = context.redirect(`/login/?next=${encodeURIComponent(nextPath)}`, 303);
    } else if ((pathname === '/login' || pathname === '/login/' || pathname === '/register' || pathname === '/register/') && context.locals.session) {
      response = context.redirect('/app/', 303);
    } else { response = await next(); }
  } catch (error) {
    if (error instanceof RequestError) response = json({ error: error.message }, error.status);
    else { code = errorCode(error); response = json({ error: 'Server temporarily unavailable.', requestId }, 503); }
  }
  recordRequest(context.request.method, context.url.pathname, response.status, performance.now() - started, requestId, code);
  response.headers.set('X-Request-Id', requestId);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Account pages and revocable view links must never enter shared/browser caches.
  if (context.locals.session || protectedPage(context.url.pathname) || /^\/(?:view|reset-password|forgot-password|login|register)(?:\/|$)/.test(context.url.pathname)) {
    response.headers.set('Cache-Control', 'no-store');
  }
  if (/^\/(?:view|reset-password)(?:\/|$)/.test(context.url.pathname)) {
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return response;
});
