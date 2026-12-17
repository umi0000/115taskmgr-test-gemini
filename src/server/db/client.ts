import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import { eq, isNotNull } from 'drizzle-orm';
import * as schema from './schema';
import { hashPassword } from '../lib/password';
import { DEFAULT_SYSTEM_SETTINGS, type SystemSettingsShape } from '@shared/types';
import type { Env } from '../types';

export type AppDb = DrizzleD1Database<typeof schema>;

export interface StoredOidcConfig {
  enabled: boolean;
  buttonText: string;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
  adminRoles: string;
}

const DEFAULT_OIDC_CONFIG: StoredOidcConfig = {
  enabled: false,
  buttonText: '使用 Keycloak 统一身份认证 (SSO) 登录',
  issuerUrl: '',
  clientId: '',
  clientSecret: '',
  redirectUri: '',
  scopes: 'openid profile email roles',
  adminRoles: 'admin,studio-admin',
};

let schemaInitializedForDb = new WeakSet<D1Database>();

const AUTO_BOOTSTRAP_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    oidc_sub TEXT NOT NULL,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT,
    avatar_url TEXT,
    password_hash TEXT,
    must_change_credentials INTEGER NOT NULL DEFAULT 0,
    oidc_roles_json TEXT NOT NULL DEFAULT '[]',
    oidc_is_admin INTEGER NOT NULL DEFAULT 0,
    manual_role_override TEXT,
    is_admin INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    last_login_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_oidc_sub ON users (oidc_sub)`,
  `CREATE INDEX IF NOT EXISTS idx_users_username ON users (username)`,
  `CREATE INDEX IF NOT EXISTS idx_users_email ON users (email)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id)`,
  `CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '常规',
    priority TEXT NOT NULL DEFAULT 'medium',
    status TEXT NOT NULL DEFAULT 'open',
    allow_self_claim INTEGER NOT NULL DEFAULT 1,
    max_assignees INTEGER,
    base_subsidy_cents INTEGER NOT NULL DEFAULT 0,
    require_review INTEGER NOT NULL DEFAULT 1,
    require_claim_approval INTEGER NOT NULL DEFAULT 0,
    due_date INTEGER,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_status_created ON tasks (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_category ON tasks (category)`,
  `CREATE TABLE IF NOT EXISTS task_assignments (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assign_type TEXT NOT NULL,
    status TEXT NOT NULL,
    member_subsidy_mode TEXT NOT NULL DEFAULT 'addon',
    member_subsidy_cents INTEGER NOT NULL DEFAULT 0,
    member_subsidy_note TEXT NOT NULL DEFAULT '',
    effective_subsidy_cents INTEGER NOT NULL DEFAULT 0,
    submission_note TEXT NOT NULL DEFAULT '',
    review_note TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at INTEGER,
    settlement_status TEXT NOT NULL DEFAULT 'pending',
    settled_at INTEGER,
    settled_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    claimed_at INTEGER NOT NULL,
    completed_at INTEGER,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_assignments_task_user ON task_assignments (task_id, user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_assignments_user_status ON task_assignments (user_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_assignments_status ON task_assignments (status)`,
  `CREATE INDEX IF NOT EXISTS idx_assignments_settlement ON task_assignments (settlement_status, status)`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY NOT NULL,
    actor_id TEXT,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,
    detail_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs (entity_type, entity_id)`,
  `INSERT OR IGNORE INTO system_settings (key, value_json, updated_at) VALUES
    ('studio_name', '"工作室任务与补助中心"', 1740787200000),
    ('studio_announcement', '"欢迎来到工作室任务面板！可自主认领开放任务，完成后按规则自动核算任务基础补助与个人补助。"', 1740787200000),
    ('default_require_review', 'true', 1740787200000),
    ('default_require_claim_approval', 'false', 1740787200000),
    ('show_member_subsidy_publicly', 'false', 1740787200000)`,
];

/**
 * 自动建表、增量列升级并初始化默认管理员账号 (admin / admin，首次登录强制改账号密码)
 */
export async function ensureSchemaInitialized(d1: D1Database): Promise<void> {
  if (schemaInitializedForDb.has(d1)) return;

  await d1.batch(AUTO_BOOTSTRAP_SQL.map((sql) => d1.prepare(sql)));

  // 兼容已有旧版 users 表：自动补齐 password_hash 与 must_change_credentials 列
  const tableInfo = await d1.prepare('PRAGMA table_info(users)').all<{ name: string }>();
  const colNames = new Set((tableInfo.results ?? []).map((c) => c.name));

  if (!colNames.has('password_hash')) {
    await d1.prepare('ALTER TABLE users ADD COLUMN password_hash TEXT').run();
  }
  if (!colNames.has('must_change_credentials')) {
    await d1
      .prepare('ALTER TABLE users ADD COLUMN must_change_credentials INTEGER NOT NULL DEFAULT 0')
      .run();
  }
  await d1
    .prepare('CREATE INDEX IF NOT EXISTS idx_users_username ON users (username)')
    .run();

  // 检查是否已存在任何配置过密码的本地账号；若没有任何本地密码账号，则播种默认初始管理员 admin / admin
  const db = createDb(d1);
  const existingPasswordUsers = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(isNotNull(schema.users.passwordHash))
    .limit(1);

  if (existingPasswordUsers.length === 0) {
    const defaultHash = await hashPassword('admin');
    const now = Date.now();
    await d1
      .prepare(
        `INSERT OR IGNORE INTO users (
          id, oidc_sub, username, display_name, email, avatar_url,
          password_hash, must_change_credentials,
          oidc_roles_json, oidc_is_admin, manual_role_override,
          is_admin, is_active, created_at, last_login_at
        ) VALUES (?, 'local:initial-admin', 'admin', '初始管理员', NULL, NULL, ?, 1, '[]', 0, 'admin', 1, 1, ?, ?)`
      )
      .bind(crypto.randomUUID(), defaultHash, now, now)
      .run();
  }

  schemaInitializedForDb.add(d1);
}

export function createDb(d1: D1Database): AppDb {
  return drizzle(d1, { schema });
}

export async function getSystemSettings(db: AppDb): Promise<SystemSettingsShape> {
  const rows = await db.select().from(schema.systemSettings);
  const merged: SystemSettingsShape = { ...DEFAULT_SYSTEM_SETTINGS };

  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.valueJson);
      if (row.key === 'studio_name' && typeof parsed === 'string') {
        merged.studio_name = parsed;
      } else if (row.key === 'studio_announcement' && typeof parsed === 'string') {
        merged.studio_announcement = parsed;
      } else if (row.key === 'default_require_review' && typeof parsed === 'boolean') {
        merged.default_require_review = parsed;
      } else if (row.key === 'default_require_claim_approval' && typeof parsed === 'boolean') {
        merged.default_require_claim_approval = parsed;
      } else if (row.key === 'show_member_subsidy_publicly' && typeof parsed === 'boolean') {
        merged.show_member_subsidy_publicly = parsed;
      }
    } catch {
      // ignore malformed setting row
    }
  }
  return merged;
}

export async function updateSystemSettings(
  db: AppDb,
  partial: Partial<SystemSettingsShape>,
  actorId: string
): Promise<SystemSettingsShape> {
  const now = Date.now();
  const entries = Object.entries(partial) as Array<[keyof SystemSettingsShape, unknown]>;

  for (const [key, value] of entries) {
    if (value === undefined) continue;
    await db
      .insert(schema.systemSettings)
      .values({
        key,
        valueJson: JSON.stringify(value),
        updatedAt: now,
        updatedBy: actorId,
      })
      .onConflictDoUpdate({
        target: schema.systemSettings.key,
        set: {
          valueJson: JSON.stringify(value),
          updatedAt: now,
          updatedBy: actorId,
        },
      });
  }

  return getSystemSettings(db);
}

/**
 * 读取生效的 Keycloak OIDC 配置：优先采用管理员在网页端保存的数据库配置，环境变量作为初始回退
 */
export async function getEffectiveOidcConfig(
  db: AppDb,
  env: Env
): Promise<StoredOidcConfig> {
  const row = (
    await db
      .select()
      .from(schema.systemSettings)
      .where(eq(schema.systemSettings.key, 'oidc_config'))
      .limit(1)
  )[0];

  const envIssuer = (env.OIDC_ISSUER_URL || '').trim();
  const isRealEnvIssuer =
    Boolean(envIssuer) && !envIssuer.includes('keycloak.example.com');

  const envFallback: StoredOidcConfig = {
    enabled: isRealEnvIssuer && Boolean(env.OIDC_CLIENT_ID),
    buttonText: DEFAULT_OIDC_CONFIG.buttonText,
    issuerUrl: isRealEnvIssuer ? envIssuer : '',
    clientId: isRealEnvIssuer ? (env.OIDC_CLIENT_ID || '').trim() : '',
    clientSecret: isRealEnvIssuer ? (env.OIDC_CLIENT_SECRET || '').trim() : '',
    redirectUri: isRealEnvIssuer ? (env.OIDC_REDIRECT_URI || '').trim() : '',
    scopes: (env.OIDC_SCOPES || DEFAULT_OIDC_CONFIG.scopes).trim(),
    adminRoles: (env.OIDC_ADMIN_ROLES || DEFAULT_OIDC_CONFIG.adminRoles).trim(),
  };

  if (!row) {
    return envFallback;
  }

  try {
    const parsed = JSON.parse(row.valueJson) as Partial<StoredOidcConfig>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : envFallback.enabled,
      buttonText:
        typeof parsed.buttonText === 'string' && parsed.buttonText.trim()
          ? parsed.buttonText.trim()
          : DEFAULT_OIDC_CONFIG.buttonText,
      issuerUrl:
        typeof parsed.issuerUrl === 'string' ? parsed.issuerUrl.trim() : envFallback.issuerUrl,
      clientId:
        typeof parsed.clientId === 'string' ? parsed.clientId.trim() : envFallback.clientId,
      clientSecret:
        typeof parsed.clientSecret === 'string'
          ? parsed.clientSecret
          : envFallback.clientSecret,
      redirectUri:
        typeof parsed.redirectUri === 'string'
          ? parsed.redirectUri.trim()
          : envFallback.redirectUri,
      scopes:
        typeof parsed.scopes === 'string' && parsed.scopes.trim()
          ? parsed.scopes.trim()
          : DEFAULT_OIDC_CONFIG.scopes,
      adminRoles:
        typeof parsed.adminRoles === 'string' && parsed.adminRoles.trim()
          ? parsed.adminRoles.trim()
          : DEFAULT_OIDC_CONFIG.adminRoles,
    };
  } catch {
    return envFallback;
  }
}

export async function saveOidcConfig(
  db: AppDb,
  env: Env,
  input: {
    enabled: boolean;
    buttonText?: string;
    issuerUrl: string;
    clientId: string;
    newClientSecret?: string;
    clearClientSecret?: boolean;
    redirectUri?: string;
    scopes?: string;
    adminRoles?: string;
  },
  actorId: string
): Promise<StoredOidcConfig> {
  const current = await getEffectiveOidcConfig(db, env);

  let nextSecret = current.clientSecret;
  if (input.clearClientSecret) {
    nextSecret = '';
  } else if (input.newClientSecret !== undefined && input.newClientSecret !== '') {
    nextSecret = input.newClientSecret;
  }

  const next: StoredOidcConfig = {
    enabled: input.enabled,
    buttonText: (input.buttonText || current.buttonText || DEFAULT_OIDC_CONFIG.buttonText).trim(),
    issuerUrl: input.issuerUrl.trim().replace(/\/+$/, ''),
    clientId: input.clientId.trim(),
    clientSecret: nextSecret,
    redirectUri: (input.redirectUri ?? '').trim(),
    scopes: (input.scopes || DEFAULT_OIDC_CONFIG.scopes).trim(),
    adminRoles: (input.adminRoles || DEFAULT_OIDC_CONFIG.adminRoles).trim(),
  };

  const now = Date.now();
  await db
    .insert(schema.systemSettings)
    .values({
      key: 'oidc_config',
      valueJson: JSON.stringify(next),
      updatedAt: now,
      updatedBy: actorId,
    })
    .onConflictDoUpdate({
      target: schema.systemSettings.key,
      set: {
        valueJson: JSON.stringify(next),
        updatedAt: now,
        updatedBy: actorId,
      },
    });

  return next;
}

export async function writeAuditLog(
  db: AppDb,
  params: {
    actorId: string | null;
    entityType: string;
    entityId: string;
    action: string;
    detail?: Record<string, unknown>;
  }
): Promise<void> {
  await db.insert(schema.auditLogs).values({
    id: crypto.randomUUID(),
    actorId: params.actorId,
    entityType: params.entityType,
    entityId: params.entityId,
    action: params.action,
    detailJson: JSON.stringify(params.detail ?? {}),
    createdAt: Date.now(),
  });
}
