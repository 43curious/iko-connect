// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  integrations: [react()],
  devToolbar: { enabled: false },
  vite: { plugins: [tailwindcss()] },
  security: {
    // Astro sends this as a header and hashes its inline scripts: scripts run
    // only from this origin or those hashes, never from inline handlers.
    // Inline styles stay allowed: React style attributes, and the <style>
    // Radix dialogs inject at runtime to lock scrolling (no fixed hash).
    csp: {
      algorithm: 'SHA-256',
      directives: [
        "default-src 'self'", "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'",
        "worker-src 'self' blob:", "frame-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
      ],
      scriptDirective: { resources: ["'self'"] },
      styleDirective: { resources: ["'self'", "'unsafe-inline'"] },
    },
  },
});
