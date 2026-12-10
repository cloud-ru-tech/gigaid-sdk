import type { TokenEndpointResponse } from 'oauth4webapi';

export type GigaIDAuthCacheLocation = 'memory' | 'sessionstorage';

export type GigaIDAuthOptions = {
  /** HTTPS GigaID origin (uses /auth/system/openid) or the full HTTPS issuer URL, without credentials, query or fragment. */
  authBaseUrl: string;
  clientId: string;
  /** Registered absolute HTTPS callback URL, without credentials or fragment. HTTP localhost is not supported. */
  redirectUri: string;
  /** Absolute HTTPS destination after successful logout, without credentials or fragment. Omit to stay on the current page. */
  postLogoutRedirectUri?: string;
  scope?: string;
  lang?: string;
  theme?: string;
  /** Token storage. Default: memory. sessionstorage restores this tab's session in init(). */
  cacheLocation?: GigaIDAuthCacheLocation;
  /** Share a session between same-origin tabs. Requires sessionstorage, BroadcastChannel and Web Locks. */
  syncTabs?: boolean;
};

export type GigaIDTokens = TokenEndpointResponse;

export enum GigaIDAuthChangeReason {
  Login = 'login',
  Refresh = 'refresh',
  Logout = 'logout',
  Expired = 'expired',
}

export type GigaIDAuthChangeEvent = {
  reason: GigaIDAuthChangeReason;
  tokens?: GigaIDTokens;
  remote: boolean;
  /** Both sessions exist and their subjects differ. Initial login and logout return false. */
  accountChanged: boolean;
};

export type AuthSession = {
  id: string;
  tokens: GigaIDTokens;
  subject: string;
  nonce: string;
  expiresAt?: number;
};

export type LoginTransaction = {
  state: string;
  verifier: string;
  nonce: string;
  created: number;
};
