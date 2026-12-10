// @vitest-environment node
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GigaIDAuthClient } from '../src/auth/index';
import type { GigaIDAuthOptions } from '../src/types/auth';

const issuer = 'https://id.example/auth/system/openid';
const options: GigaIDAuthOptions = {
  authBaseUrl: 'https://id.example',
  clientId: 'partner',
  redirectUri: 'https://partner.example/callback',
  postLogoutRedirectUri: 'https://partner.example/login',
  scope: 'openid offline_access',
  cacheLocation: 'sessionstorage',
  syncTabs: true,
};
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });

let currentTab = 0;
let nextTabId = 0;

class TabStorage implements Storage {
  constructor(readonly values = new Map<string, string>()) {}
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

/** Separate channel objects, structured clones and asynchronous delivery, like distinct tabs. */
class TestBroadcastChannel extends EventTarget {
  static channels = new Set<TestBroadcastChannel>();
  static messages: { name: string; data: unknown }[] = [];
  readonly owner = currentTab;
  closed = false;
  paused = false;
  onmessage: ((event: MessageEvent) => void) | null = null;

  constructor(readonly name: string) {
    super();
    TestBroadcastChannel.channels.add(this);
  }

  postMessage(data: unknown) {
    if (this.closed) throw new Error('Channel is closed');
    TestBroadcastChannel.messages.push({ name: this.name, data: structuredClone(data) });
    for (const channel of TestBroadcastChannel.channels) {
      if (channel !== this && channel.name === this.name) channel.deliver(data);
    }
  }

  deliver(data: unknown) {
    const copy = structuredClone(data);
    queueMicrotask(() => {
      if (this.closed || this.paused) return;
      const event = new MessageEvent('message', { data: copy });
      this.dispatchEvent(event);
      this.onmessage?.(event);
    });
  }

  close() {
    this.closed = true;
    TestBroadcastChannel.channels.delete(this);
  }
}

/** A lock remains held until the entire asynchronous callback has settled. */
class TestLocks {
  private readonly tails = new Map<string, Promise<unknown>>();

  request<T>(name: string, options: LockOptions, callback: (lock: Lock) => Promise<T>): Promise<T>;
  request<T>(name: string, callback: (lock: Lock) => Promise<T>): Promise<T>;
  request<T>(
    name: string,
    config: LockOptions | ((lock: Lock) => Promise<T>),
    callback?: (lock: Lock) => Promise<T>,
  ): Promise<T> {
    const options = typeof config === 'function' ? {} : config;
    const run = typeof config === 'function' ? config : callback;
    if (!run) throw new Error('A lock callback is required');
    const pending = (this.tails.get(name) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => {
        if (options.signal?.aborted) throw options.signal.reason;
        return run({ name, mode: 'exclusive' } as Lock);
      });
    this.tails.set(
      name,
      pending.catch(() => undefined),
    );
    return pending;
  }
}

let locks: TestLocks;
let clients: GigaIDAuthClient[];
let tokenRequest: ReturnType<typeof vi.fn<(form: URLSearchParams) => Response | Promise<Response>>>;
let revocationRequest: ReturnType<typeof vi.fn<(form: URLSearchParams) => Response | Promise<Response>>>;

function makeTab(storage = new TabStorage()) {
  const id = ++nextTabId;
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const location = {
    href: options.redirectUri,
    assign: vi.fn((url: string) => {
      location.href = url;
    }),
  };
  const navigator = { locks };
  const window = Object.assign(new EventTarget(), {
    document,
    location,
    navigator,
    sessionStorage: storage,
    BroadcastChannel: TestBroadcastChannel,
  });
  function select() {
    currentTab = id;
    vi.stubGlobal('window', window);
    vi.stubGlobal('document', document);
    vi.stubGlobal('navigator', navigator);
    vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
  }
  return {
    id,
    window,
    document,
    location,
    storage,
    select,
    client(overrides: Partial<GigaIDAuthOptions> = {}) {
      select();
      const client = new GigaIDAuthClient({ ...options, ...overrides });
      clients.push(client);
      return client;
    },
    pause() {
      for (const channel of TestBroadcastChannel.channels) if (channel.owner === id) channel.paused = true;
      document.visibilityState = 'hidden';
    },
    wake() {
      for (const channel of TestBroadcastChannel.channels) if (channel.owner === id) channel.paused = false;
      document.visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    },
  };
}

function issueTokens(nonce: string | null, overrides: Record<string, unknown> = {}, subject = 'user') {
  const now = Math.floor(Date.now() / 1000);
  const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: 'test' });
  const payload = encode({ iss: issuer, sub: subject, aud: options.clientId, exp: now + 3600, iat: now, nonce });
  const input = `${header}.${payload}`;
  const signature = sign('sha256', Buffer.from(input), keys.privateKey).toString('base64url');
  return Response.json({
    access_token: 'access-0',
    refresh_token: 'refresh-0',
    token_type: 'Bearer',
    id_token: `${input}.${signature}`,
    expires_in: 3600,
    ...overrides,
  });
}

async function authenticate(tab = makeTab(), overrides: Record<string, unknown> = {}) {
  const client = tab.client();
  await client.login();
  const authorization = new URL(tab.location.href);
  tab.location.href = `${options.redirectUri}?code=code&state=${authorization.searchParams.get('state')}`;
  tokenRequest.mockReturnValueOnce(issueTokens(authorization.searchParams.get('nonce'), overrides));
  await client.handleRedirectCallback();
  tab.location.href = options.redirectUri;
  return { tab, client };
}

function replay(messages: typeof TestBroadcastChannel.messages) {
  for (const message of messages) {
    for (const channel of TestBroadcastChannel.channels) {
      if (channel.name === message.name) channel.deliver(message.data);
    }
  }
}

describe('GigaIDAuthClient across tabs', () => {
  beforeEach(() => {
    currentTab = 0;
    nextTabId = 0;
    locks = new TestLocks();
    clients = [];
    TestBroadcastChannel.messages = [];
    tokenRequest = vi.fn();
    revocationRequest = vi.fn(() => new Response(null));
    vi.stubGlobal('fetch', async (url: URL, init?: RequestInit) => {
      if (String(url).endsWith('/.well-known/openid-configuration')) {
        const providerIssuer = String(url).replace('/.well-known/openid-configuration', '');
        return Response.json({
          issuer: providerIssuer,
          authorization_endpoint: `${providerIssuer}/auth`,
          token_endpoint: `${providerIssuer}/token`,
          jwks_uri: `${providerIssuer}/certs`,
          end_session_endpoint: `${providerIssuer}/logout`,
          revocation_endpoint: `${providerIssuer}/revoke`,
        });
      }
      if (String(url) === `${issuer}/certs`) {
        return Response.json({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256' }] });
      }
      if (String(url) === `${issuer}/token`) return tokenRequest(new URLSearchParams(String(init?.body)));
      if (String(url) === `${issuer}/revoke`) return revocationRequest(new URLSearchParams(String(init?.body)));
      throw new Error(`Unexpected request ${url}`);
    });
  });

  afterEach(() => {
    for (const client of clients) client.dispose();
    for (const channel of TestBroadcastChannel.channels) channel.close();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('transfers a live session to an empty tab and persists it for a later reload', async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    const listener = vi.fn();
    second.subscribe(listener);
    await second.init();
    expect(second.getTokens()).toEqual(first.client.getTokens());
    expect(listener).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: 'login', remote: true, accountChanged: false }),
    );
    expect(secondTab.storage.length).toBeGreaterThan(0);
    for (const stored of secondTab.storage.values.values()) {
      expect(JSON.parse(stored)).not.toHaveProperty('version');
    }
    const updates = TestBroadcastChannel.messages.map(({ data }) => data);
    expect(updates).toContainEqual(expect.objectContaining({ type: 'update', state: expect.any(Object) }));
    for (const message of updates) {
      expect(message).not.toHaveProperty('state.version');
    }
    expect(secondTab.location.assign).not.toHaveBeenCalled();
    first.client.dispose();
    second.dispose();

    const reloadedTab = makeTab(secondTab.storage);
    const reloaded = reloadedTab.client();
    await reloaded.init();
    expect(reloaded.getTokens()?.access_token).toBe('access-0');
    expect(tokenRequest).toHaveBeenCalledTimes(1);
    expect(reloadedTab.location.assign).not.toHaveBeenCalled();
  });

  it.each([
    { subject: 'user', accountChanged: false },
    { subject: 'another-user', accountChanged: true },
  ])(
    'reports accountChanged=$accountChanged for a local and remote login as $subject',
    async ({ subject, accountChanged }) => {
      const first = await authenticate();
      const second = makeTab().client();
      await second.init();
      const localListener = vi.fn();
      const remoteListener = vi.fn();
      first.client.subscribe(localListener);
      second.subscribe(remoteListener);

      await first.client.login();
      const authorization = new URL(first.tab.location.href);
      first.tab.location.href = `${options.redirectUri}?code=next-code&state=${authorization.searchParams.get('state')}`;
      tokenRequest.mockReturnValueOnce(issueTokens(authorization.searchParams.get('nonce'), {}, subject));
      await first.client.handleRedirectCallback();

      expect(localListener).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ reason: 'login', remote: false, accountChanged }),
      );
      await vi.waitFor(() =>
        expect(remoteListener).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ reason: 'login', remote: true, accountChanged }),
        ),
      );
    },
  );

  it('detects another account in a refresh snapshot after a sleeping tab misses its login', async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();
    const listener = vi.fn();
    second.subscribe(listener);
    secondTab.pause();

    await first.client.login();
    const authorization = new URL(first.tab.location.href);
    first.tab.location.href = `${options.redirectUri}?code=next-code&state=${authorization.searchParams.get('state')}`;
    tokenRequest.mockReturnValueOnce(issueTokens(authorization.searchParams.get('nonce'), {}, 'another-user'));
    await first.client.handleRedirectCallback();
    first.tab.location.href = options.redirectUri;
    tokenRequest.mockReturnValueOnce(
      Response.json({
        access_token: 'another-access-1',
        refresh_token: 'another-refresh-1',
        token_type: 'Bearer',
        expires_in: 3600,
      }),
    );
    await first.client.refreshToken();
    expect(listener).not.toHaveBeenCalled();

    secondTab.wake();
    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ reason: 'refresh', remote: true, accountChanged: true }),
      ),
    );
    expect(second.getTokens()).toEqual(first.client.getTokens());

    listener.mockClear();
    tokenRequest.mockReturnValueOnce(
      Response.json({
        access_token: 'another-access-2',
        refresh_token: 'another-refresh-2',
        token_type: 'Bearer',
        expires_in: 3600,
      }),
    );
    await first.client.refreshToken();
    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ reason: 'refresh', remote: true, accountChanged: false }),
      ),
    );
  });

  it('serializes simultaneous rotating refreshes and lets both callers use the one fresh response', async () => {
    const first = await authenticate();
    const second = makeTab().client();
    await second.init();
    tokenRequest.mockClear();
    tokenRequest.mockImplementation(form => {
      expect(form.get('grant_type')).toBe('refresh_token');
      expect(form.get('refresh_token')).toBe('refresh-0');
      return Response.json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    });
    const results = await Promise.all([first.client.refreshToken(), second.refreshToken()]);
    expect(tokenRequest).toHaveBeenCalledTimes(1);
    expect(results[0]).toEqual(results[1]);
    expect(first.client.getTokens()?.refresh_token).toBe('refresh-1');
    expect(second.getTokens()?.refresh_token).toBe('refresh-1');

    tokenRequest.mockImplementation(form => {
      expect(form.get('refresh_token')).toBe('refresh-1');
      return Response.json({
        access_token: 'access-2',
        refresh_token: 'refresh-2',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    });
    await second.refreshToken();
    expect(tokenRequest).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(first.client.getTokens()?.refresh_token).toBe('refresh-2'));
  });

  it('refreshes copied, expired sessionStorage only once when two tabs initialize together', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const first = await authenticate(undefined, { expires_in: 1 });
    const copiedStorage = new Map(first.tab.storage.values);
    first.client.dispose();
    clock.mockReturnValue(now + 2_000);
    const second = makeTab(new TabStorage(new Map(copiedStorage))).client();
    const third = makeTab(new TabStorage(new Map(copiedStorage))).client();
    tokenRequest.mockClear();
    tokenRequest.mockImplementation(form => {
      expect(form.get('refresh_token')).toBe('refresh-0');
      return Response.json({
        access_token: 'restored',
        refresh_token: 'refresh-1',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    });
    await Promise.all([second.init(), third.init()]);
    expect(tokenRequest).toHaveBeenCalledTimes(1);
    expect(second.getTokens()?.access_token).toBe('restored');
    expect(third.getTokens()).toEqual(second.getTokens());
  });

  it('synchronizes on wake without refreshing in the background, then uses the current refresh token', async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();
    secondTab.pause();
    tokenRequest.mockReturnValueOnce(
      Response.json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        token_type: 'Bearer',
        expires_in: 3600,
      }),
    );
    await first.client.refreshToken();
    expect(second.getTokens()?.refresh_token).toBe('refresh-0');
    secondTab.wake();
    await vi.waitFor(() => expect(second.getTokens()?.refresh_token).toBe('refresh-1'));
    expect(tokenRequest).toHaveBeenCalledTimes(2);
    tokenRequest.mockImplementationOnce(form => {
      expect(form.get('refresh_token')).toBe('refresh-1');
      return Response.json({
        access_token: 'access-2',
        refresh_token: 'refresh-2',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    });
    await second.refreshToken();
    expect(tokenRequest).toHaveBeenCalledTimes(3);
  });

  it("uses the newest peer refresh token even when that peer's access token has already expired", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();
    secondTab.pause();
    tokenRequest.mockReturnValueOnce(
      Response.json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        token_type: 'Bearer',
        expires_in: 1,
      }),
    );
    await first.client.refreshToken();
    clock.mockReturnValue(now + 2_000);
    for (const channel of TestBroadcastChannel.channels) {
      if (channel.owner === secondTab.id) channel.paused = false;
    }
    tokenRequest.mockImplementationOnce(form => {
      expect(form.get('refresh_token')).toBe('refresh-1');
      return Response.json({
        access_token: 'access-2',
        refresh_token: 'refresh-2',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    });
    await expect(second.refreshToken()).resolves.toMatchObject({
      access_token: 'access-2',
      refresh_token: 'refresh-2',
    });
    expect(tokenRequest).toHaveBeenCalledTimes(3);
  });

  it('keeps newer token state when delayed snapshots from before rotation arrive', async () => {
    const first = await authenticate();
    const second = makeTab().client();
    await second.init();
    const oldMessages = [...TestBroadcastChannel.messages];
    tokenRequest.mockReturnValueOnce(
      Response.json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        token_type: 'Bearer',
        expires_in: 3600,
      }),
    );
    await first.client.refreshToken();
    replay(oldMessages);
    await second.init();
    expect(first.client.getTokens()?.refresh_token).toBe('refresh-1');
    expect(second.getTokens()?.refresh_token).toBe('refresh-1');
    expect(tokenRequest).toHaveBeenCalledTimes(2);
  });

  it('clears peers on logout and rejects delayed snapshots that would restore the old login', async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();
    const listener = vi.fn();
    const unsubscribe = second.subscribe(listener);
    const oldMessages = [...TestBroadcastChannel.messages];
    await first.client.logout();
    await vi.waitFor(() => expect(second.getTokens()).toBeUndefined());
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'logout', remote: true, accountChanged: false }),
    );
    expect(secondTab.location.assign).not.toHaveBeenCalled();
    replay(oldMessages);
    await second.init();
    expect(first.client.getTokens()).toBeUndefined();
    expect(second.getTokens()).toBeUndefined();
    expect(JSON.stringify([...secondTab.storage.values.values()])).not.toContain('refresh-0');
    unsubscribe();
  });

  it('publishes a successful rotation even when the originating tab cannot persist it', async () => {
    const first = await authenticate();
    const second = makeTab().client();
    await second.init();
    vi.spyOn(first.tab.storage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    tokenRequest.mockReturnValueOnce(
      Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 3600 }),
    );
    await expect(first.client.refreshToken()).rejects.toThrow('Quota exceeded');
    expect(first.client.getTokens()?.refresh_token).toBe('refresh-1');
    expect([...first.tab.storage.values.keys()].some(key => key.startsWith('gigaid:session:'))).toBe(false);
    await vi.waitFor(() => expect(second.getTokens()?.refresh_token).toBe('refresh-1'));
  });

  it('reports a peer cache-write failure after accepting and notifying the newer token state', async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);
    const failure = new DOMException('Quota exceeded', 'QuotaExceededError');
    vi.spyOn(secondTab.storage, 'setItem').mockImplementation(() => {
      throw failure;
    });
    const listener = vi.fn();
    second.subscribe(listener);
    tokenRequest.mockReturnValueOnce(
      Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 3600 }),
    );
    await first.client.refreshToken();
    await vi.waitFor(() => expect(second.getTokens()?.refresh_token).toBe('refresh-1'));
    expect(reportError).toHaveBeenCalledWith(failure);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ reason: 'refresh', remote: true }));
    expect([...secondTab.storage.values.keys()].some(key => key.startsWith('gigaid:session:'))).toBe(false);
  });

  it('reports local storage failures while completing shared and server logout', async () => {
    const first = await authenticate();
    const second = makeTab().client();
    await second.init();
    const localListener = vi.fn();
    const remoteListener = vi.fn();
    first.client.subscribe(localListener);
    second.subscribe(remoteListener);
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);
    const failure = new DOMException('Storage denied', 'SecurityError');
    const remove = vi.spyOn(first.tab.storage, 'removeItem').mockImplementation(() => {
      throw failure;
    });
    await first.client.logout();
    expect(first.client.getTokens()).toBeUndefined();
    await vi.waitFor(() => expect(second.getTokens()).toBeUndefined());
    expect(localListener).toHaveBeenCalledWith(expect.objectContaining({ reason: 'logout', remote: false }));
    expect(remoteListener).toHaveBeenCalledWith(expect.objectContaining({ reason: 'logout', remote: true }));
    expect(reportError).toHaveBeenCalledWith(failure);
    expect(first.tab.location.href).toBe(options.postLogoutRedirectUri);
    expect(revocationRequest.mock.calls[0][0].get('token')).toBe('refresh-0');
    remove.mockRestore();
    first.tab.location.href = options.redirectUri;
    await first.client.login();
    expect(new URL(first.tab.location.href).pathname).toBe('/auth/system/openid/auth');
  });

  it('reports subscriber failures without preventing other listeners or peer updates', async () => {
    const first = await authenticate();
    const second = makeTab().client();
    await second.init();
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);
    const failure = new Error('Consumer subscriber failed');
    first.client.subscribe(() => {
      throw failure;
    });
    const listener = vi.fn();
    first.client.subscribe(listener);
    tokenRequest.mockReturnValueOnce(
      Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 3600 }),
    );
    await first.client.refreshToken();
    expect(reportError).toHaveBeenCalledWith(failure);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ reason: 'refresh', remote: false }));
    await vi.waitFor(() => expect(second.getTokens()?.refresh_token).toBe('refresh-1'));
  });

  it('revokes the current login refresh token after synchronizing a stale tab', async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();
    const previousIdToken = second.getTokens()?.id_token;
    secondTab.pause();

    await first.client.login();
    const authorization = new URL(first.tab.location.href);
    first.tab.location.href = `${options.redirectUri}?code=next-code&state=${authorization.searchParams.get('state')}`;
    tokenRequest.mockReturnValueOnce(
      issueTokens(
        authorization.searchParams.get('nonce'),
        { access_token: 'new-login', refresh_token: 'new-login-refresh' },
        'other-user',
      ),
    );
    await first.client.handleRedirectCallback();
    const currentIdToken = first.client.getTokens()?.id_token;
    expect(currentIdToken).toBeTruthy();
    expect(currentIdToken).not.toBe(previousIdToken);
    expect(second.getTokens()?.id_token).toBe(previousIdToken);

    for (const channel of TestBroadcastChannel.channels) {
      if (channel.owner === secondTab.id) channel.paused = false;
    }
    await second.logout();
    expect(secondTab.location.href).toBe(options.postLogoutRedirectUri);
    expect(revocationRequest).toHaveBeenCalledTimes(1);
    expect(revocationRequest.mock.calls[0][0].get('token')).toBe('new-login-refresh');
  });

  it('does not resurrect the session when logout is requested during a pending refresh', async () => {
    const first = await authenticate();
    const second = makeTab().client();
    await second.init();
    let release!: (value: Response) => void;
    tokenRequest.mockReturnValueOnce(
      new Promise<Response>(resolve => {
        release = resolve;
      }),
    );
    const refreshing = first.client.refreshToken();
    const settledRefresh = refreshing.catch(() => undefined);
    await vi.waitFor(() => expect(tokenRequest).toHaveBeenCalledTimes(2));
    const loggingOut = second.logout();
    expect(second.getTokens()).toBeUndefined();
    release(
      Response.json({ access_token: 'late', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 3600 }),
    );
    await Promise.all([settledRefresh, loggingOut]);
    expect(revocationRequest).toHaveBeenCalledTimes(1);
    expect(revocationRequest.mock.calls[0][0].get('token')).toBe('refresh-1');
    await vi.waitFor(() => expect(first.client.getTokens()).toBeUndefined());
    expect(second.getTokens()).toBeUndefined();
    await first.client.init();
    expect(first.client.getTokens()).toBeUndefined();
  });

  it('revokes the rotated token when this same tab logs out during its own refresh', async () => {
    const first = await authenticate();
    const second = makeTab().client();
    await second.init();
    let release!: (value: Response) => void;
    tokenRequest.mockReturnValueOnce(
      new Promise(resolve => {
        release = resolve;
      }),
    );
    const refreshing = first.client.refreshToken();
    const outcome = refreshing.catch((error: unknown) => error);
    await vi.waitFor(() => expect(tokenRequest).toHaveBeenCalledTimes(2));

    const loggingOut = first.client.logout();
    expect(first.client.getTokens()).toBeUndefined();
    expect(revocationRequest).not.toHaveBeenCalled();
    release(
      Response.json({ access_token: 'late', refresh_token: 'refresh-late', token_type: 'Bearer', expires_in: 3600 }),
    );
    await loggingOut;

    expect(await outcome).toBeInstanceOf(Error);
    expect(revocationRequest).toHaveBeenCalledTimes(1);
    expect(revocationRequest.mock.calls[0][0].get('token')).toBe('refresh-late');
    await vi.waitFor(() => expect(second.getTokens()).toBeUndefined());
    expect(first.client.getTokens()).toBeUndefined();
    expect(first.tab.location.href).toBe(options.postLogoutRedirectUri);
  });

  it('revokes a pending callback result without publishing a successful login to other tabs', async () => {
    const firstTab = makeTab();
    const first = firstTab.client();
    await first.login();
    const authorization = new URL(firstTab.location.href);
    firstTab.location.href = `${options.redirectUri}?code=code&state=${authorization.searchParams.get('state')}`;
    const callbackUrl = firstTab.location.href;
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();
    const localListener = vi.fn();
    const remoteListener = vi.fn();
    first.subscribe(localListener);
    second.subscribe(remoteListener);
    let release!: (response: Response) => void;
    tokenRequest.mockReturnValueOnce(
      new Promise(resolve => {
        release = resolve;
      }),
    );
    const callback = first.handleRedirectCallback();
    const callbackOutcome = callback.catch((error: unknown) => error);
    await vi.waitFor(() => expect(tokenRequest).toHaveBeenCalledTimes(1));

    const logout = first.logout();
    expect(first.getTokens()).toBeUndefined();
    expect(revocationRequest).not.toHaveBeenCalled();
    expect(firstTab.location.href).toBe(callbackUrl);
    release(issueTokens(authorization.searchParams.get('nonce'), { refresh_token: 'callback-refresh' }));
    await logout;

    expect(await callbackOutcome).toBeInstanceOf(Error);
    expect(revocationRequest).toHaveBeenCalledTimes(1);
    expect(revocationRequest.mock.calls[0][0].get('token')).toBe('callback-refresh');
    await vi.waitFor(() => expect(remoteListener).toHaveBeenCalled());
    expect(localListener).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'logout', remote: false }));
    expect(remoteListener).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'logout', remote: true }));
    expect(first.getTokens()).toBeUndefined();
    expect(second.getTokens()).toBeUndefined();
    expect(firstTab.location.href).toBe(options.postLogoutRedirectUri);
    expect(secondTab.location.assign).not.toHaveBeenCalled();
    expect(JSON.stringify([...secondTab.storage.values.values()])).not.toContain('callback-refresh');
  });

  it('still clears and notifies peers when revocation fails, without redirecting the initiating tab', async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();
    const listener = vi.fn();
    second.subscribe(listener);
    revocationRequest.mockRejectedValueOnce(new TypeError('Network unavailable'));

    await expect(first.client.logout()).rejects.toThrow('Network unavailable');
    await vi.waitFor(() => expect(second.getTokens()).toBeUndefined());
    expect(first.client.getTokens()).toBeUndefined();
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ reason: 'logout', remote: true }));
    expect(first.tab.location.href).toBe(options.redirectUri);
    expect(secondTab.location.assign).not.toHaveBeenCalled();
    expect(JSON.stringify([...secondTab.storage.values.values()])).not.toContain('refresh-0');
  });

  it('serializes simultaneous logout in two tabs without revoking the same token twice', async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();

    await Promise.all([first.client.logout(), second.logout()]);

    expect(revocationRequest).toHaveBeenCalledTimes(1);
    expect(revocationRequest.mock.calls[0][0].get('token')).toBe('refresh-0');
    expect(first.client.getTokens()).toBeUndefined();
    expect(second.getTokens()).toBeUndefined();
    expect(first.tab.location.href).toBe(options.postLogoutRedirectUri);
    expect(secondTab.location.href).toBe(options.postLogoutRedirectUri);
  });

  it("invalidates another tab's pending PKCE transaction on logout", async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    await second.init();
    await second.login();
    const authorization = new URL(secondTab.location.href);
    expect([...secondTab.storage.values.keys()].some(key => key.startsWith('gigaid:login:'))).toBe(true);
    await first.client.logout();
    await vi.waitFor(() => expect(second.getTokens()).toBeUndefined());
    expect([...secondTab.storage.values.keys()].some(key => key.startsWith('gigaid:login:'))).toBe(false);
    secondTab.location.href = `${options.redirectUri}?code=old-code&state=${authorization.searchParams.get('state')}`;
    await expect(second.handleRedirectCallback()).rejects.toThrow(/no pending login/);
    expect(tokenRequest).toHaveBeenCalledTimes(1);
  });

  it('stops a pending login navigation when another tab logs out', async () => {
    const first = await authenticate();
    const secondTab = makeTab();
    const second = secondTab.client();
    const fetchProvider = globalThis.fetch;
    let releaseDiscovery!: () => void;
    let discoveryStarted = false;
    const discovery = new Promise<void>(resolve => {
      releaseDiscovery = resolve;
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/.well-known/openid-configuration')) {
        discoveryStarted = true;
        await discovery;
      }
      return fetchProvider(input, init);
    });
    const pendingLogin = second.login();
    const rejected = pendingLogin.catch((error: unknown) => error);
    await vi.waitFor(() => expect(discoveryStarted).toBe(true));
    await first.client.logout();
    releaseDiscovery();
    expect(await rejected).toMatchObject({ message: expect.stringMatching(/login is no longer valid/) });
    expect(secondTab.location.assign).not.toHaveBeenCalled();
    expect([...secondTab.storage.values.keys()].some(key => key.startsWith('gigaid:login:'))).toBe(false);
    expect(tokenRequest).toHaveBeenCalledTimes(1);
  });

  it('allows an explicit new login after this client has logged out', async () => {
    const first = await authenticate();
    await first.client.logout();
    first.tab.location.href = options.redirectUri;
    await first.client.login();
    const authorization = new URL(first.tab.location.href);
    expect(authorization.pathname).toBe('/auth/system/openid/auth');
    first.tab.location.href = `${options.redirectUri}?code=new-code&state=${authorization.searchParams.get('state')}`;
    tokenRequest.mockReturnValueOnce(
      issueTokens(authorization.searchParams.get('nonce'), { access_token: 'new-login' }),
    );
    await first.client.handleRedirectCallback();
    expect(first.client.getTokens()?.access_token).toBe('new-login');
  });

  it('accepts a new callback after an earlier logout retained by another live tab', async () => {
    const first = await authenticate();
    await first.client.logout();
    const secondTab = makeTab();
    const beforeRedirect = secondTab.client();
    await beforeRedirect.login();
    const authorization = new URL(secondTab.location.href);
    beforeRedirect.dispose();
    secondTab.location.href = `${options.redirectUri}?code=new-code&state=${authorization.searchParams.get('state')}`;
    const callbackClient = secondTab.client();
    tokenRequest.mockReturnValueOnce(
      issueTokens(authorization.searchParams.get('nonce'), { access_token: 'new-login' }),
    );

    await expect(callbackClient.handleRedirectCallback()).resolves.toMatchObject({ access_token: 'new-login' });
    await vi.waitFor(() => expect(first.client.getTokens()?.access_token).toBe('new-login'));
    expect(callbackClient.getTokens()).toEqual(first.client.getTokens());
    expect(tokenRequest).toHaveBeenCalledTimes(2);
  });

  it('rejects a late refresh response after disposal without publishing it to other tabs', async () => {
    const first = await authenticate();
    const second = makeTab().client();
    await second.init();
    let release!: (value: Response) => void;
    tokenRequest.mockReturnValueOnce(
      new Promise<Response>(resolve => {
        release = resolve;
      }),
    );
    const pending = first.client.refreshToken();
    const rejected = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(tokenRequest).toHaveBeenCalledTimes(2));
    first.client.dispose();
    release(
      Response.json({ access_token: 'late', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 3600 }),
    );
    expect(await rejected).toMatchObject({ message: expect.stringMatching(/session changed|disposed/) });
    expect(first.client.getTokens()).toBeUndefined();
    expect(second.getTokens()?.access_token).toBe('access-0');
  });

  it('keeps different client, redirect URI, issuer and scope sessions separate', async () => {
    const first = await authenticate();
    for (const override of [
      { clientId: 'another-client' },
      { redirectUri: 'https://partner.example/other-callback' },
      { authBaseUrl: 'https://other-id.example' },
      { scope: 'openid profile' },
    ]) {
      const other = makeTab().client(override);
      await other.init();
      expect(other.getTokens()).toBeUndefined();
    }
    const sameScopes = makeTab().client({ scope: 'offline_access openid openid' });
    await sameScopes.init();
    expect(sameScopes.getTokens()).toEqual(first.client.getTokens());
    expect(tokenRequest).toHaveBeenCalledTimes(1);
  });

  it('detaches channels and lifecycle listeners when disposed', async () => {
    const first = await authenticate();
    const add = vi.spyOn(first.tab.window, 'addEventListener');
    const remove = vi.spyOn(first.tab.window, 'removeEventListener');
    const documentRemove = vi.spyOn(first.tab.document, 'removeEventListener');
    const second = first.tab.client();
    await second.init();
    second.dispose();
    expect(remove).toHaveBeenCalledWith('pageshow', expect.any(Function));
    expect(documentRemove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(add).toHaveBeenCalledWith('pageshow', expect.any(Function));
    first.client.dispose();
    expect(TestBroadcastChannel.channels.size).toBe(0);
    first.tab.wake();
    expect(TestBroadcastChannel.channels.size).toBe(0);
  });

  it.each([
    {
      capability: 'BroadcastChannel',
      disable(tab: ReturnType<typeof makeTab>) {
        vi.stubGlobal('BroadcastChannel', undefined);
        Object.assign(tab.window, { BroadcastChannel: undefined });
      },
    },
    {
      capability: 'Web Locks',
      disable(tab: ReturnType<typeof makeTab>) {
        Object.assign(tab.window.navigator, { locks: undefined });
      },
    },
  ])('fails explicitly when tab sync lacks $capability', async ({ disable }) => {
    const tab = makeTab();
    tab.select();
    disable(tab);
    await expect(async () => {
      const client = new GigaIDAuthClient(options);
      clients.push(client);
      await client.init();
    }).rejects.toThrow(/BroadcastChannel|Web Locks|locks|synchroniz|syncTabs/i);
    expect(tokenRequest).not.toHaveBeenCalled();
  });
});
