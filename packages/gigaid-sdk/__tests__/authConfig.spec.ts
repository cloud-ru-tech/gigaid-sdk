// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createAuthConfig } from '../src/auth/oauth/config';
import { createLoginRequest } from '../src/auth/oauth/login';
import type { GigaIDAuthOptions } from '../src/types/auth';

const options: GigaIDAuthOptions = {
  authBaseUrl: 'https://id.example',
  clientId: 'partner',
  redirectUri: 'https://partner.example/callback',
  cacheLocation: 'sessionstorage',
};
const issuer = 'https://id.example/auth/system/openid';

describe('auth configuration', () => {
  it('sends the normalized scope to the authorization endpoint', async () => {
    const config = createAuthConfig({ ...options, scope: '  system\topenid org\nopenid system  ' });
    const { url } = await createLoginRequest({ issuer, authorization_endpoint: `${issuer}/auth` }, config);

    expect(config.scope).toBe('openid org system');
    expect(url.searchParams.get('scope')).toBe('openid org system');
  });

  it('preserves existing storage keys and shares a key for equivalent scopes', () => {
    const config = createAuthConfig({ ...options, scope: 'system openid org' });
    const reordered = createAuthConfig({ ...options, scope: ' org\topenid system openid ' });

    expect(config.transactionKey).toBe(
      'gigaid:login:["https://id.example/auth/system/openid","partner","https://partner.example/callback"]',
    );
    expect(config.sessionKey).toBe(
      'gigaid:session:["https://id.example/auth/system/openid","partner","https://partner.example/callback","openid org system"]',
    );
    expect(reordered.transactionKey).toBe(config.transactionKey);
    expect(reordered.sessionKey).toBe(config.sessionKey);
  });

  it('preserves the default scope set and default memory storage', () => {
    const config = createAuthConfig({ ...options, cacheLocation: undefined });

    expect(config.scope).toBe('email openid profile');
    expect(config.sessionKey).toBeUndefined();
  });

  it.each<{ overrides: Partial<GigaIDAuthOptions>; message: string }>([
    { overrides: { authBaseUrl: 'http://id.example' }, message: 'invalid authBaseUrl' },
    { overrides: { authBaseUrl: `${issuer}?query=1` }, message: 'invalid issuer URL' },
    { overrides: { clientId: '  ' }, message: 'missing clientId' },
    { overrides: { redirectUri: 'http://partner.example/callback' }, message: 'invalid redirectUri' },
    {
      overrides: { postLogoutRedirectUri: 'http://partner.example/' },
      message: 'invalid postLogoutRedirectUri',
    },
    {
      overrides: { cacheLocation: 'localstorage' as GigaIDAuthOptions['cacheLocation'] },
      message: 'invalid cacheLocation',
    },
    { overrides: { cacheLocation: 'memory', syncTabs: true }, message: 'syncTabs requires sessionstorage' },
    { overrides: { scope: 'profile email' }, message: 'openid scope is required' },
  ])('rejects a configuration with $message', ({ overrides, message }) => {
    expect(() => createAuthConfig({ ...options, ...overrides })).toThrow(`GigaID: ${message}`);
  });
});
