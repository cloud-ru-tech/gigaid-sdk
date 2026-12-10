import * as oauth from 'oauth4webapi';

import {
  type AuthSession,
  type GigaIDAuthChangeEvent,
  GigaIDAuthChangeReason,
  type GigaIDAuthOptions,
  type GigaIDTokens,
} from '../types/auth.js';
import type { AuthConfig } from '../types/authOAuth.js';
import type { AuthSyncState } from '../types/authSync.js';
import { reportAuthError } from '../utils/errors.js';
import {
  createAuthConfig,
  createDiscovery,
  createLoginRequest,
  exchangeCode,
  refreshAuthSession,
  revokeAuthSession,
} from './oauth/index.js';
import { clearAuthSession, readAuthSession, writeAuthSession } from './sessionStorage.js';
import { AuthTabSync } from './tabSync.js';

export {
  GigaIDAuthChangeReason,
  type GigaIDAuthCacheLocation,
  type GigaIDAuthChangeEvent,
  type GigaIDAuthOptions,
  type GigaIDTokens,
} from '../types/index.js';

export class GigaIDAuthClient {
  private readonly config: AuthConfig;
  private readonly getServer: () => Promise<oauth.AuthorizationServer>;
  private session?: AuthSession;
  private readonly browser = typeof window === 'undefined' ? undefined : window;
  private readonly writer = oauth.generateRandomState();
  private state?: AuthSyncState;
  private tabs?: AuthTabSync;
  private readonly listeners = new Set<(event: GigaIDAuthChangeEvent) => void>();
  private disposed = false;
  private loggingOut = false;
  private sessionLoaded = false;
  private initializing?: Promise<void>;
  private completingLogin?: Promise<GigaIDTokens>;
  private refreshing?: Promise<GigaIDTokens>;
  private logoutRequest?: Promise<void>;
  private logoutTokens?: GigaIDTokens;
  private generation = 0;

  constructor(options: GigaIDAuthOptions) {
    this.config = createAuthConfig(options);
    this.getServer = createDiscovery(this.config.issuer);
  }

  private get storage(): Storage | undefined {
    return this.browser?.sessionStorage;
  }

  private getBrowser(): Window {
    if (!this.browser) throw new Error('GigaID: a browser context is required');
    return this.browser;
  }

  init(): Promise<void> {
    if (this.initializing) return this.initializing;
    const pending = this.initialize().finally(() => {
      if (this.initializing === pending) this.initializing = undefined;
    });
    this.initializing = pending;

    return pending;
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('GigaID: client is disposed');
    if (this.loggingOut) throw new Error('GigaID: logout is in progress');
  }

  private loadSession({ allowCacheFailure = false } = {}): void {
    this.assertActive();
    if (!this.sessionLoaded) {
      if (this.config.sessionKey) {
        try {
          // Retain ordering metadata on callback, but never restore its previous tokens.
          this.state = readAuthSession(this.config.sessionKey, this.storage);
        } catch (error) {
          if (allowCacheFailure) {
            reportAuthError(error);
          } else {
            if (error instanceof SyntaxError) clearAuthSession(this.config.sessionKey, this.storage);
            throw error;
          }
        }
        this.session = this.isCallback() ? undefined : this.state?.session;
      }
      this.sessionLoaded = true;
    }
    if (this.config.options.syncTabs && this.config.sessionKey && !this.tabs) {
      this.tabs = new AuthTabSync(
        this.config.sessionKey,
        () => this.state,
        state => this.acceptState(state, true),
      );
    }
  }

  private withSessionLock<T>(callback: () => Promise<T>): Promise<T> {
    this.loadSession();
    const run = async () => {
      this.assertActive();
      return callback();
    };

    return this.tabs ? this.tabs.runExclusive(run) : run();
  }

  private async initialize(): Promise<void> {
    await this.withSessionLock(async () => {
      await this.getServer();
      if (this.disposed || this.loggingOut) return;
      const session = this.session;
      if (!this.config.sessionKey || this.isCallback() || !session) return;
      if (session.expiresAt !== undefined && session.expiresAt > Date.now()) return;
      if (!session.tokens.refresh_token) {
        this.setSession(undefined, GigaIDAuthChangeReason.Expired);
        return;
      }
      try {
        await (this.tabs ? this.refresh() : this.refreshToken());
      } catch (error) {
        if (error instanceof oauth.ResponseBodyError && error.error === 'invalid_grant' && !this.session) return;
        throw error;
      }
    });
  }

  private isCallback(): boolean {
    if (!this.browser) return false;
    const current = new URL(this.browser.location.href);
    const expected = new URL(this.config.options.redirectUri);
    return (
      current.origin === expected.origin &&
      current.pathname === expected.pathname &&
      (current.searchParams.has('code') || current.searchParams.has('error'))
    );
  }

  private acceptState(state: AuthSyncState, remote: boolean): void {
    if (this.disposed) return;
    const accountChanged = Boolean(this.session && state.session && this.session.subject !== state.session.subject);
    const remoteLogout = remote && state.reason === GigaIDAuthChangeReason.Logout;
    if (remoteLogout) this.generation++;
    this.state = state;
    this.sessionLoaded = true;
    // Keep the latest rotated token for revocation; getTokens() hides it during logout.
    this.session = state.session;
    try {
      if (this.config.sessionKey && (!this.loggingOut || !state.session)) {
        if (state.session || this.config.options.syncTabs) {
          writeAuthSession(this.config.sessionKey, state, this.storage);
        } else clearAuthSession(this.config.sessionKey, this.storage);
      }
    } finally {
      try {
        if (remoteLogout) this.storage?.removeItem(this.config.transactionKey);
      } finally {
        if (!this.loggingOut || state.reason === GigaIDAuthChangeReason.Logout) {
          this.notifySessionChange(state, remote, accountChanged);
        }
      }
    }
  }

  private notifySessionChange(state: AuthSyncState, remote: boolean, accountChanged: boolean): void {
    const event: GigaIDAuthChangeEvent = {
      reason: state.reason,
      tokens: state.session?.tokens,
      remote,
      accountChanged,
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        reportAuthError(error);
      }
    }
  }

  private setSession(session: AuthSession | undefined, reason: GigaIDAuthChangeReason): void {
    const state: AuthSyncState = {
      revision: Math.max(Date.now(), (this.state?.revision ?? 0) + 1),
      writer: this.writer,
      session,
      reason,
    };
    try {
      this.acceptState(state, false);
    } finally {
      // Rotation/logout must reach peers even if this tab cannot persist its own snapshot.
      this.tabs?.publish(state);
    }
  }

  subscribe(listener: (event: GigaIDAuthChangeEvent) => void): () => void {
    this.assertActive();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.disposed = true;
    this.generation++;
    this.tabs?.dispose();
    this.listeners.clear();
    this.session = undefined;
    this.logoutTokens = undefined;
  }

  async login(): Promise<void> {
    this.loadSession();
    // Remember an existing logout marker before starting a new explicit login.
    await this.tabs?.synchronize();
    this.assertActive();
    const generation = this.generation;
    const server = await this.getServer();
    const { url, transaction } = await createLoginRequest(server, this.config);
    this.assertActive();
    if (generation !== this.generation) throw new Error('GigaID: login is no longer valid');
    this.getBrowser().sessionStorage.setItem(this.config.transactionKey, JSON.stringify(transaction));
    this.getBrowser().location.assign(url.href);
  }

  async handleRedirectCallback(): Promise<GigaIDTokens> {
    if (this.completingLogin) return this.completingLogin;
    const pending = this.withSessionLock(() => this.completeLogin()).finally(() => {
      if (this.completingLogin === pending) this.completingLogin = undefined;
    });
    this.completingLogin = pending;
    return pending;
  }

  private async completeLogin(): Promise<GigaIDTokens> {
    const generation = ++this.generation;
    const server = await this.getServer();
    const session = await exchangeCode(server, this.config, this.getBrowser());
    if (this.loggingOut && !this.disposed) {
      // A code exchange already in flight can issue tokens that must also be revoked.
      this.logoutTokens = session.tokens;
      throw new Error('GigaID: logout is in progress');
    }
    if (generation !== this.generation) throw new Error('GigaID: login is no longer valid');
    this.refreshing = undefined;
    this.setSession(session, GigaIDAuthChangeReason.Login);
    return session.tokens;
  }

  getTokens(): GigaIDTokens | undefined {
    return this.loggingOut ? undefined : this.session?.tokens;
  }

  refreshToken(): Promise<GigaIDTokens> {
    if (this.refreshing) return this.refreshing;
    const pending = this.refreshWithSessionLock().finally(() => {
      if (this.refreshing === pending) this.refreshing = undefined;
    });
    this.refreshing = pending;
    return pending;
  }

  private async refreshWithSessionLock(): Promise<GigaIDTokens> {
    this.loadSession();
    const requestedSession = this.session;
    return this.withSessionLock(async () => {
      if (requestedSession && this.session?.id !== requestedSession.id) {
        throw new Error('GigaID: session changed before refresh');
      }
      // Another tab may have rotated this session while this call waited for the lock.
      if (
        requestedSession &&
        this.session !== requestedSession &&
        this.session &&
        this.session.expiresAt !== undefined &&
        this.session.expiresAt > Date.now()
      )
        return this.session.tokens;
      return this.refresh();
    });
  }

  private async refresh(): Promise<GigaIDTokens> {
    const session = this.session;
    if (!session?.tokens.refresh_token) throw new Error('GigaID: no refresh token');
    const server = await this.getServer();
    let refreshed: AuthSession;
    try {
      refreshed = await refreshAuthSession(server, this.config, session);
    } catch (error) {
      if (error instanceof oauth.ResponseBodyError && error.error === 'invalid_grant' && session === this.session) {
        this.setSession(undefined, GigaIDAuthChangeReason.Expired);
      }
      throw error;
    }
    if (session !== this.session) throw new Error('GigaID: session changed during refresh');
    this.setSession(refreshed, GigaIDAuthChangeReason.Refresh);
    // Logout needs the rotated token, but the waiting request must not replay with it.
    if (this.loggingOut) throw new Error('GigaID: logout is in progress');
    return refreshed.tokens;
  }

  logout(): Promise<void> {
    if (this.logoutRequest) return this.logoutRequest;
    const pending = this.revokeAndLogout().finally(() => {
      if (this.logoutRequest === pending) this.logoutRequest = undefined;
    });
    this.logoutRequest = pending;
    return pending;
  }

  private clearLogoutSession(): void {
    this.session = undefined;
    this.logoutTokens = undefined;
    this.refreshing = undefined;
    try {
      try {
        this.setSession(undefined, GigaIDAuthChangeReason.Logout);
      } finally {
        this.storage?.removeItem(this.config.transactionKey);
      }
    } catch (error) {
      reportAuthError(error);
    }
  }

  private async revokeAndLogout(): Promise<void> {
    this.loadSession({ allowCacheFailure: true });
    this.generation++;
    this.loggingOut = true;
    try {
      if (this.config.sessionKey) clearAuthSession(this.config.sessionKey, this.storage);
    } catch (error) {
      // Local cleanup failure must not prevent shared and server-side logout.
      reportAuthError(error);
    }
    let cleared = false;
    const revoke = async () => {
      try {
        if (this.disposed) throw new Error('GigaID: client is disposed');
        const tokens = this.logoutTokens ?? this.session?.tokens;
        if (tokens) {
          const server = await this.getServer();
          if (this.disposed) throw new Error('GigaID: client is disposed');
          await revokeAuthSession(server, this.config, tokens);
        }
      } finally {
        cleared = true;
        this.clearLogoutSession();
      }
    };
    try {
      if (this.tabs) await this.tabs.runExclusive(revoke);
      else {
        // In memory/per-tab mode there is no shared lock to wait for in-flight token requests.
        await Promise.allSettled([this.refreshing, this.completingLogin]);
        await revoke();
      }
      if (this.disposed) throw new Error('GigaID: client is disposed');
      if (this.config.options.postLogoutRedirectUri) {
        this.getBrowser().location.assign(this.config.options.postLogoutRedirectUri);
      }
    } finally {
      if (!cleared) this.clearLogoutSession();
      this.loggingOut = false;
    }
  }
}
