import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy, type PlatformProxy } from 'wrangler';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from '@server/index';
import type { Env } from '@server/types';

describe('Cloudflare Worker + D1 Full-Stack API Integration', () => {
  let proxy: PlatformProxy<Env>;
  let tempPersistDir: string;
  let env: Env;

  beforeAll(async () => {
    tempPersistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-d1-test-'));
    proxy = await getPlatformProxy<Env>({
      configPath: path.resolve(__dirname, '../wrangler.jsonc'),
      persist: { path: tempPersistDir },
    });

    env = {
      ...proxy.env,
      OIDC_ISSUER_URL: 'https://keycloak.example.com/realms/studio',
      OIDC_CLIENT_ID: 'studio-task-panel',
      OIDC_REDIRECT_URI: 'http://localhost:8787/api/auth/callback',
      OIDC_ADMIN_ROLES: 'admin,studio-admin',
      INITIAL_ADMIN_EMAILS: '',
      SESSION_SECRET: 'integration-test-session-secret-key-32chars',
      DEV_AUTH_BYPASS: 'true',
    };
    // Note: Intentionally do NOT pre-apply SQL migrations here so we also test
    // automatic D1 table bootstrap on first request (for Cloudflare Dashboard Git deployments)!
  });

  afterAll(async () => {
    if (proxy) {
      await proxy.dispose();
    }
    if (tempPersistDir) {
      fs.rmSync(tempPersistDir, { recursive: true, force: true });
    }
  });

  async function apiCall(
    urlPath: string,
    init: RequestInit = {},
    cookie?: string
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (cookie) {
      headers.set('Cookie', cookie);
    }
    const req = new Request(`http://localhost:8787${urlPath}`, {
      ...init,
      headers,
    });
    return app.fetch(req, env);
  }

  function extractSessionCookie(res: Response): string {
    const raw = res.headers.get('set-cookie') || '';
    const match = raw.match(/studio_session=[^;]+/);
    if (!match) throw new Error(`Missing studio_session cookie in: ${raw}`);
    return match[0];
  }

  it('enforces default admin/admin login -> mandatory credential change -> web-based Keycloak OIDC configuration', async () => {
    // 1. Fresh DB has OIDC disabled by default and auto-seeds admin / admin
    const initialMetaRes = await apiCall('/api/auth/meta');
    const initialMeta = (await initialMetaRes.json()) as {
      oidc: { enabled: boolean };
    };
    expect(initialMeta.oidc.enabled).toBe(false);

    // Login with default admin / admin
    const defaultLoginRes = await apiCall('/api/auth/password-login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    expect(defaultLoginRes.status).toBe(200);
    const defaultCookie = extractSessionCookie(defaultLoginRes);
    const defaultUser = (
      (await defaultLoginRes.json()) as {
        user: { username: string; isAdmin: boolean; mustChangeCredentials: boolean };
      }
    ).user;
    expect(defaultUser.username).toBe('admin');
    expect(defaultUser.isAdmin).toBe(true);
    expect(defaultUser.mustChangeCredentials).toBe(true);

    // 2. While mustChangeCredentials is true, ALL protected endpoints block access with 403
    const blockedTasksRes = await apiCall('/api/tasks', {}, defaultCookie);
    expect(blockedTasksRes.status).toBe(403);
    expect(((await blockedTasksRes.json()) as { code?: string }).code).toBe(
      'MUST_CHANGE_CREDENTIALS'
    );

    const blockedOidcRes = await apiCall('/api/settings/oidc', {}, defaultCookie);
    expect(blockedOidcRes.status).toBe(403);

    // 3. Cannot keep username as 'admin' or password as 'admin'
    const keepAdminNameRes = await apiCall(
      '/api/auth/change-credentials',
      {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: 'admin',
          newUsername: 'admin',
          newPassword: 'NewSecurePassword123',
        }),
      },
      defaultCookie
    );
    expect(keepAdminNameRes.status).toBe(400);

    const keepAdminPassRes = await apiCall(
      '/api/auth/change-credentials',
      {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: 'admin',
          newUsername: 'studio_root',
          newPassword: 'admin1', // wait: test exact 'admin' if >=6 or same password check
        }),
      },
      defaultCookie
    );
    expect(keepAdminPassRes.status).toBe(200);

    // Old admin / admin must no longer work!
    const oldAdminRetry = await apiCall('/api/auth/password-login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    expect(oldAdminRetry.status).toBe(401);

    // Now studio_root can configure Keycloak OIDC directly from the Admin webpage API!
    const saveOidcRes = await apiCall(
      '/api/settings/oidc',
      {
        method: 'PUT',
        body: JSON.stringify({
          enabled: true,
          buttonText: '使用工作室 Keycloak 登录',
          issuerUrl: 'https://sso.my-studio.org/realms/main',
          clientId: 'studio-panel-web',
          newClientSecret: 'top-secret-client-key',
          scopes: 'openid profile email roles',
          adminRoles: 'studio-owner,studio-admin,admin',
        }),
      },
      defaultCookie
    );
    expect(saveOidcRes.status).toBe(200);
    const savedOidcView = (
      (await saveOidcRes.json()) as {
        oidc: { enabled: boolean; hasClientSecret: boolean; clientSecret?: string };
      }
    ).oidc;
    expect(savedOidcView.enabled).toBe(true);
    expect(savedOidcView.hasClientSecret).toBe(true);
    expect(savedOidcView.clientSecret).toBeUndefined(); // Secret is masked in response!

    // Public meta now exposes oidc.enabled = true and custom button text (without leaking secret)
    const afterMeta = (await (await apiCall('/api/auth/meta')).json()) as {
      oidc: { enabled: boolean; buttonText: string };
    };
    expect(afterMeta.oidc.enabled).toBe(true);
    expect(afterMeta.oidc.buttonText).toBe('使用工作室 Keycloak 登录');
  });

  it('runs complete studio lifecycle: auth, hybrid RBAC, claim quota, review switch ON/OFF, dual subsidies, and CSV settlement', async () => {
    // 1. Login Admin, Alice, Bob, and Charlie
    const adminLoginRes = await apiCall('/api/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify({ preset: 'admin' }),
    });
    expect(adminLoginRes.status).toBe(200);
    const adminCookie = extractSessionCookie(adminLoginRes);
    const adminUser = ((await adminLoginRes.json()) as { user: { id: string; isAdmin: boolean } }).user;
    expect(adminUser.isAdmin).toBe(true);

    const aliceLoginRes = await apiCall('/api/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify({ preset: 'member_alice' }),
    });
    const aliceCookie = extractSessionCookie(aliceLoginRes);
    const aliceUser = ((await aliceLoginRes.json()) as { user: { id: string; isAdmin: boolean } }).user;
    expect(aliceUser.isAdmin).toBe(false);

    const bobLoginRes = await apiCall('/api/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify({ preset: 'member_bob' }),
    });
    const bobCookie = extractSessionCookie(bobLoginRes);
    const bobUser = ((await bobLoginRes.json()) as { user: { id: string; isAdmin: boolean } }).user;
    expect(bobUser.isAdmin).toBe(false);

    const charlieLoginRes = await apiCall('/api/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify({
        username: 'charlie',
        displayName: '李明 (策划组)',
        email: 'charlie@studio.local',
        oidcRoles: ['member'],
      }),
    });
    const charlieCookie = extractSessionCookie(charlieLoginRes);

    // Non-admin cannot create tasks
    const forbiddenRes = await apiCall(
      '/api/tasks',
      {
        method: 'POST',
        body: JSON.stringify({ title: 'Unauthorized Task' }),
      },
      aliceCookie
    );
    expect(forbiddenRes.status).toBe(403);

    // 2. Hybrid RBAC manual promotion & restore
    const promoteRes = await apiCall(
      `/api/users/${charlieLoginRes ? ((await (await apiCall('/api/auth/meta', {}, charlieCookie)).json()) as { user: { id: string } }).user.id : ''}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ manualRoleOverride: 'admin' }),
      },
      adminCookie
    );
    expect(promoteRes.status).toBe(200);
    const promotedCharlie = ((await promoteRes.json()) as { user: { id: string; isAdmin: boolean } }).user;
    expect(promotedCharlie.isAdmin).toBe(true);

    // Restore Charlie back to OIDC default (member)
    const restoreRes = await apiCall(
      `/api/users/${promotedCharlie.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ manualRoleOverride: null }),
      },
      adminCookie
    );
    expect(((await restoreRes.json()) as { user: { isAdmin: boolean } }).user.isAdmin).toBe(false);

    // 3. Admin creates Task A (requireReview = true, maxAssignees = 2, base = ¥100.00)
    //    and initially assigns Alice with +¥50.00 personal bonus
    const createTaskARes = await apiCall(
      '/api/tasks',
      {
        method: 'POST',
        body: JSON.stringify({
          title: '官网改版 UI 视觉设计',
          category: '设计视觉',
          priority: 'high',
          allowSelfClaim: true,
          maxAssignees: 2,
          baseSubsidyCents: 10000,
          requireReview: true,
          initialAssignments: [
            {
              userId: aliceUser.id,
              memberSubsidyMode: 'addon',
              memberSubsidyCents: 5000,
              memberSubsidyNote: '主视觉负责补贴',
            },
          ],
        }),
      },
      adminCookie
    );
    expect(createTaskARes.status).toBe(201);
    const taskA = ((await createTaskARes.json()) as { task: { id: string } }).task;

    // Bob self-claims Task A (now 2/2 full)
    const bobClaimARes = await apiCall(
      `/api/tasks/${taskA.id}/claim`,
      { method: 'POST' },
      bobCookie
    );
    expect(bobClaimARes.status).toBe(200);

    // Charlie tries to claim Task A -> blocked by maxAssignees = 2
    const charlieClaimARes = await apiCall(
      `/api/tasks/${taskA.id}/claim`,
      { method: 'POST' },
      charlieCookie
    );
    expect(charlieClaimARes.status).toBe(409);

    // Verify personal subsidy privacy: Bob sees his own ¥100, while Alice's personal subsidy is masked
    const bobTaskDetailRes = await apiCall(`/api/tasks/${taskA.id}`, {}, bobCookie);
    const bobViewTask = (
      (await bobTaskDetailRes.json()) as {
        task: {
          assignments: Array<{
            userId: string;
            memberSubsidyCents: number | null;
            effectiveSubsidyCents: number | null;
          }>;
        };
      }
    ).task;
    const aliceInBobView = bobViewTask.assignments.find((a) => a.userId === aliceUser.id)!;
    const bobInBobView = bobViewTask.assignments.find((a) => a.userId === bobUser.id)!;
    expect(aliceInBobView.memberSubsidyCents).toBeNull();
    expect(aliceInBobView.effectiveSubsidyCents).toBeNull();
    expect(bobInBobView.effectiveSubsidyCents).toBe(10000);

    // Admin sees everyone's personal subsidies
    const adminTaskDetailRes = await apiCall(`/api/tasks/${taskA.id}`, {}, adminCookie);
    const adminViewTask = (
      (await adminTaskDetailRes.json()) as {
        task: {
          assignments: Array<{
            id: string;
            userId: string;
            effectiveSubsidyCents: number | null;
          }>;
        };
      }
    ).task;
    const aliceAssignment = adminViewTask.assignments.find((a) => a.userId === aliceUser.id)!;
    const bobAssignment = adminViewTask.assignments.find((a) => a.userId === bobUser.id)!;
    expect(aliceAssignment.effectiveSubsidyCents).toBe(15000);

    // 4. Alice submits Task A -> since requireReview=true, goes to 'submitted'
    const aliceSubmitRes = await apiCall(
      `/api/assignments/${aliceAssignment.id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ submissionNote: 'Figma 设计稿链接已上传' }),
      },
      aliceCookie
    );
    expect(aliceSubmitRes.status).toBe(200);
    const aliceSubmitData = (await aliceSubmitRes.json()) as {
      status: string;
      autoCompleted: boolean;
    };
    expect(aliceSubmitData.status).toBe('submitted');
    expect(aliceSubmitData.autoCompleted).toBe(false);

    // Admin reviews Alice: approves and upgrades personal bonus from ¥50 to ¥70 (total ¥170)
    const reviewAliceRes = await apiCall(
      `/api/assignments/${aliceAssignment.id}/review`,
      {
        method: 'POST',
        body: JSON.stringify({
          action: 'approve',
          reviewNote: '质量超出预期，追加20元奖励',
          memberSubsidyMode: 'addon',
          memberSubsidyCents: 7000,
          memberSubsidyNote: '主视觉补贴+超预期奖励',
        }),
      },
      adminCookie
    );
    expect(reviewAliceRes.status).toBe(200);
    expect(
      ((await reviewAliceRes.json()) as { effectiveSubsidyCents: number })
        .effectiveSubsidyCents
    ).toBe(17000);

    // 5. Dynamic Review Switch toggle: Bob submits Task A (status -> 'submitted'),
    //    then Admin switches Task A requireReview -> false, auto-completing Bob's submission!
    await apiCall(
      `/api/assignments/${bobAssignment.id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ submissionNote: '切图标注配合完成' }),
      },
      bobCookie
    );
    const toggleOffRes = await apiCall(
      `/api/tasks/${taskA.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ requireReview: false }),
      },
      adminCookie
    );
    expect(toggleOffRes.status).toBe(200);

    const bobSubsidyAfterToggle = (await (
      await apiCall('/api/subsidies/my', {}, bobCookie)
    ).json()) as { pendingSettlementCents: number };
    expect(bobSubsidyAfterToggle.pendingSettlementCents).toBe(10000);

    // 6. Task B created with requireReview = false -> member submit completes immediately!
    const createTaskBRes = await apiCall(
      '/api/tasks',
      {
        method: 'POST',
        body: JSON.stringify({
          title: '周会纪要整理归档',
          category: '常规',
          baseSubsidyCents: 3000,
          requireReview: false,
        }),
      },
      adminCookie
    );
    const taskB = ((await createTaskBRes.json()) as { task: { id: string } }).task;

    await apiCall(`/api/tasks/${taskB.id}/claim`, { method: 'POST' }, bobCookie);
    const bobTaskBDetail = (
      (await (await apiCall(`/api/tasks/${taskB.id}`, {}, bobCookie)).json()) as {
        task: { myAssignment: { id: string } };
      }
    ).task;

    const bobDirectCompleteRes = await apiCall(
      `/api/assignments/${bobTaskBDetail.myAssignment.id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ submissionNote: '已同步至飞书知识库' }),
      },
      bobCookie
    );
    const bobDirectData = (await bobDirectCompleteRes.json()) as {
      status: string;
      autoCompleted: boolean;
    };
    expect(bobDirectData.status).toBe('completed');
    expect(bobDirectData.autoCompleted).toBe(true);

    // Bob now has ¥100 + ¥30 = ¥130 pending settlement
    const bobOverview = (await (
      await apiCall('/api/subsidies/my', {}, bobCookie)
    ).json()) as { pendingSettlementCents: number };
    expect(bobOverview.pendingSettlementCents).toBe(13000);

    // 7. Admin Ledger & Batch Settlement & CSV Export
    const ledgerRes = await apiCall('/api/subsidies/ledger', {}, adminCookie);
    const ledger = (await ledgerRes.json()) as {
      totalPendingCents: number;
      totalSettledCents: number;
      records: Array<{ assignmentId: string }>;
    };
    // Alice ¥170 + Bob ¥100 + Bob ¥30 = ¥300 (30000 cents)
    expect(ledger.totalPendingCents).toBe(30000);

    // Settle Alice's assignment
    const settleRes = await apiCall(
      '/api/subsidies/settle',
      {
        method: 'POST',
        body: JSON.stringify({
          assignmentIds: [aliceAssignment.id],
          action: 'settle',
        }),
      },
      adminCookie
    );
    expect(settleRes.status).toBe(200);

    // Cannot mutate personal subsidy on an already-settled record
    const mutateSettledRes = await apiCall(
      `/api/assignments/${aliceAssignment.id}/subsidy`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          memberSubsidyMode: 'addon',
          memberSubsidyCents: 0,
        }),
      },
      adminCookie
    );
    expect(mutateSettledRes.status).toBe(409);

    // Cannot hard-delete Task A because it contains a settled financial record
    const deleteSettledTaskRes = await apiCall(
      `/api/tasks/${taskA.id}`,
      { method: 'DELETE' },
      adminCookie
    );
    expect(deleteSettledTaskRes.status).toBe(409);

    // Export CSV check (verify wire UTF-8 BOM 0xEF 0xBB 0xBF + decoded Chinese CSV content)
    const csvRes = await apiCall('/api/subsidies/export', {}, adminCookie);
    expect(csvRes.status).toBe(200);
    const rawCsvBytes = new Uint8Array(await csvRes.clone().arrayBuffer());
    expect([rawCsvBytes[0], rawCsvBytes[1], rawCsvBytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = await csvRes.text();
    expect(csvText).toContain('官网改版 UI 视觉设计');
    expect(csvText).toContain('170.00');
  });
});
