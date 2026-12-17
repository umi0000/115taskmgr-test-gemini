import type { ManualRoleOverride } from '@shared/types';

export interface OidcDiscoveryDoc {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

export interface OidcTransactionPayload {
  state: string;
  codeVerifier: string;
  nonce: string;
  returnTo: string;
  exp: number;
}

const discoveryCache = new Map<string, { doc: OidcDiscoveryDoc; expiresAt: number }>();
const jwksCache = new Map<string, { keys: JsonWebKey[]; expiresAt: number }>();

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function randomUrlSafeToken(byteLength = 32): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function createPkceChallenge(codeVerifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(codeVerifier));
  return base64UrlEncode(new Uint8Array(digest));
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const secretMaterial = secret || 'fallback-dev-only-hmac-secret-change-in-prod';
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secretMaterial),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signTransactionPayload(
  payload: OidcTransactionPayload,
  secret: string
): Promise<string> {
  const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
  return `${body}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function verifyTransactionPayload(
  token: string,
  secret: string
): Promise<OidcTransactionPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sigB64] = parts;
  const key = await importHmacKey(secret);
  const ok = await crypto.subtle.verify(
    'HMAC',
    key,
    base64UrlDecode(sigB64),
    encoder.encode(body)
  );
  if (!ok) return null;

  try {
    const parsed = JSON.parse(decoder.decode(base64UrlDecode(body))) as OidcTransactionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function fetchOidcDiscovery(issuerUrl: string): Promise<OidcDiscoveryDoc> {
  const cleanIssuer = issuerUrl.replace(/\/+$/, '');
  const cached = discoveryCache.get(cleanIssuer);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.doc;
  }

  const res = await fetch(`${cleanIssuer}/.well-known/openid-configuration`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`无法获取 Keycloak OIDC 配置 (${res.status}): ${cleanIssuer}`);
  }
  const doc = (await res.json()) as OidcDiscoveryDoc;
  discoveryCache.set(cleanIssuer, { doc, expiresAt: Date.now() + 5 * 60 * 1000 });
  return doc;
}

async function fetchJwks(jwksUri: string): Promise<JsonWebKey[]> {
  const cached = jwksCache.get(jwksUri);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.keys;
  }
  const res = await fetch(jwksUri, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    throw new Error(`无法拉取 Keycloak JWKS 公钥 (${res.status})`);
  }
  const data = (await res.json()) as { keys?: JsonWebKey[] };
  const keys = data.keys ?? [];
  jwksCache.set(jwksUri, { keys, expiresAt: Date.now() + 10 * 60 * 1000 });
  return keys;
}

export function decodeJwtPayloadUnsafe(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(decoder.decode(base64UrlDecode(parts[1]))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

interface JwkWithMeta extends JsonWebKey {
  kid?: string;
  alg?: string;
}

export async function verifyIdToken(params: {
  idToken: string;
  jwksUri: string;
  expectedIssuer: string;
  expectedClientId: string;
  expectedNonce: string;
}): Promise<Record<string, unknown>> {
  const parts = params.idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('无效的 ID Token 格式');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(decoder.decode(base64UrlDecode(headerB64))) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(decoder.decode(base64UrlDecode(payloadB64))) as Record<
    string,
    unknown
  >;

  const jwks = (await fetchJwks(params.jwksUri)) as JwkWithMeta[];
  const matchingKey =
    jwks.find((k) => (header.kid ? k.kid === header.kid : true)) ?? jwks[0];
  if (!matchingKey) {
    throw new Error('未找到匹配的 Keycloak JWKS 签名公钥');
  }

  const alg = header.alg ?? matchingKey.alg ?? 'RS256';
  let cryptoKey: CryptoKey;
  let verifyAlg: AlgorithmIdentifier | EcdsaParams;

  if (alg === 'RS256' || alg === 'RS384' || alg === 'RS512') {
    const hash = alg === 'RS384' ? 'SHA-384' : alg === 'RS512' ? 'SHA-512' : 'SHA-256';
    cryptoKey = await crypto.subtle.importKey(
      'jwk',
      matchingKey,
      { name: 'RSASSA-PKCS1-v1_5', hash },
      false,
      ['verify']
    );
    verifyAlg = 'RSASSA-PKCS1-v1_5';
  } else if (alg === 'ES256' || alg === 'ES384') {
    const namedCurve = alg === 'ES384' ? 'P-384' : 'P-256';
    const hash = alg === 'ES384' ? 'SHA-384' : 'SHA-256';
    cryptoKey = await crypto.subtle.importKey(
      'jwk',
      matchingKey,
      { name: 'ECDSA', namedCurve },
      false,
      ['verify']
    );
    verifyAlg = { name: 'ECDSA', hash };
  } else {
    throw new Error(`不支持的 ID Token 签名算法: ${alg}`);
  }

  const verified = await crypto.subtle.verify(
    verifyAlg,
    cryptoKey,
    base64UrlDecode(signatureB64),
    encoder.encode(`${headerB64}.${payloadB64}`)
  );

  if (!verified) {
    throw new Error('ID Token 签名校验失败');
  }

  const cleanExpectedIssuer = params.expectedIssuer.replace(/\/+$/, '');
  const tokenIssuer = String(payload.iss ?? '').replace(/\/+$/, '');
  if (tokenIssuer !== cleanExpectedIssuer) {
    throw new Error(`ID Token issuer 不匹配: ${tokenIssuer}`);
  }

  const aud = payload.aud;
  const audMatches = Array.isArray(aud)
    ? aud.includes(params.expectedClientId)
    : aud === params.expectedClientId;
  if (!audMatches) {
    throw new Error('ID Token audience 不匹配当前 Client ID');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === 'number' && payload.exp + 60 < nowSec) {
    throw new Error('ID Token 已过期');
  }

  if (params.expectedNonce && payload.nonce !== params.expectedNonce) {
    throw new Error('ID Token nonce 校验失败');
  }

  return payload;
}

/**
 * 从 Keycloak ID Token / Access Token / UserInfo 多源 Claims 中提取角色与用户组
 */
export function extractKeycloakRoles(
  claimSources: Array<Record<string, unknown> | null | undefined>,
  clientId: string
): string[] {
  const roleSet = new Set<string>();

  const addRole = (val: unknown) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!trimmed) return;
    roleSet.add(trimmed);
    // Keycloak group path e.g. "/studio-admin" -> also add "studio-admin"
    if (trimmed.startsWith('/')) {
      const stripped = trimmed.replace(/^\/+/, '');
      if (stripped) roleSet.add(stripped);
    }
  };

  for (const claims of claimSources) {
    if (!claims) continue;

    // 1. realm_access.roles
    const realmAccess = claims.realm_access as { roles?: unknown[] } | undefined;
    if (Array.isArray(realmAccess?.roles)) {
      realmAccess.roles.forEach(addRole);
    }

    // 2. resource_access[clientId].roles
    const resourceAccess = claims.resource_access as
      | Record<string, { roles?: unknown[] }>
      | undefined;
    if (resourceAccess && clientId && Array.isArray(resourceAccess[clientId]?.roles)) {
      resourceAccess[clientId].roles!.forEach(addRole);
    }

    // 3. Top-level roles or groups claims
    if (Array.isArray(claims.roles)) {
      claims.roles.forEach(addRole);
    }
    if (Array.isArray(claims.groups)) {
      claims.groups.forEach(addRole);
    }
  }

  return Array.from(roleSet).sort();
}

export function parseCsvSet(csv?: string): Set<string> {
  if (!csv) return new Set();
  return new Set(
    csv
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * 混合管理员权限判定：
 * 1. 首先计算 OIDC + 初始管理员邮箱是否具备管理员身份 (oidcIsAdmin)
 * 2. 若后台设置了 manualRoleOverride ('admin' | 'member')，则以手动覆盖为准；
 *    若 manualRoleOverride 为 null，则跟随 oidcIsAdmin。
 */
export function resolveEffectiveAdminStatus(params: {
  oidcRoles: string[];
  email?: string | null;
  manualRoleOverride: ManualRoleOverride;
  adminRolesCsv?: string;
  initialAdminEmailsCsv?: string;
}): { oidcIsAdmin: boolean; isAdmin: boolean } {
  const adminRoleTargets = parseCsvSet(params.adminRolesCsv ?? 'admin,studio-admin');
  const initialAdminEmails = parseCsvSet(params.initialAdminEmailsCsv);

  const hasAdminRole = params.oidcRoles.some((r) => adminRoleTargets.has(r.toLowerCase()));
  const hasInitialEmail =
    Boolean(params.email) && initialAdminEmails.has(params.email!.trim().toLowerCase());

  const oidcIsAdmin = hasAdminRole || hasInitialEmail;

  let isAdmin = oidcIsAdmin;
  if (params.manualRoleOverride === 'admin') {
    isAdmin = true;
  } else if (params.manualRoleOverride === 'member') {
    isAdmin = false;
  }

  return { oidcIsAdmin, isAdmin };
}
