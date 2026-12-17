import type { AppDb } from './db/client';
import type { AuthUser } from '@shared/types';

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  OIDC_ISSUER_URL?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
  OIDC_REDIRECT_URI?: string;
  OIDC_SCOPES?: string;
  OIDC_ADMIN_ROLES?: string;
  INITIAL_ADMIN_EMAILS?: string;
  SESSION_SECRET?: string;
  DEV_AUTH_BYPASS?: string;
}

export interface AppVariables {
  db: AppDb;
  user: AuthUser | null;
}

export type HonoEnv = {
  Bindings: Env;
  Variables: AppVariables;
};
