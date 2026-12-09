/// <reference types="astro/client" />
/// <reference types="node" />

import type { AuthSession } from './server/auth';

declare global {
  namespace App {
    interface Locals {
      session: AuthSession | null;
      /** A signed-in account whose email is not confirmed yet: treated as signed out except on /verify-email/. */
      unverifiedSession: AuthSession | null;
    }
  }
}

export {};
