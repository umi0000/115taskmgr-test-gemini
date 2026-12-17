import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  getEffectiveOidcConfig,
  getSystemSettings,
  saveOidcConfig,
  updateSystemSettings,
  writeAuditLog,
} from '../db/client';
import { fetchOidcDiscovery } from '../lib/oidc';
import { requireAdmin, requireAuth } from '../middleware/auth';
import type { HonoEnv } from '../types';
import type { AdminOidcConfigView } from '@shared/types';

export const settingsRoutes = new Hono<HonoEnv>();

settingsRoutes.get('/', requireAuth, async (c) => {
  const settings = await getSystemSettings(c.get('db'));
  return c.json({ settings });
});

const updateSettingsSchema = z.object({
  studio_name: z.string().trim().min(1).max(80).optional(),
  studio_announcement: z.string().max(1000).optional(),
  default_require_review: z.boolean().optional(),
  default_require_claim_approval: z.boolean().optional(),
  show_member_subsidy_publicly: z.boolean().optional(),
});

settingsRoutes.put('/', requireAdmin, zValidator('json', updateSettingsSchema), async (c) => {
  const db = c.get('db');
  const admin = c.get('user')!;
  const patch = c.req.valid('json');

  const updated = await updateSystemSettings(db, patch, admin.id);

  await writeAuditLog(db, {
    actorId: admin.id,
    entityType: 'system_settings',
    entityId: 'global',
    action: 'update_settings',
    detail: patch as Record<string, unknown>,
  });

  return c.json({ settings: updated });
});

// 管理员获取 Keycloak OIDC 配置（Client Secret 脱敏）
settingsRoutes.get('/oidc', requireAdmin, async (c) => {
  const db = c.get('db');
  const cfg = await getEffectiveOidcConfig(db, c.env);

  const view: AdminOidcConfigView = {
    enabled: cfg.enabled,
    buttonText: cfg.buttonText,
    issuerUrl: cfg.issuerUrl,
    clientId: cfg.clientId,
    hasClientSecret: Boolean(cfg.clientSecret),
    redirectUri: cfg.redirectUri,
    scopes: cfg.scopes,
    adminRoles: cfg.adminRoles,
  };
  return c.json({ oidc: view });
});

const updateOidcSchema = z.object({
  enabled: z.boolean(),
  buttonText: z.string().trim().min(1).max(60).optional(),
  issuerUrl: z.string().trim().max(300).default(''),
  clientId: z.string().trim().max(150).default(''),
  newClientSecret: z.string().max(300).optional(),
  clearClientSecret: z.boolean().optional(),
  redirectUri: z.string().trim().max(300).optional(),
  scopes: z.string().trim().max(200).optional(),
  adminRoles: z.string().trim().max(200).optional(),
});

// 管理员在网页端直接保存 Keycloak OIDC 配置
settingsRoutes.put('/oidc', requireAdmin, zValidator('json', updateOidcSchema), async (c) => {
  const db = c.get('db');
  const admin = c.get('user')!;
  const input = c.req.valid('json');

  if (input.enabled) {
    if (!input.issuerUrl || !input.clientId) {
      return c.json(
        { error: '启用 Keycloak SSO 时，Issuer URL 和 Client ID 不能为空' },
        400
      );
    }
    try {
      const parsedUrl = new URL(input.issuerUrl);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return c.json({ error: 'Issuer URL 必须以 https:// 或 http:// 开头' }, 400);
      }
    } catch {
      return c.json({ error: 'Keycloak Issuer URL 格式不正确' }, 400);
    }
  }

  const saved = await saveOidcConfig(db, c.env, input, admin.id);

  await writeAuditLog(db, {
    actorId: admin.id,
    entityType: 'system_settings',
    entityId: 'oidc_config',
    action: 'update_oidc_config',
    detail: {
      enabled: saved.enabled,
      issuerUrl: saved.issuerUrl,
      clientId: saved.clientId,
      hasClientSecret: Boolean(saved.clientSecret),
      adminRoles: saved.adminRoles,
    },
  });

  const view: AdminOidcConfigView = {
    enabled: saved.enabled,
    buttonText: saved.buttonText,
    issuerUrl: saved.issuerUrl,
    clientId: saved.clientId,
    hasClientSecret: Boolean(saved.clientSecret),
    redirectUri: saved.redirectUri,
    scopes: saved.scopes,
    adminRoles: saved.adminRoles,
  };
  return c.json({ oidc: view });
});

const testOidcSchema = z.object({
  issuerUrl: z.string().trim().url('请输入合法的 Keycloak Realm URL'),
});

// 管理员在网页上一键测试 Keycloak OIDC Discovery 连通性
settingsRoutes.post(
  '/oidc/test',
  requireAdmin,
  zValidator('json', testOidcSchema),
  async (c) => {
    const { issuerUrl } = c.req.valid('json');
    try {
      const doc = await fetchOidcDiscovery(issuerUrl);
      return c.json({
        ok: true,
        issuer: doc.issuer,
        authorizationEndpoint: doc.authorization_endpoint,
      });
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof Error
              ? err.message
              : '无法连接该 Keycloak Realm，请检查 URL 是否可达',
        },
        400
      );
    }
  }
);
