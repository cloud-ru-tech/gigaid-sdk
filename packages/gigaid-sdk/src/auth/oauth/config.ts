import type { GigaIDAuthOptions } from '../../types/auth.js';
import type { AuthConfig } from '../../types/authOAuth.js';
import { parseHttpsUrl } from '../../utils/http.js';

function createIssuer(authBaseUrl: string): URL {
  const issuer = parseHttpsUrl(authBaseUrl, 'authBaseUrl');
  if (issuer.search) throw new Error('GigaID: invalid issuer URL');
  if (issuer.pathname === '/') issuer.pathname = '/auth/system/openid';
  return issuer;
}

function createClient(clientId: string): AuthConfig['client'] {
  if (!clientId.trim()) throw new Error('GigaID: missing clientId');
  return { client_id: clientId, id_token_signed_response_alg: 'RS256' };
}

function validateRedirectUris(options: GigaIDAuthOptions): void {
  parseHttpsUrl(options.redirectUri, 'redirectUri');
  if (options.postLogoutRedirectUri) parseHttpsUrl(options.postLogoutRedirectUri, 'postLogoutRedirectUri');
}

function validateCacheOptions(options: GigaIDAuthOptions): void {
  if (options.cacheLocation !== undefined && !['memory', 'sessionstorage'].includes(options.cacheLocation)) {
    throw new Error('GigaID: invalid cacheLocation');
  }
  if (options.syncTabs && options.cacheLocation !== 'sessionstorage') {
    throw new Error('GigaID: syncTabs requires sessionstorage');
  }
}

function normalizeScope(scope?: string): string {
  const scopes = (scope ?? 'openid profile email').split(/\s+/).filter(Boolean);
  if (!scopes.includes('openid')) throw new Error('GigaID: openid scope is required');
  return [...new Set(scopes)].sort().join(' ');
}

function createStorageKey(kind: 'login' | 'session', parts: string[]): string {
  return `gigaid:${kind}:${JSON.stringify(parts)}`;
}

export function createAuthConfig(options: GigaIDAuthOptions): AuthConfig {
  const issuer = createIssuer(options.authBaseUrl);
  const client = createClient(options.clientId);
  validateRedirectUris(options);
  validateCacheOptions(options);

  const scope = normalizeScope(options.scope);
  const storageIdentity = [issuer.href, options.clientId, options.redirectUri];

  return {
    options: { ...options },
    issuer,
    client,
    scope,
    transactionKey: createStorageKey('login', storageIdentity),
    sessionKey:
      options.cacheLocation === 'sessionstorage' ? createStorageKey('session', [...storageIdentity, scope]) : undefined,
  };
}
