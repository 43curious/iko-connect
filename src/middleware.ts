import { defineMiddleware } from 'astro:middleware';
import { readSession } from './server/auth';
import { randomUUID } from 'node:crypto';
import { recordRequest, errorCode } from './server/monitoring';
import { json, RequestError } from './server/http';
import { publicOrigin } from './server/requestSecurity';

const protectedPage = (pathname: string) => pathname === '/app' || pathname.startsWith('/app/');

export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered) return next();
  const started = performance.now(), requestId = randomUUID();
  let code: string | undefined;
  let response: Response;
  try {
    const session = readSession(context.cookies);
    context.locals.session = session?.user.emailVerified ? session : null;
    context.locals.unverifiedSession = session && !session.user.emailVerified ? session : null;
    const { pathname, search } = context.url;
    const authPage = pathname === '/login' || pathname === '/login/' || pathname === '/register' || pathname === '/register/';

    if (context.locals.unverifiedSession && (protectedPage(pathname) || authPage)) {
      response = context.redirect('/verify-email/', 303);
    } else if (protectedPage(pathname) && !context.locals.session) {
      const nextPath = `${pathname}${search}`;
      response = context.redirect(`/login/?next=${encodeURIComponent(nextPath)}`, 303);
    } else if (authPage && context.locals.session) {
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
  if (context.locals.session || context.locals.unverifiedSession || protectedPage(context.url.pathname) || /^\/(?:view|reset-password|forgot-password|login|register|verify-email)(?:\/|$)/.test(context.url.pathname)) {
    response.headers.set('Cache-Control', 'no-store');
  }
  if (/^\/(?:view|reset-password|verify-email)(?:\/|$)/.test(context.url.pathname)) {
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  response.headers.set('X-Frame-Options', 'DENY');
  // Astro sends the page policy (astro.config.mjs) as this header; add the
  // directive it cannot express rather than replacing it.
  const policy = response.headers.get('Content-Security-Policy');
  response.headers.set('Content-Security-Policy', policy ? `${policy}; frame-ancestors 'none'` : "frame-ancestors 'none'");
  // Only meaningful over HTTPS: the configured public origin is HTTPS-only.
  if (context.url.protocol === 'https:' || publicOrigin()) response.headers.set('Strict-Transport-Security', 'max-age=31536000');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return response;
});
