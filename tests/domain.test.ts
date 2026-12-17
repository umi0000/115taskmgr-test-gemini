import { describe, expect, it } from 'vitest';
import {
  centsToYuanString,
  computeEffectiveSubsidyCents,
  formatCurrency,
  yuanInputToCents,
} from '@shared/subsidy';
import {
  extractKeycloakRoles,
  resolveEffectiveAdminStatus,
  signTransactionPayload,
  verifyTransactionPayload,
} from '@server/lib/oidc';
import { hashPassword, verifyPassword } from '@server/lib/password';

describe('Double-layer Subsidy Calculation & Currency Formatting', () => {
  it('computes addon mode with positive bonus, zero, and deduction floored at 0', () => {
    expect(computeEffectiveSubsidyCents(10000, 5000, 'addon')).toBe(15000);
    expect(computeEffectiveSubsidyCents(10000, 0, 'addon')).toBe(10000);
    expect(computeEffectiveSubsidyCents(10000, -3000, 'addon')).toBe(7000);
    expect(computeEffectiveSubsidyCents(10000, -25000, 'addon')).toBe(0);
  });

  it('computes override mode ignoring task base subsidy', () => {
    expect(computeEffectiveSubsidyCents(10000, 28000, 'override')).toBe(28000);
    expect(computeEffectiveSubsidyCents(10000, 0, 'override')).toBe(0);
  });

  it('converts between Yuan strings and integer cents accurately', () => {
    expect(yuanInputToCents('150')).toBe(15000);
    expect(yuanInputToCents('150.5')).toBe(15050);
    expect(yuanInputToCents('150.08')).toBe(15008);
    expect(yuanInputToCents('-25.50', true)).toBe(-2550);
    expect(() => yuanInputToCents('-10', false)).toThrow();
    expect(() => yuanInputToCents('12.345')).toThrow();

    expect(centsToYuanString(15008)).toBe('150.08');
    expect(formatCurrency(15000)).toBe('¥150.00');
    expect(formatCurrency(-2500)).toBe('-¥25.00');
  });
});

describe('Keycloak OIDC Role Extraction & Hybrid Admin Resolution', () => {
  it('extracts roles from realm_access, client resource_access, and group paths', () => {
    const idTokenClaims = {
      realm_access: { roles: ['member'] },
      groups: ['/studio-admin', '/design-team'],
    };
    const accessTokenClaims = {
      resource_access: {
        'studio-task-panel': { roles: ['task-reviewer'] },
      },
    };

    const roles = extractKeycloakRoles(
      [idTokenClaims, accessTokenClaims],
      'studio-task-panel'
    );
    expect(roles).toContain('member');
    expect(roles).toContain('studio-admin');
    expect(roles).toContain('design-team');
    expect(roles).toContain('task-reviewer');
  });

  it('resolves hybrid admin status combining Keycloak roles, initial emails, and manual overrides', () => {
    // 1. OIDC role match
    expect(
      resolveEffectiveAdminStatus({
        oidcRoles: ['member', 'studio-admin'],
        email: 'user@studio.org',
        manualRoleOverride: null,
        adminRolesCsv: 'admin,studio-admin',
      })
    ).toEqual({ oidcIsAdmin: true, isAdmin: true });

    // 2. Manual demotion overrides OIDC admin role
    expect(
      resolveEffectiveAdminStatus({
        oidcRoles: ['studio-admin'],
        email: 'user@studio.org',
        manualRoleOverride: 'member',
        adminRolesCsv: 'admin,studio-admin',
      })
    ).toEqual({ oidcIsAdmin: true, isAdmin: false });

    // 3. Manual promotion elevates regular OIDC member to admin
    expect(
      resolveEffectiveAdminStatus({
        oidcRoles: ['member'],
        email: 'designer@studio.org',
        manualRoleOverride: 'admin',
        adminRolesCsv: 'admin,studio-admin',
      })
    ).toEqual({ oidcIsAdmin: false, isAdmin: true });

    // 4. Initial admin email fallback
    expect(
      resolveEffectiveAdminStatus({
        oidcRoles: [],
        email: 'founder@studio.org',
        manualRoleOverride: null,
        adminRolesCsv: 'admin',
        initialAdminEmailsCsv: 'founder@studio.org',
      })
    ).toEqual({ oidcIsAdmin: true, isAdmin: true });
  });

  it('signs and verifies OIDC PKCE transaction cookies and rejects tampering', async () => {
    const secret = 'unit-test-hmac-secret-key-123456';
    const token = await signTransactionPayload(
      {
        state: 'st_123',
        codeVerifier: 'cv_456',
        nonce: 'nc_789',
        returnTo: '/workspace',
        exp: Date.now() + 60_000,
      },
      secret
    );

    const verified = await verifyTransactionPayload(token, secret);
    expect(verified?.state).toBe('st_123');
    expect(verified?.codeVerifier).toBe('cv_456');

    const wrongSecret = await verifyTransactionPayload(token, 'wrong-secret');
    expect(wrongSecret).toBeNull();
  });

  it('hashes and verifies passwords with Web Crypto PBKDF2-SHA256', async () => {
    const hash = await hashPassword('admin');
    expect(hash.startsWith('pbkdf2_sha256$100000$')).toBe(true);
    expect(await verifyPassword('admin', hash)).toBe(true);
    expect(await verifyPassword('wrong-pass', hash)).toBe(false);
    expect(await verifyPassword('admin', null)).toBe(false);
  });
});
