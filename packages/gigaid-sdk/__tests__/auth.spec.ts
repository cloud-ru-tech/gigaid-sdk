// @vitest-environment node
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import * as oauth from 'oauth4webapi';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GigaIDAuthClient } from '../src/auth/index';
import type { GigaIDAuthOptions } from '../src/types/auth';

vi.mock('oauth4webapi', async importOriginal => {
  const actual = await importOriginal<typeof import('oauth4webapi')>();
  return { ...actual, generateRandomCodeVerifier: vi.fn(actual.generateRandomCodeVerifier) };
});

const issuer = 'https://id.example/auth/system/openid';
const options = {
  authBaseUrl: 'https://id.example',
  clientId: 'partner',
  redirectUri: 'https://partner.example/callback',
  postLogoutRedirectUri: 'https://partner.example/',
  scope: 'openid offline_access',
};
const sessionOptions: GigaIDAuthOptions = { ...options, cacheLocation: 'sessionstorage' };
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const foreignKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;

function mockProvider() {
  const storage = new Map<string, string>();
  const location = {
    href: options.redirectUri,
    assign(url: string) {
      this.href = url;
    },
  };
  vi.stubGlobal('window', {
    location,
    sessionStorage: {
      setItem: (key: string, value: string) => storage.set(key, value),
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => storage.delete(key),
    },
  });

  const tokenRequest = vi.fn<(form: URLSearchParams) => Response | Promise<Response>>();
  const revocationRequest = vi.fn<(form: URLSearchParams) => Response | Promise<Response>>(() => new Response(null));
  const discovery: { revocation_endpoint?: string } = { revocation_endpoint: `${issuer}/revoke` };
  vi.stubGlobal('fetch', async (url: URL, init?: RequestInit) => {
    if (String(url).endsWith('/.well-known/openid-configuration')) {
      const providerIssuer = String(url).replace('/.well-known/openid-configuration', '');
      return Response.json({
        issuer: providerIssuer,
        authorization_endpoint: providerIssuer + '/auth',
        token_endpoint: providerIssuer + '/token',
        jwks_uri: providerIssuer + '/certs',
        end_session_endpoint: providerIssuer + '/logout',
        ...discovery,
      });
    }
    switch (String(url)) {
      case issuer + '/certs':
        return Response.json({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256' }] });
      case issuer + '/token': {
        expect(init?.method).toBe('POST');
        const form = new URLSearchParams(String(init?.body));
        expect(form.get('client_id')).toBe(options.clientId);
        expect(form.has('client_secret')).toBe(false);
        expect(new Headers(init?.headers).has('Authorization')).toBe(false);
        return tokenRequest(form);
      }
      case issuer + '/revoke': {
        expect(init?.method).toBe('POST');
        const headers = new Headers(init?.headers);
        expect(headers.get('Content-Type')).toContain('application/x-www-form-urlencoded');
        expect(headers.has('Authorization')).toBe(false);
        const form = new URLSearchParams(String(init?.body));
        expect([...form.keys()].sort()).toEqual(['client_id', 'token', 'token_type_hint']);
        expect(form.get('client_id')).toBe(options.clientId);
        return revocationRequest(form);
      }
      default:
        throw new Error('Unexpected request ' + url);
    }
  });

  async function login(authOptions: GigaIDAuthOptions = options) {
    await new GigaIDAuthClient(authOptions).login();
    const url = new URL(location.href);
    expect(url.origin + url.pathname).toBe(issuer + '/auth');
    const params = url.searchParams;
    expect(params.get('response_type')).toBe('code');
    expect(params.get('state')).toBeTruthy();
    expect(params.get('nonce')).toBeTruthy();
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.has('code_verifier')).toBe(false);
    location.href = options.redirectUri + '?code=test-code&state=' + params.get('state');
    return { params, client: new GigaIDAuthClient(authOptions) };
  }

  return { location, tokenRequest, revocationRequest, discovery, login, storage };
}

function issueTokens(nonce: string | null, key = keys.privateKey, overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: 'test' });
  const payload = encode({ iss: issuer, sub: 'user', aud: options.clientId, exp: now + 120, iat: now, nonce });
  const input = header + '.' + payload;
  const signature = sign('sha256', Buffer.from(input), key).toString('base64url');
  return Response.json({
    access_token: 'access',
    refresh_token: 'refresh-0',
    token_type: 'Bearer',
    id_token: input + '.' + signature,
    expires_in: 120,
    ...overrides,
  });
}

describe('GigaIDAuthClient', () => {
  let provider: ReturnType<typeof mockProvider>;
  beforeEach(() => {
    provider = mockProvider();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses the S256 challenge and verifier from RFC 7636 Appendix B', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    vi.mocked(oauth.generateRandomCodeVerifier).mockReturnValueOnce(verifier);
    const { params, client } = await provider.login();
    expect(params.get('code_challenge')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    provider.tokenRequest.mockReturnValueOnce(issueTokens(params.get('nonce')));
    await client.handleRedirectCallback();
    expect(provider.tokenRequest.mock.calls[0][0].get('code_verifier')).toBe(verifier);
  });

  it('exchanges the code only for a matching, unused state and sends the original verifier', async () => {
    const { params, client } = await provider.login();
    const callback = provider.location.href;
    provider.location.href = options.redirectUri + '?code=test-code&state=incorrect';
    await expect(client.handleRedirectCallback()).rejects.toThrow(/state mismatch/);
    expect(provider.tokenRequest).not.toHaveBeenCalled();
    provider.location.href = callback;
    provider.tokenRequest.mockReturnValueOnce(issueTokens(params.get('nonce')));
    await expect(client.handleRedirectCallback()).resolves.toMatchObject({ access_token: 'access' });
    const [form] = provider.tokenRequest.mock.calls[0];
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('redirect_uri')).toBe(options.redirectUri);
    expect(form.get('code')).toBe('test-code');
    const verifier = form.get('code_verifier') ?? '';
    expect(verifier).toMatch(/^[A-Za-z0-9._~-]{43,128}$/);
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(params.get('code_challenge'));
    await expect(client.handleRedirectCallback()).rejects.toThrow(/no pending login/);
    expect(provider.tokenRequest).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      reason: 'disposed client',
      prepare: (client: GigaIDAuthClient) => client.dispose(),
      message: /disposed/,
    },
    {
      reason: 'unreadable storage',
      prepare: () =>
        vi.spyOn(window.sessionStorage, 'getItem').mockImplementationOnce(() => {
          throw new Error('Storage blocked');
        }),
      message: /Storage blocked/,
    },
  ])('rejects the callback asynchronously for a $reason', async ({ prepare, message }) => {
    const { client } = await provider.login(sessionOptions);
    prepare(client);

    const pending = client.handleRedirectCallback();
    expect(pending).toBeInstanceOf(Promise);
    await expect(pending).rejects.toThrow(message);
    expect(provider.tokenRequest).not.toHaveBeenCalled();
  });

  it.each(['signature', 'nonce'] as const)('rejects an invalid ID token %s', async reason => {
    const { params, client } = await provider.login();
    const nonce = reason === 'nonce' ? 'different' : params.get('nonce');
    provider.tokenRequest.mockReturnValueOnce(
      issueTokens(nonce, reason === 'signature' ? foreignKey : keys.privateKey),
    );
    await expect(client.handleRedirectCallback()).rejects.toThrow(new RegExp(reason, 'i'));
    expect(client.getTokens()).toBeUndefined();
  });

  it('shares a pending refresh, uses the rotated refresh token and clears the session on logout', async () => {
    const { params, client } = await provider.login();
    provider.tokenRequest.mockReturnValueOnce(issueTokens(params.get('nonce')));
    const initial = await client.handleRedirectCallback();
    provider.tokenRequest.mockImplementation(form => {
      expect(form.get('grant_type')).toBe('refresh_token');
      const previous = form.get('refresh_token');
      return Response.json({ access_token: 'new', refresh_token: previous + '-rotated', token_type: 'Bearer' });
    });

    const pending = client.refreshToken();
    const duplicatePending = client.refreshToken();
    expect(duplicatePending).toBe(pending);
    const [first, duplicate] = await Promise.all([pending, duplicatePending]);
    expect(first).toBe(duplicate);
    expect(first.id_token).toBe(initial.id_token);
    expect(provider.tokenRequest).toHaveBeenCalledTimes(2);
    await client.refreshToken();
    expect(client.getTokens()?.refresh_token).toBe('refresh-0-rotated-rotated');
    await client.logout();
    expect(client.getTokens()).toBeUndefined();
    expect(provider.revocationRequest).toHaveBeenCalledTimes(1);
    const [revocation] = provider.revocationRequest.mock.calls[0];
    expect(revocation.get('token')).toBe('refresh-0-rotated-rotated');
    expect(revocation.get('token_type_hint')).toBe('refresh_token');
    expect(provider.location.href).toBe(options.postLogoutRedirectUri);
  });

  describe('token revocation logout', () => {
    async function authenticate(
      authOptions: GigaIDAuthOptions = sessionOptions,
      overrides: Record<string, unknown> = {},
    ) {
      const { params, client } = await provider.login(authOptions);
      provider.tokenRequest.mockReturnValueOnce(issueTokens(params.get('nonce'), keys.privateKey, overrides));
      await client.handleRedirectCallback();
      provider.location.href = options.redirectUri;
      return client;
    }

    it('revokes an access token when no refresh token was issued and stays put without a redirect URI', async () => {
      const client = await authenticate(
        { ...sessionOptions, postLogoutRedirectUri: undefined },
        { refresh_token: undefined },
      );
      await client.logout();

      expect(provider.revocationRequest).toHaveBeenCalledTimes(1);
      const [form] = provider.revocationRequest.mock.calls[0];
      expect(form.get('token')).toBe('access');
      expect(form.get('token_type_hint')).toBe('access_token');
      expect(client.getTokens()).toBeUndefined();
      expect(provider.location.href).toBe(options.redirectUri);
      expect([...provider.storage.values()].join()).not.toContain('access');
    });

    it('clears an empty session and redirects without requesting discovery or revocation', async () => {
      const fetch = vi.spyOn(globalThis, 'fetch');
      const client = new GigaIDAuthClient({ ...sessionOptions, postLogoutRedirectUri: 'https://partner.example/b2b' });
      await client.logout();

      expect(fetch).not.toHaveBeenCalled();
      expect(client.getTokens()).toBeUndefined();
      expect(provider.location.href).toBe('https://partner.example/b2b');
    });

    it('coalesces logout calls and blocks new auth work until revocation completes', async () => {
      const client = await authenticate();
      const listener = vi.fn();
      client.subscribe(listener);
      let release!: (response: Response) => void;
      provider.revocationRequest.mockReturnValueOnce(
        new Promise(resolve => {
          release = resolve;
        }),
      );
      const first = client.logout();
      const second = client.logout();
      await vi.waitFor(() => expect(provider.revocationRequest).toHaveBeenCalledTimes(1));

      expect(client.getTokens()).toBeUndefined();
      expect(provider.location.href).toBe(options.redirectUri);
      await expect(client.login()).rejects.toThrow(/logout/i);
      await expect(client.init()).rejects.toThrow(/logout/i);
      await expect(client.refreshToken()).rejects.toThrow(/logout/i);
      release(new Response(null));
      await Promise.all([first, second]);

      expect(provider.revocationRequest).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'logout', remote: false }));
      expect(provider.location.href).toBe(options.postLogoutRedirectUri);
    });

    it.each([
      { reason: 'network failure', response: () => Promise.reject(new TypeError('Network unavailable')) },
      { reason: 'rejected revocation', response: () => Response.json({ error: 'invalid_client' }, { status: 401 }) },
      { reason: 'server failure', response: () => new Response(null, { status: 503 }) },
    ])('clears local tokens but rejects logout without redirecting on $reason', async ({ response }) => {
      const client = await authenticate();
      const listener = vi.fn();
      client.subscribe(listener);
      provider.revocationRequest.mockImplementationOnce(response);

      await expect(client.logout()).rejects.toThrow();
      expect(client.getTokens()).toBeUndefined();
      expect([...provider.storage.values()].join()).not.toContain('refresh-0');
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({ reason: 'logout', remote: false }));
      expect(provider.location.href).toBe(options.redirectUri);
    });

    it('does not fall back to end_session_endpoint when discovery has no revocation endpoint', async () => {
      provider.discovery.revocation_endpoint = undefined;
      const client = await authenticate();
      await expect(client.logout()).rejects.toThrow(/revocation_endpoint/);

      expect(provider.revocationRequest).not.toHaveBeenCalled();
      expect(client.getTokens()).toBeUndefined();
      expect([...provider.storage.values()].join()).not.toContain('refresh-0');
      expect(provider.location.href).toBe(options.redirectUri);
    });

    it.each(['memory', 'sessionstorage'] as const)(
      'revokes credentials issued by a pending callback after logout starts with %s cache',
      async cacheLocation => {
        const { params, client } = await provider.login({ ...options, cacheLocation });
        const callbackUrl = provider.location.href;
        const listener = vi.fn();
        client.subscribe(listener);
        let release!: (response: Response) => void;
        provider.tokenRequest.mockReturnValueOnce(
          new Promise(resolve => {
            release = resolve;
          }),
        );
        const callback = client.handleRedirectCallback();
        const callbackOutcome = callback.catch((error: unknown) => error);
        await vi.waitFor(() => expect(provider.tokenRequest).toHaveBeenCalledTimes(1));

        const logout = client.logout();
        expect(client.getTokens()).toBeUndefined();
        expect(provider.revocationRequest).not.toHaveBeenCalled();
        expect(provider.location.href).toBe(callbackUrl);
        release(issueTokens(params.get('nonce'), keys.privateKey, { refresh_token: 'callback-refresh' }));
        await logout;

        expect(await callbackOutcome).toBeInstanceOf(Error);
        expect(provider.revocationRequest).toHaveBeenCalledTimes(1);
        expect(provider.revocationRequest.mock.calls[0][0].get('token')).toBe('callback-refresh');
        expect(client.getTokens()).toBeUndefined();
        expect([...provider.storage.values()].join()).not.toContain('callback-refresh');
        expect(listener).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'logout', remote: false }));
        expect(provider.location.href).toBe(options.postLogoutRedirectUri);
      },
    );

    it('does not navigate after disposal while a revocation response is pending', async () => {
      const client = await authenticate();
      let release!: (response: Response) => void;
      provider.revocationRequest.mockReturnValueOnce(
        new Promise(resolve => {
          release = resolve;
        }),
      );
      const logout = client.logout();
      const outcome = logout.catch((error: unknown) => error);
      await vi.waitFor(() => expect(provider.revocationRequest).toHaveBeenCalledTimes(1));
      client.dispose();
      release(new Response(null));

      expect(await outcome).toBeInstanceOf(Error);
      expect(client.getTokens()).toBeUndefined();
      expect(provider.location.href).toBe(options.redirectUri);
    });
  });

  describe('sessionStorage cache', () => {
    async function authenticate(overrides: Record<string, unknown> = {}) {
      const login = await provider.login(sessionOptions);
      provider.tokenRequest.mockReturnValueOnce(issueTokens(login.params.get('nonce'), keys.privateKey, overrides));
      const tokens = await login.client.handleRedirectCallback();
      provider.location.href = options.redirectUri;
      return { ...login, tokens };
    }

    function cacheKey() {
      const key = [...provider.storage.keys()].find(key => key.startsWith('gigaid:session:'));
      if (!key) throw new Error('No cached session');
      return key;
    }

    it('keeps the default memory cache private to one instance', async () => {
      const { params, client } = await provider.login();
      provider.tokenRequest.mockReturnValueOnce(issueTokens(params.get('nonce')));
      await client.handleRedirectCallback();
      provider.location.href = options.redirectUri;
      const reloaded = new GigaIDAuthClient(options);
      await reloaded.init();
      expect(reloaded.getTokens()).toBeUndefined();
      expect([...provider.storage.keys()].some(key => key.startsWith('gigaid:session:'))).toBe(false);
    });

    it('restores valid tokens after reload without redirecting or exchanging another code', async () => {
      const { tokens } = await authenticate();
      const reloaded = new GigaIDAuthClient(sessionOptions);
      await reloaded.init();
      expect(reloaded.getTokens()).toEqual(tokens);
      expect(provider.tokenRequest).toHaveBeenCalledTimes(1);
      expect(provider.location.href).toBe(options.redirectUri);
      expect([...provider.storage.keys()].some(key => key.startsWith('gigaid:login:'))).toBe(false);

      const memoryOnly = new GigaIDAuthClient(options);
      await memoryOnly.init();
      expect(memoryOnly.getTokens()).toBeUndefined();
      expect(provider.storage.has(cacheKey())).toBe(true);
    });

    it('keeps cache entries separate by issuer, client, redirect URI and scope', async () => {
      await authenticate();
      for (const override of [
        { authBaseUrl: 'https://other.example' },
        { clientId: 'different-client' },
        { redirectUri: 'https://partner.example/another-callback' },
        { scope: 'openid profile' },
      ]) {
        const otherClient = new GigaIDAuthClient({ ...sessionOptions, ...override });
        await otherClient.init();
        expect(otherClient.getTokens()).toBeUndefined();
      }
      const reordered = new GigaIDAuthClient({ ...sessionOptions, scope: 'offline_access openid' });
      await reordered.init();
      expect(reordered.getTokens()?.access_token).toBe('access');
      expect(provider.tokenRequest).toHaveBeenCalledTimes(1);
    });

    it('preserves the original access token expiry across reloads', async () => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
      await authenticate({ expires_in: 600 });
      clock.mockReturnValue(1_800_000_300_000);
      await new GigaIDAuthClient(sessionOptions).init();
      expect(provider.tokenRequest).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(1_800_000_601_000);
      provider.tokenRequest.mockReturnValueOnce(
        Response.json({ access_token: 'renewed', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 600 }),
      );
      const reloaded = new GigaIDAuthClient(sessionOptions);
      await Promise.all([reloaded.init(), reloaded.init()]);
      expect(provider.tokenRequest).toHaveBeenCalledTimes(2);
      expect(provider.tokenRequest.mock.calls[1][0].get('grant_type')).toBe('refresh_token');
      expect(reloaded.getTokens()?.access_token).toBe('renewed');
    });

    it.each(['init first', 'manual refresh first'])(
      'coalesces expiry restoration and manual refresh: %s',
      async order => {
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
        await authenticate({ expires_in: 1 });
        clock.mockReturnValue(now + 2_000);
        let completeRefresh!: (response: Response) => void;
        const response = new Promise<Response>(resolve => {
          completeRefresh = resolve;
        });
        provider.tokenRequest.mockReturnValueOnce(response);
        const reloaded = new GigaIDAuthClient(sessionOptions);
        const pending =
          order === 'init first'
            ? Promise.all([reloaded.init(), reloaded.refreshToken()])
            : Promise.all([reloaded.refreshToken(), reloaded.init()]);
        await vi.waitFor(() => expect(provider.tokenRequest).toHaveBeenCalledTimes(2));
        completeRefresh(
          Response.json({ access_token: 'renewed', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 120 }),
        );
        await pending;
        expect(provider.tokenRequest).toHaveBeenCalledTimes(2);
        expect(reloaded.getTokens()).toMatchObject({ access_token: 'renewed', refresh_token: 'refresh-1' });
      },
    );

    it('refreshes a restored token with an unknown expiry', async () => {
      await authenticate({ expires_in: undefined });
      provider.tokenRequest.mockReturnValueOnce(
        Response.json({ access_token: 'renewed', token_type: 'Bearer', expires_in: 120 }),
      );
      const reloaded = new GigaIDAuthClient(sessionOptions);
      await reloaded.init();
      expect(provider.tokenRequest.mock.calls[1][0].get('refresh_token')).toBe('refresh-0');
      expect(reloaded.getTokens()).toMatchObject({ access_token: 'renewed', refresh_token: 'refresh-0' });
    });

    it('discards an expired session without a refresh token', async () => {
      const now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      await authenticate({ expires_in: 1, refresh_token: undefined });
      const key = cacheKey();
      clock.mockReturnValue(now + 2_000);
      const reloaded = new GigaIDAuthClient(sessionOptions);
      await reloaded.init();
      expect(reloaded.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
      expect(provider.tokenRequest).toHaveBeenCalledTimes(1);
    });

    it('persists a rotated refresh token and restores the ID-token validation context', async () => {
      const { params } = await authenticate();
      const reloaded = new GigaIDAuthClient(sessionOptions);
      await reloaded.init();
      provider.tokenRequest.mockReturnValueOnce(
        issueTokens(params.get('nonce'), keys.privateKey, { access_token: 'renewed', refresh_token: 'refresh-1' }),
      );
      await reloaded.refreshToken();
      const nextReload = new GigaIDAuthClient(sessionOptions);
      await nextReload.init();
      expect(nextReload.getTokens()?.refresh_token).toBe('refresh-1');
      provider.tokenRequest.mockReturnValueOnce(issueTokens('wrong-nonce'));
      await expect(nextReload.refreshToken()).rejects.toThrow(/nonce|match/i);
      expect(provider.tokenRequest.mock.calls[2][0].get('refresh_token')).toBe('refresh-1');
    });

    it('clears rejected refresh credentials during init', async () => {
      await authenticate({ expires_in: undefined });
      const key = cacheKey();
      const reloaded = new GigaIDAuthClient(sessionOptions);
      provider.tokenRequest.mockReturnValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }));
      await expect(reloaded.init()).resolves.toBeUndefined();
      expect(reloaded.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
    });

    it('clears rejected refresh credentials during an explicit refresh', async () => {
      await authenticate();
      const key = cacheKey();
      const reloaded = new GigaIDAuthClient(sessionOptions);
      await reloaded.init();
      provider.tokenRequest.mockReturnValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }));
      await expect(reloaded.refreshToken()).rejects.toMatchObject({ error: 'invalid_grant' });
      expect(reloaded.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
    });

    it('keeps the cache when refresh fails temporarily and permits a later retry', async () => {
      await authenticate({ expires_in: undefined });
      const key = cacheKey();
      const cached = provider.storage.get(key);
      const reloaded = new GigaIDAuthClient(sessionOptions);
      provider.tokenRequest.mockImplementationOnce(() => {
        throw new TypeError('Network unavailable');
      });
      await expect(reloaded.init()).rejects.toThrow('Network unavailable');
      expect(provider.storage.get(key)).toBe(cached);
      provider.tokenRequest.mockReturnValueOnce(
        Response.json({ access_token: 'renewed', token_type: 'Bearer', expires_in: 120 }),
      );
      await reloaded.init();
      expect(reloaded.getTokens()?.access_token).toBe('renewed');
    });

    it.each([
      {
        reason: 'invalid revision',
        corrupt: (stored: string) => JSON.stringify({ ...JSON.parse(stored), revision: 'newest' }),
      },
      {
        reason: 'missing subject',
        corrupt: (stored: string) => {
          const data = JSON.parse(stored);
          delete data.session.subject;
          return JSON.stringify(data);
        },
      },
      {
        reason: 'missing access token',
        corrupt: (stored: string) => {
          const data = JSON.parse(stored);
          delete data.session.tokens.access_token;
          return JSON.stringify(data);
        },
      },
      {
        reason: 'invalid expiry',
        corrupt: (stored: string) => {
          const data = JSON.parse(stored);
          data.session.expiresAt = 'never';
          return JSON.stringify(data);
        },
      },
    ])('discards a malformed cache: $reason', async ({ corrupt }) => {
      await authenticate();
      const key = cacheKey();
      const stored = provider.storage.get(key) ?? '';
      provider.storage.set(key, corrupt(stored));
      const reloaded = new GigaIDAuthClient(sessionOptions);
      await expect(reloaded.init()).resolves.toBeUndefined();
      expect(reloaded.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
    });

    it('does not restore the old cache while handling a new OAuth callback', async () => {
      await authenticate({ expires_in: undefined });
      const { params, client } = await provider.login(sessionOptions);
      await client.init();
      expect(provider.tokenRequest).toHaveBeenCalledTimes(1);
      expect(client.getTokens()).toBeUndefined();
      provider.tokenRequest.mockReturnValueOnce(
        issueTokens(params.get('nonce'), keys.privateKey, { access_token: 'new-login' }),
      );
      await client.handleRedirectCallback();
      provider.location.href = options.redirectUri;
      const reloaded = new GigaIDAuthClient(sessionOptions);
      await reloaded.init();
      expect(reloaded.getTokens()?.access_token).toBe('new-login');
    });

    it('does not persist tokens whose ID-token signature is invalid', async () => {
      const { params, client } = await provider.login(sessionOptions);
      provider.tokenRequest.mockReturnValueOnce(issueTokens(params.get('nonce'), foreignKey));
      await expect(client.handleRedirectCallback()).rejects.toThrow(/signature/i);
      expect([...provider.storage.keys()].some(key => key.startsWith('gigaid:session:'))).toBe(false);
    });

    it('reports a failed rotation write while retaining fresh memory tokens and removing the stale cache', async () => {
      const { client } = await authenticate();
      const key = cacheKey();
      vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
        throw new Error('Quota exceeded');
      });
      provider.tokenRequest.mockReturnValueOnce(
        Response.json({ access_token: 'renewed', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 120 }),
      );
      await expect(client.refreshToken()).rejects.toThrow('Quota exceeded');
      expect(client.getTokens()?.refresh_token).toBe('refresh-1');
      expect(provider.storage.has(key)).toBe(false);
    });

    it('reports unavailable storage reads and allows the same client to retry restoration', async () => {
      const { tokens } = await authenticate();
      vi.spyOn(window.sessionStorage, 'getItem').mockImplementationOnce(() => {
        throw new Error('Storage blocked');
      });
      const client = new GigaIDAuthClient(sessionOptions);
      await expect(client.init()).rejects.toThrow('Storage blocked');
      expect(client.getTokens()).toBeUndefined();
      await client.init();
      expect(client.getTokens()).toEqual(tokens);
      expect(provider.tokenRequest).toHaveBeenCalledTimes(1);
    });

    it('rejects refresh asynchronously for an unreadable cache and permits a later retry', async () => {
      await authenticate();
      vi.spyOn(window.sessionStorage, 'getItem').mockImplementationOnce(() => {
        throw new Error('Storage blocked');
      });
      const client = new GigaIDAuthClient(sessionOptions);
      const pending = client.refreshToken();
      expect(pending).toBeInstanceOf(Promise);
      await expect(pending).rejects.toThrow('Storage blocked');
      expect(client.getTokens()).toBeUndefined();
      provider.tokenRequest.mockReturnValueOnce(
        Response.json({ access_token: 'renewed', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 120 }),
      );
      await expect(client.refreshToken()).resolves.toMatchObject({ refresh_token: 'refresh-1' });
      expect(provider.tokenRequest).toHaveBeenCalledTimes(2);
    });

    it('reports a blocked storage property during init and allows retry after access is restored', async () => {
      const { tokens } = await authenticate();
      const storage = window.sessionStorage;
      Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        get() {
          throw new DOMException('Storage denied', 'SecurityError');
        },
      });
      const client = new GigaIDAuthClient(sessionOptions);
      await expect(client.init()).rejects.toThrow('Storage denied');
      expect(client.getTokens()).toBeUndefined();
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: storage });
      await client.init();
      expect(client.getTokens()).toEqual(tokens);
      expect(provider.tokenRequest).toHaveBeenCalledTimes(1);
    });

    it('reports malformed JSON, removes it and permits a fresh login on retry', async () => {
      await authenticate();
      const key = cacheKey();
      provider.storage.set(key, '{');
      const client = new GigaIDAuthClient(sessionOptions);
      await expect(client.init()).rejects.toBeInstanceOf(SyntaxError);
      expect(client.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
      await client.login();
      expect(new URL(provider.location.href).pathname).toBe('/auth/system/openid/auth');
      expect(provider.tokenRequest).toHaveBeenCalledTimes(1);
    });

    it('reads an older snapshot with an extra schema field and writes the current structural format', async () => {
      const { tokens } = await authenticate();
      const key = cacheKey();
      const stored = JSON.parse(provider.storage.get(key) ?? '');
      expect(stored).not.toHaveProperty('version');
      provider.storage.set(key, JSON.stringify({ ...stored, version: 2 }));
      const client = new GigaIDAuthClient(sessionOptions);
      await client.init();
      expect(client.getTokens()).toEqual(tokens);
      provider.tokenRequest.mockReturnValueOnce(
        Response.json({ access_token: 'renewed', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 120 }),
      );
      await client.refreshToken();
      expect(JSON.parse(provider.storage.get(key) ?? '')).not.toHaveProperty('version');
    });

    it('clears local state without claiming a token revocation when a fresh client cannot read its cache', async () => {
      await authenticate();
      const key = cacheKey();
      const reportError = vi.fn();
      vi.stubGlobal('reportError', reportError);
      const failure = new DOMException('Storage denied', 'SecurityError');
      vi.spyOn(window.sessionStorage, 'getItem').mockImplementation(() => {
        throw failure;
      });
      const client = new GigaIDAuthClient(sessionOptions);
      await client.logout();
      expect(client.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
      expect(reportError).toHaveBeenCalledWith(failure);
      expect(provider.revocationRequest).not.toHaveBeenCalled();
      expect(provider.location.href).toBe(options.postLogoutRedirectUri);
    });

    it('does not clear a new login when an older refresh is rejected', async () => {
      const { client } = await authenticate();
      let completeRefresh!: (response: Response) => void;
      const response = new Promise<Response>(resolve => {
        completeRefresh = resolve;
      });
      provider.tokenRequest.mockReturnValueOnce(response);
      const pending = client.refreshToken();
      const rejection = pending.catch((error: unknown) => error);
      await vi.waitFor(() => expect(provider.tokenRequest).toHaveBeenCalledTimes(2));

      await client.login();
      const authorization = new URL(provider.location.href);
      provider.location.href = options.redirectUri + '?code=next-code&state=' + authorization.searchParams.get('state');
      provider.tokenRequest.mockReturnValueOnce(
        issueTokens(authorization.searchParams.get('nonce'), keys.privateKey, { access_token: 'new-login' }),
      );
      await client.handleRedirectCallback();
      completeRefresh(Response.json({ error: 'invalid_grant' }, { status: 400 }));
      expect(await rejection).toMatchObject({ error: 'invalid_grant' });
      expect(client.getTokens()?.access_token).toBe('new-login');
      provider.location.href = options.redirectUri;
      const reloaded = new GigaIDAuthClient(sessionOptions);
      await reloaded.init();
      expect(reloaded.getTokens()?.access_token).toBe('new-login');
    });

    it('does not restore or refresh a session logged out while discovery is pending', async () => {
      const now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      await authenticate({ expires_in: 1 });
      const key = cacheKey();
      clock.mockReturnValue(now + 2_000);

      const fetchProvider = globalThis.fetch;
      let releaseDiscovery!: () => void;
      const discoveryPending = new Promise<void>(resolve => {
        releaseDiscovery = resolve;
      });
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (String(input).endsWith('/.well-known/openid-configuration')) await discoveryPending;
        return fetchProvider(input, init);
      });

      const client = new GigaIDAuthClient(sessionOptions);
      const initializing = client.init();
      const loggingOut = client.logout();
      expect(client.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
      releaseDiscovery();
      await Promise.all([initializing, loggingOut]);
      expect(provider.tokenRequest).toHaveBeenCalledTimes(1);
      provider.location.href = options.redirectUri;
      await client.init();
      expect(client.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
    });

    it('does not resurrect a logged-out session when a pending refresh completes', async () => {
      const { client } = await authenticate();
      const key = cacheKey();
      let completeRefresh!: (response: Response) => void;
      const response = new Promise<Response>(resolve => {
        completeRefresh = resolve;
      });
      provider.tokenRequest.mockReturnValueOnce(response);
      const pending = client.refreshToken();
      const rejection = pending.catch((error: unknown) => error);
      await vi.waitFor(() => expect(provider.tokenRequest).toHaveBeenCalledTimes(2));
      const loggingOut = client.logout();
      expect(client.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
      expect(provider.revocationRequest).not.toHaveBeenCalled();
      completeRefresh(
        Response.json({ access_token: 'late', refresh_token: 'refresh-late', token_type: 'Bearer', expires_in: 120 }),
      );
      await loggingOut;
      expect(await rejection).toBeInstanceOf(Error);
      expect(provider.revocationRequest.mock.calls[0][0].get('token')).toBe('refresh-late');
      provider.location.href = options.redirectUri;
      await client.init();
      expect(client.getTokens()).toBeUndefined();
      expect(provider.storage.has(key)).toBe(false);
    });
  });
});
