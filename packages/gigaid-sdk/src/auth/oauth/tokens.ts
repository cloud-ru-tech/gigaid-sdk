import * as oauth from 'oauth4webapi';

import type { AuthSession, GigaIDTokens, LoginTransaction } from '../../types/auth.js';
import type { AuthConfig } from '../../types/authOAuth.js';

function getTokenExpiresAt(tokens: GigaIDTokens, receivedAt: number): number | undefined {
  if (tokens.expires_in === undefined) return undefined;
  const expiresAt = receivedAt + tokens.expires_in * 1000;
  return Number.isFinite(expiresAt) ? expiresAt : undefined;
}

export async function exchangeCode(
  server: oauth.AuthorizationServer,
  config: AuthConfig,
  browser: Window,
): Promise<AuthSession> {
  const url = new URL(browser.location.href);
  const expected = new URL(config.options.redirectUri);

  if (url.origin !== expected.origin || url.pathname !== expected.pathname) {
    throw new Error('GigaID: unexpected callback URL');
  }

  const stored = browser.sessionStorage.getItem(config.transactionKey);

  if (!stored) throw new Error('GigaID: no pending login in this tab');

  const tx: LoginTransaction = JSON.parse(stored);

  if (!tx.state || url.searchParams.get('state') !== tx.state) throw new Error('GigaID: callback state mismatch');

  browser.sessionStorage.removeItem(config.transactionKey);

  if (Date.now() - tx.created > 15 * 60_000) throw new Error('GigaID: login expired');

  const parameters = oauth.validateAuthResponse(server, config.client, url.searchParams, tx.state);
  const response = await oauth.authorizationCodeGrantRequest(
    server,
    config.client,
    oauth.None(),
    parameters,
    config.options.redirectUri,
    tx.verifier,
  );
  const receivedAt = Date.now();
  const tokens = await oauth.processAuthorizationCodeResponse(server, config.client, response, {
    expectedNonce: tx.nonce,
    requireIdToken: true,
  });
  await oauth.validateApplicationLevelSignature(server, response);
  const subject = oauth.getValidatedIdTokenClaims(tokens)?.sub;

  if (!subject) throw new Error('GigaID: login is no longer valid');

  return {
    id: oauth.generateRandomState(),
    tokens: Object.freeze(tokens),
    subject,
    nonce: tx.nonce,
    expiresAt: getTokenExpiresAt(tokens, receivedAt),
  };
}

export async function refreshAuthSession(
  server: oauth.AuthorizationServer,
  config: AuthConfig,
  session: AuthSession,
): Promise<AuthSession> {
  const refreshToken = session.tokens.refresh_token;

  if (!refreshToken) throw new Error('GigaID: no refresh token');

  const response = await oauth.refreshTokenGrantRequest(server, config.client, oauth.None(), refreshToken);
  const receivedAt = Date.now();
  const result = await oauth.processRefreshTokenResponse(server, config.client, response);

  if (result.id_token) {
    await oauth.validateApplicationLevelSignature(server, response);
    const claims = oauth.getValidatedIdTokenClaims(result);

    if (claims?.sub !== session.subject || (claims.nonce !== undefined && claims.nonce !== session.nonce)) {
      throw new Error('GigaID: refreshed ID token does not match the session');
    }
  }

  const tokens = Object.freeze({
    ...result,
    scope: result.scope ?? session.tokens.scope,
    id_token: result.id_token ?? session.tokens.id_token,
    refresh_token: result.refresh_token ?? refreshToken,
  });

  return { ...session, tokens, expiresAt: getTokenExpiresAt(result, receivedAt) };
}
