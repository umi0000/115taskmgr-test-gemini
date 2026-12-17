import { createMiddleware } from 'hono/factory';
import { getCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import { createDb, ensureSchemaInitialized } from '../db/client';
import { sessions, users } from '../db/schema';
import { sha256Hex } from '../lib/oidc';
import type { HonoEnv } from '../types';
import type { AuthUser, ManualRoleOverride } from '@shared/types';

export const SESSION_COOKIE_NAME = 'studio_session';
export const OIDC_TX_COOKIE_NAME = 'studio_oidc_tx';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function mapUserRowToAuthUser(row: typeof users.$inferSelect): AuthUser {
  let oidcRoles: string[] = [];
  try {
    const parsed = JSON.parse(row.oidcRolesJson);
    if (Array.isArray(parsed)) {
      oidcRoles = parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    oidcRoles = [];
  }

  const override =
    row.manualRoleOverride === 'admin' || row.manualRoleOverride === 'member'
      ? (row.manualRoleOverride as ManualRoleOverride)
      : null;

  return {
    id: row.id,
    oidcSub: row.oidcSub,
    username: row.username,
    displayName: row.displayName,
    email: row.email ?? null,
    avatarUrl: row.avatarUrl ?? null,
    oidcRoles,
    oidcIsAdmin: row.oidcIsAdmin,
    manualRoleOverride: override,
    isAdmin: row.isAdmin,
    isActive: row.isActive,
    hasPassword: Boolean(row.passwordHash),
    mustChangeCredentials: row.mustChangeCredentials,
    createdAt: row.createdAt,
    lastLoginAt: row.lastLoginAt,
  };
}

export const attachContextMiddleware = createMiddleware<HonoEnv>(async (c, next) => {
  await ensureSchemaInitialized(c.env.DB);
  const db = createDb(c.env.DB);
  c.set('db', db);
  c.set('user', null);

  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (rawToken) {
    const sessionHash = await sha256Hex(rawToken);
    const joined = await db
      .select({
        session: sessions,
        user: users,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(eq(sessions.id, sessionHash))
      .limit(1);

    const record = joined[0];
    const now = Date.now();
    if (record && record.session.expiresAt > now && record.user.isActive) {
      c.set('user', mapUserRowToAuthUser(record.user));
    }
  }

  await next();
});

/**
 * 允许尚未完成初始改密的已登录用户访问（仅用于修改账号密码接口）
 */
export const requireAuthAllowPendingChange = createMiddleware<HonoEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: '请先登录工作室账号' }, 401);
  }
  if (!user.isActive) {
    return c.json({ error: '当前账号已被停用，请联系管理员' }, 403);
  }
  await next();
});

export const requireAuth = createMiddleware<HonoEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: '请先登录工作室账号' }, 401);
  }
  if (!user.isActive) {
    return c.json({ error: '当前账号已被停用，请联系管理员' }, 403);
  }
  if (user.mustChangeCredentials) {
    return c.json(
      {
        error: '首次使用初始账号登录，请先修改默认账号名与密码后再继续操作',
        code: 'MUST_CHANGE_CREDENTIALS',
      },
      403
    );
  }
  await next();
});

export const requireAdmin = createMiddleware<HonoEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: '请先登录工作室账号' }, 401);
  }
  if (!user.isAdmin) {
    return c.json({ error: '需要管理员权限才能执行该操作' }, 403);
  }
  if (user.mustChangeCredentials) {
    return c.json(
      {
        error: '首次使用初始账号登录，请先修改默认账号名与密码后再进入管理后台',
        code: 'MUST_CHANGE_CREDENTIALS',
      },
      403
    );
  }
  await next();
});
