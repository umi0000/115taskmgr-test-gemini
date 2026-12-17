import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { sessions, users } from '../db/schema';
import { getEffectiveOidcConfig, writeAuditLog } from '../db/client';
import { resolveEffectiveAdminStatus } from '../lib/oidc';
import { hashPassword } from '../lib/password';
import { mapUserRowToAuthUser, requireAdmin } from '../middleware/auth';
import type { HonoEnv } from '../types';
import type { ManualRoleOverride } from '@shared/types';

export const usersRoutes = new Hono<HonoEnv>();

// 1. 管理员查看全部成员与角色同步状态
usersRoutes.get('/', requireAdmin, async (c) => {
  const db = c.get('db');
  const rows = await db.select().from(users).orderBy(desc(users.lastLoginAt));
  return c.json({
    users: rows.map(mapUserRowToAuthUser),
  });
});

// 2. 供管理员指派任务时选择活跃成员的精简目录
usersRoutes.get('/directory', requireAdmin, async (c) => {
  const db = c.get('db');
  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      email: users.email,
      isAdmin: users.isAdmin,
    })
    .from(users)
    .where(eq(users.isActive, true))
    .orderBy(asc(users.displayName));

  return c.json({ members: rows });
});

const createLocalUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2, '账号名至少 2 位')
    .max(40)
    .regex(/^[a-zA-Z0-9_.-]+$/, '账号名仅支持字母、数字、下划线、点或短横线'),
  displayName: z.string().trim().min(1, '姓名不能为空').max(60),
  email: z.string().trim().email('邮箱格式无效').optional().or(z.literal('')),
  password: z.string().min(6, '初始密码至少 6 位').max(128),
  isAdmin: z.boolean().default(false),
  mustChangeCredentials: z.boolean().default(true),
});

// 3. 管理员新增本地账号密码成员（适用于未接入或混合使用 Keycloak 的场景）
usersRoutes.post('/', requireAdmin, zValidator('json', createLocalUserSchema), async (c) => {
  const db = c.get('db');
  const admin = c.get('user')!;
  const input = c.req.valid('json');

  const clash = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.username}) = lower(${input.username})`)
    .limit(1);

  if (clash.length > 0) {
    return c.json({ error: `账号名 "${input.username}" 已存在` }, 409);
  }

  const now = Date.now();
  const id = crypto.randomUUID();
  const pwHash = await hashPassword(input.password);
  const manualOverride: ManualRoleOverride = input.isAdmin ? 'admin' : 'member';

  await db.insert(users).values({
    id,
    oidcSub: `local:${id}`,
    username: input.username,
    displayName: input.displayName,
    email: input.email ? input.email : null,
    avatarUrl: null,
    passwordHash: pwHash,
    mustChangeCredentials: input.mustChangeCredentials,
    oidcRolesJson: '[]',
    oidcIsAdmin: false,
    manualRoleOverride: manualOverride,
    isAdmin: input.isAdmin,
    isActive: true,
    createdAt: now,
    lastLoginAt: now,
  });

  await writeAuditLog(db, {
    actorId: admin.id,
    entityType: 'user',
    entityId: id,
    action: 'create_local_user',
    detail: { username: input.username, isAdmin: input.isAdmin },
  });

  const created = (await db.select().from(users).where(eq(users.id, id)).limit(1))[0]!;
  return c.json({ user: mapUserRowToAuthUser(created) }, 201);
});

const updateUserSchema = z.object({
  manualRoleOverride: z.enum(['admin', 'member']).nullable().optional(),
  isActive: z.boolean().optional(),
  displayName: z.string().trim().min(1).max(60).optional(),
  resetPassword: z.string().min(6).max(128).optional(),
  mustChangeCredentials: z.boolean().optional(),
});

// 4. 管理员调整成员权限、重置密码或停用成员
usersRoutes.patch('/:id', requireAdmin, zValidator('json', updateUserSchema), async (c) => {
  const db = c.get('db');
  const admin = c.get('user')!;
  const targetId = c.req.param('id');
  const patch = c.req.valid('json');

  const existing = (await db.select().from(users).where(eq(users.id, targetId)).limit(1))[0];
  if (!existing) {
    return c.json({ error: '用户不存在' }, 404);
  }

  let oidcRoles: string[] = [];
  try {
    const parsed = JSON.parse(existing.oidcRolesJson);
    if (Array.isArray(parsed)) oidcRoles = parsed;
  } catch {
    oidcRoles = [];
  }

  const nextOverride: ManualRoleOverride =
    patch.manualRoleOverride !== undefined
      ? patch.manualRoleOverride
      : (existing.manualRoleOverride as ManualRoleOverride);

  const oidcCfg = await getEffectiveOidcConfig(db, c.env);
  const { oidcIsAdmin, isAdmin } = resolveEffectiveAdminStatus({
    oidcRoles,
    email: existing.email,
    manualRoleOverride: nextOverride,
    adminRolesCsv: oidcCfg.adminRoles,
    initialAdminEmailsCsv: c.env.INITIAL_ADMIN_EMAILS,
  });

  const nextActive = patch.isActive !== undefined ? patch.isActive : existing.isActive;

  if (targetId === admin.id) {
    if (!isAdmin) {
      return c.json({ error: '不能取消您自己的管理员权限，以免锁死系统后台' }, 400);
    }
    if (!nextActive) {
      return c.json({ error: '不能停用您自己当前登录的账号' }, 400);
    }
  }

  const updateFields: Partial<typeof users.$inferInsert> = {
    manualRoleOverride: nextOverride,
    oidcIsAdmin,
    isAdmin,
    isActive: nextActive,
    displayName: patch.displayName ?? existing.displayName,
  };

  if (patch.resetPassword) {
    updateFields.passwordHash = await hashPassword(patch.resetPassword);
    updateFields.mustChangeCredentials = patch.mustChangeCredentials ?? true;
  } else if (patch.mustChangeCredentials !== undefined) {
    updateFields.mustChangeCredentials = patch.mustChangeCredentials;
  }

  await db.update(users).set(updateFields).where(eq(users.id, targetId));

  // 若停用成员，立即清理其全部活跃会话
  if (!nextActive) {
    await db.delete(sessions).where(eq(sessions.userId, targetId));
  }

  await writeAuditLog(db, {
    actorId: admin.id,
    entityType: 'user',
    entityId: targetId,
    action: 'update_user_role_or_status',
    detail: {
      manualRoleOverride: nextOverride,
      isAdmin,
      isActive: nextActive,
      passwordReset: Boolean(patch.resetPassword),
    },
  });

  const updated = (await db.select().from(users).where(eq(users.id, targetId)).limit(1))[0]!;
  return c.json({ user: mapUserRowToAuthUser(updated) });
});
