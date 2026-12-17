import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, eq, ne, sql } from 'drizzle-orm';
import { sessions, systemSettings, users } from '../db/schema';
import {
  getEffectiveOidcConfig,
  getSystemSettings,
  writeAuditLog,
  type AppDb,
} from '../db/client';
import {
  createPkceChallenge,
  decodeJwtPayloadUnsafe,
  extractKeycloakRoles,
  fetchOidcDiscovery,
  randomUrlSafeToken,
  resolveEffectiveAdminStatus,
  sha256Hex,
  signTransactionPayload,
  verifyIdToken,
  verifyTransactionPayload,
} from '../lib/oidc';
import { hashPassword, verifyPassword } from '../lib/password';
import {
  mapUserRowToAuthUser,
  OIDC_TX_COOKIE_NAME,
  requireAuthAllowPendingChange,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from '../middleware/auth';
import type { HonoEnv } from '../types';
import type { ManualRoleOverride, PublicAppMeta } from '@shared/types';

export const authRoutes = new Hono<HonoEnv>();

function isSecureRequest(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

async function getSigningSecret(db: AppDb, envSecret?: string): Promise<string> {
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  const row = (
    await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, '_internal_signing_secret'))
      .limit(1)
  )[0];

  if (row) {
    try {
      const parsed = JSON.parse(row.valueJson);
      if (typeof parsed === 'string' && parsed.length >= 32) return parsed;
    } catch {
      // fallthrough
    }
  }

  const generated = randomUrlSafeToken(32);
  await db
    .insert(systemSettings)
    .values({
      key: '_internal_signing_secret',
      valueJson: JSON.stringify(generated),
      updatedAt: Date.now(),
    })
    .onConflictDoNothing();
  return generated;
}

async function createSessionForUser(
  c: Context<HonoEnv>,
  db: AppDb,
  userId: string
): Promise<void> {
  const rawSessionToken = randomUrlSafeToken(32);
  const sessionHash = await sha256Hex(rawSessionToken);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  await db.insert(sessions).values({
    id: sessionHash,
    userId,
    expiresAt,
    createdAt: now,
  });

  setCookie(c, SESSION_COOKIE_NAME, rawSessionToken, {
    httpOnly: true,
    secure: isSecureRequest(c.req.url),
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

authRoutes.get('/meta', async (c) => {
  const db = c.get('db');
  const [settings, oidcCfg] = await Promise.all([
    getSystemSettings(db),
    getEffectiveOidcConfig(db, c.env),
  ]);

  const payload: PublicAppMeta = {
    user: c.get('user'),
    settings,
    oidc: {
      enabled: Boolean(oidcCfg.enabled && oidcCfg.issuerUrl && oidcCfg.clientId),
      buttonText: oidcCfg.buttonText,
    },
    devAuthEnabled: c.env.DEV_AUTH_BYPASS === 'true',
  };
  return c.json(payload);
});

const passwordLoginSchema = z.object({
  username: z.string().trim().min(1, '请输入账号'),
  password: z.string().min(1, '请输入密码'),
});

// 1. 本地账号密码登录
authRoutes.post('/password-login', zValidator('json', passwordLoginSchema), async (c) => {
  const db = c.get('db');
  const { username, password } = c.req.valid('json');

  const candidates = await db
    .select()
    .from(users)
    .where(sql`lower(${users.username}) = lower(${username})`)
    .limit(5);

  const matchedRow = candidates.find((u) => Boolean(u.passwordHash));
  if (!matchedRow) {
    return c.json({ error: '账号或密码错误' }, 401);
  }

  const valid = await verifyPassword(password, matchedRow.passwordHash);
  if (!valid) {
    return c.json({ error: '账号或密码错误' }, 401);
  }

  if (!matchedRow.isActive) {
    return c.json({ error: '该账号已被停用，请联系管理员' }, 403);
  }

  const now = Date.now();
  await db
    .update(users)
    .set({ lastLoginAt: now })
    .where(eq(users.id, matchedRow.id));

  await createSessionForUser(c, db, matchedRow.id);
  await writeAuditLog(db, {
    actorId: matchedRow.id,
    entityType: 'user',
    entityId: matchedRow.id,
    action: 'password_login',
    detail: { username: matchedRow.username, mustChangeCredentials: matchedRow.mustChangeCredentials },
  });

  const updatedRow = (
    await db.select().from(users).where(eq(users.id, matchedRow.id)).limit(1)
  )[0]!;
  return c.json({ user: mapUserRowToAuthUser(updatedRow) });
});

const changeCredentialsSchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码'),
  newUsername: z
    .string()
    .trim()
    .min(2, '新账号名至少 2 个字符')
    .max(40, '新账号名不超过 40 个字符')
    .regex(/^[a-zA-Z0-9_.-]+$/, '账号名仅支持字母、数字、下划线、点或短横线'),
  newDisplayName: z.string().trim().min(1, '请输入显示姓名').max(60).optional(),
  newPassword: z.string().min(6, '新密码长度至少为 6 位').max(128),
});

// 2. 首次登录强制修改账号与密码 / 日常修改账号密码
authRoutes.post(
  '/change-credentials',
  requireAuthAllowPendingChange,
  zValidator('json', changeCredentialsSchema),
  async (c) => {
    const db = c.get('db');
    const sessionUser = c.get('user')!;
    const input = c.req.valid('json');

    const userRow = (
      await db.select().from(users).where(eq(users.id, sessionUser.id)).limit(1)
    )[0];
    if (!userRow) {
      return c.json({ error: '用户不存在' }, 404);
    }

    if (userRow.passwordHash) {
      const ok = await verifyPassword(input.currentPassword, userRow.passwordHash);
      if (!ok) {
        return c.json({ error: '当前密码验证失败' }, 400);
      }
    }

    // 若为初始默认 admin 账号强制改密阶段，禁止继续使用 admin 作为账号名或密码
    if (
      userRow.mustChangeCredentials &&
      userRow.username.toLowerCase() === 'admin' &&
      input.newUsername.toLowerCase() === 'admin'
    ) {
      return c.json(
        { error: '为保障安全，首次登录必须修改默认账号名，不能继续使用 admin' },
        400
      );
    }

    if (input.newPassword.toLowerCase() === 'admin') {
      return c.json({ error: '新密码不能设为弱口令 admin' }, 400);
    }

    if (userRow.mustChangeCredentials && input.newPassword === input.currentPassword) {
      return c.json({ error: '新密码不能与初始默认密码相同' }, 400);
    }

    // 检查新账号名是否已被其他用户占用
    const duplicate = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          sql`lower(${users.username}) = lower(${input.newUsername})`,
          ne(users.id, userRow.id)
        )
      )
      .limit(1);

    if (duplicate.length > 0) {
      return c.json({ error: `账号名 "${input.newUsername}" 已被占用，请更换其他名称` }, 409);
    }

    const nextPasswordHash = await hashPassword(input.newPassword);
    const nextDisplayName =
      input.newDisplayName ||
      (userRow.displayName === '初始管理员' ? input.newUsername : userRow.displayName);

    await db
      .update(users)
      .set({
        username: input.newUsername,
        displayName: nextDisplayName,
        passwordHash: nextPasswordHash,
        mustChangeCredentials: false,
      })
      .where(eq(users.id, userRow.id));

    await writeAuditLog(db, {
      actorId: userRow.id,
      entityType: 'user',
      entityId: userRow.id,
      action: 'change_credentials',
      detail: {
        oldUsername: userRow.username,
        newUsername: input.newUsername,
      },
    });

    const refreshed = (
      await db.select().from(users).where(eq(users.id, userRow.id)).limit(1)
    )[0]!;
    return c.json({ user: mapUserRowToAuthUser(refreshed) });
  }
);

// 3. Keycloak OIDC 登录跳转（动态读取管理员网页端配置的 OIDC 参数）
authRoutes.get('/login', async (c) => {
  const db = c.get('db');
  const returnTo = c.req.query('returnTo') || '/';
  const safeReturnTo = returnTo.startsWith('/') ? returnTo : '/';

  const oidcCfg = await getEffectiveOidcConfig(db, c.env);
  if (!oidcCfg.enabled || !oidcCfg.issuerUrl || !oidcCfg.clientId) {
    return c.redirect(
      '/login?error=' +
        encodeURIComponent('管理员尚未启用或配置完成 Keycloak OIDC 单点登录'),
      302
    );
  }

  let discovery;
  try {
    discovery = await fetchOidcDiscovery(oidcCfg.issuerUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'OIDC 服务不可用';
    return c.redirect(
      `/login?error=${encodeURIComponent(`无法连接 Keycloak 认证中心: ${msg}`)}`,
      302
    );
  }

  const state = randomUrlSafeToken(24);
  const codeVerifier = randomUrlSafeToken(32);
  const nonce = randomUrlSafeToken(24);
  const codeChallenge = await createPkceChallenge(codeVerifier);
  const signingSecret = await getSigningSecret(db, c.env.SESSION_SECRET);

  const txToken = await signTransactionPayload(
    {
      state,
      codeVerifier,
      nonce,
      returnTo: safeReturnTo,
      exp: Date.now() + 10 * 60 * 1000,
    },
    signingSecret
  );

  setCookie(c, OIDC_TX_COOKIE_NAME, txToken, {
    httpOnly: true,
    secure: isSecureRequest(c.req.url),
    sameSite: 'Lax',
    path: '/',
    maxAge: 600,
  });

  const redirectUri =
    oidcCfg.redirectUri || `${new URL(c.req.url).origin}/api/auth/callback`;
  const scopes = oidcCfg.scopes || 'openid profile email roles';

  const authUrl = new URL(discovery.authorization_endpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', oidcCfg.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', scopes);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return c.redirect(authUrl.toString(), 302);
});

// 4. Keycloak OIDC 回调处理
authRoutes.get('/callback', async (c) => {
  const db = c.get('db');
  const oauthError = c.req.query('error');
  if (oauthError) {
    const desc = c.req.query('error_description') || oauthError;
    return c.redirect(`/login?error=${encodeURIComponent(desc)}`, 302);
  }

  const code = c.req.query('code');
  const state = c.req.query('state');
  const txCookie = getCookie(c, OIDC_TX_COOKIE_NAME);
  deleteCookie(c, OIDC_TX_COOKIE_NAME, { path: '/' });

  if (!code || !state || !txCookie) {
    return c.redirect('/login?error=' + encodeURIComponent('登录会话已过期，请重试'), 302);
  }

  const signingSecret = await getSigningSecret(db, c.env.SESSION_SECRET);
  const tx = await verifyTransactionPayload(txCookie, signingSecret);
  if (!tx || tx.state !== state) {
    return c.redirect('/login?error=' + encodeURIComponent('OIDC State 校验失败'), 302);
  }

  const oidcCfg = await getEffectiveOidcConfig(db, c.env);
  if (!oidcCfg.enabled || !oidcCfg.issuerUrl || !oidcCfg.clientId) {
    return c.redirect(
      '/login?error=' + encodeURIComponent('Keycloak OIDC 未启用或配置不完整'),
      302
    );
  }

  try {
    const discovery = await fetchOidcDiscovery(oidcCfg.issuerUrl);
    const redirectUri =
      oidcCfg.redirectUri || `${new URL(c.req.url).origin}/api/auth/callback`;

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: oidcCfg.clientId,
      redirect_uri: redirectUri,
      code,
      code_verifier: tx.codeVerifier,
    });
    if (oidcCfg.clientSecret) {
      body.set('client_secret', oidcCfg.clientSecret);
    }

    const tokenRes = await fetch(discovery.token_endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });

    if (!tokenRes.ok) {
      const errBody = await tokenRes.text();
      throw new Error(`Keycloak Token 交换失败 (${tokenRes.status}): ${errBody}`);
    }

    const tokenData = (await tokenRes.json()) as {
      id_token?: string;
      access_token?: string;
    };

    if (!tokenData.id_token) {
      throw new Error('Keycloak 未返回 id_token，请确认 scope 包含 openid');
    }

    const idClaims = await verifyIdToken({
      idToken: tokenData.id_token,
      jwksUri: discovery.jwks_uri,
      expectedIssuer: oidcCfg.issuerUrl,
      expectedClientId: oidcCfg.clientId,
      expectedNonce: tx.nonce,
    });

    const accessClaims = tokenData.access_token
      ? decodeJwtPayloadUnsafe(tokenData.access_token)
      : null;

    let userInfoClaims: Record<string, unknown> | null = null;
    if (discovery.userinfo_endpoint && tokenData.access_token) {
      try {
        const uiRes = await fetch(discovery.userinfo_endpoint, {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (uiRes.ok) {
          userInfoClaims = (await uiRes.json()) as Record<string, unknown>;
        }
      } catch {
        // Optional enrichment
      }
    }

    const sub = String(idClaims.sub ?? '');
    if (!sub) {
      throw new Error('ID Token 缺少 sub 标识');
    }

    const email =
      typeof (userInfoClaims?.email ?? idClaims.email) === 'string'
        ? String(userInfoClaims?.email ?? idClaims.email)
        : null;
    const baseUsername = String(
      userInfoClaims?.preferred_username ??
        idClaims.preferred_username ??
        email?.split('@')[0] ??
        sub.slice(0, 12)
    );
    const displayName = String(userInfoClaims?.name ?? idClaims.name ?? baseUsername);
    const avatarUrl =
      typeof (userInfoClaims?.picture ?? idClaims.picture) === 'string'
        ? String(userInfoClaims?.picture ?? idClaims.picture)
        : null;

    const oidcRoles = extractKeycloakRoles(
      [idClaims, accessClaims, userInfoClaims],
      oidcCfg.clientId
    );

    const existingRows = await db
      .select()
      .from(users)
      .where(eq(users.oidcSub, sub))
      .limit(1);
    const existing = existingRows[0];

    const manualRoleOverride: ManualRoleOverride =
      existing?.manualRoleOverride === 'admin' || existing?.manualRoleOverride === 'member'
        ? existing.manualRoleOverride
        : null;

    const { oidcIsAdmin, isAdmin } = resolveEffectiveAdminStatus({
      oidcRoles,
      email,
      manualRoleOverride,
      adminRolesCsv: oidcCfg.adminRoles,
      initialAdminEmailsCsv: c.env.INITIAL_ADMIN_EMAILS,
    });

    const now = Date.now();
    let userId: string;

    if (existing) {
      if (!existing.isActive) {
        return c.redirect(
          '/login?error=' + encodeURIComponent('您的账号已被停用，请联系工作室管理员'),
          302
        );
      }
      userId = existing.id;
      await db
        .update(users)
        .set({
          displayName,
          email,
          avatarUrl,
          oidcRolesJson: JSON.stringify(oidcRoles),
          oidcIsAdmin,
          isAdmin,
          lastLoginAt: now,
        })
        .where(eq(users.id, userId));
    } else {
      // 防止 OIDC 用户名与本地账号重名冲突
      const nameClash = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.username}) = lower(${baseUsername})`)
        .limit(1);
      const finalUsername =
        nameClash.length > 0 ? `${baseUsername}_${sub.slice(0, 4)}` : baseUsername;

      userId = crypto.randomUUID();
      await db.insert(users).values({
        id: userId,
        oidcSub: sub,
        username: finalUsername,
        displayName,
        email,
        avatarUrl,
        passwordHash: null,
        mustChangeCredentials: false,
        oidcRolesJson: JSON.stringify(oidcRoles),
        oidcIsAdmin,
        manualRoleOverride: null,
        isAdmin,
        isActive: true,
        createdAt: now,
        lastLoginAt: now,
      });
    }

    await createSessionForUser(c, db, userId);
    return c.redirect(tx.returnTo || '/', 302);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Keycloak 登录回调处理失败';
    return c.redirect(`/login?error=${encodeURIComponent(msg)}`, 302);
  }
});

const devLoginSchema = z.object({
  preset: z.enum(['admin', 'member_alice', 'member_bob']).optional(),
  username: z.string().min(1).max(40).optional(),
  displayName: z.string().min(1).max(60).optional(),
  email: z.string().email().optional(),
  oidcRoles: z.array(z.string()).optional(),
});

authRoutes.post('/dev-login', zValidator('json', devLoginSchema), async (c) => {
  if (c.env.DEV_AUTH_BYPASS !== 'true') {
    return c.json({ error: 'Not Found' }, 404);
  }

  const body = c.req.valid('json');
  const presets = {
    admin: {
      sub: 'dev-oidc-admin-001',
      username: 'studio_lead',
      displayName: '林社长 (管理员)',
      email: 'admin@studio.local',
      roles: ['studio-admin', 'member'],
    },
    member_alice: {
      sub: 'dev-oidc-alice-002',
      username: 'alice',
      displayName: '陈晓 (设计组)',
      email: 'alice@studio.local',
      roles: ['member', 'designer'],
    },
    member_bob: {
      sub: 'dev-oidc-bob-003',
      username: 'bob',
      displayName: '周宇 (开发组)',
      email: 'bob@studio.local',
      roles: ['member', 'developer'],
    },
  };

  const chosen = body.preset ? presets[body.preset] : null;
  const sub = chosen?.sub ?? `dev-oidc-${body.username ?? 'user'}`;
  const username = chosen?.username ?? body.username ?? 'dev_member';
  const displayName = chosen?.displayName ?? body.displayName ?? username;
  const email = chosen?.email ?? body.email ?? `${username}@studio.local`;
  const oidcRoles = chosen?.roles ?? body.oidcRoles ?? ['member'];

  const db = c.get('db');
  const oidcCfg = await getEffectiveOidcConfig(db, c.env);
  const existing = (
    await db.select().from(users).where(eq(users.oidcSub, sub)).limit(1)
  )[0];

  const manualRoleOverride: ManualRoleOverride =
    existing?.manualRoleOverride === 'admin' || existing?.manualRoleOverride === 'member'
      ? existing.manualRoleOverride
      : null;

  const { oidcIsAdmin, isAdmin } = resolveEffectiveAdminStatus({
    oidcRoles,
    email,
    manualRoleOverride,
    adminRolesCsv: oidcCfg.adminRoles,
    initialAdminEmailsCsv: c.env.INITIAL_ADMIN_EMAILS,
  });

  const now = Date.now();
  let userRow: typeof users.$inferSelect;

  if (existing) {
    if (!existing.isActive) {
      return c.json({ error: '该账号已被管理员停用' }, 403);
    }
    await db
      .update(users)
      .set({
        username,
        displayName,
        email,
        oidcRolesJson: JSON.stringify(oidcRoles),
        oidcIsAdmin,
        isAdmin,
        lastLoginAt: now,
      })
      .where(eq(users.id, existing.id));
    userRow = (await db.select().from(users).where(eq(users.id, existing.id)).limit(1))[0]!;
  } else {
    const id = crypto.randomUUID();
    await db.insert(users).values({
      id,
      oidcSub: sub,
      username,
      displayName,
      email,
      avatarUrl: null,
      passwordHash: null,
      mustChangeCredentials: false,
      oidcRolesJson: JSON.stringify(oidcRoles),
      oidcIsAdmin,
      manualRoleOverride: null,
      isAdmin,
      isActive: true,
      createdAt: now,
      lastLoginAt: now,
    });
    userRow = (await db.select().from(users).where(eq(users.id, id)).limit(1))[0]!;
  }

  await createSessionForUser(c, db, userRow.id);
  await writeAuditLog(db, {
    actorId: userRow.id,
    entityType: 'user',
    entityId: userRow.id,
    action: 'dev_login',
    detail: { username, isAdmin },
  });

  return c.json({ user: mapUserRowToAuthUser(userRow) });
});

authRoutes.post('/logout', async (c) => {
  const db = c.get('db');
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (rawToken) {
    const sessionHash = await sha256Hex(rawToken);
    await db.delete(sessions).where(eq(sessions.id, sessionHash));
  }
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});
