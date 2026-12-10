import * as oauth from 'oauth4webapi';

import type { AuthConfig, AuthLoginRequest } from '../../types/authOAuth.js';
import { parseHttpsUrl } from '../../utils/http.js';

export async function createLoginRequest(
  server: oauth.AuthorizationServer,
  config: AuthConfig,
): Promise<AuthLoginRequest> {
  const url = parseHttpsUrl(server.authorization_endpoint, 'authorization_endpoint');
  const verifier = oauth.generateRandomCodeVerifier();
  const challenge = await oauth.calculatePKCECodeChallenge(verifier);
  const transaction = {
    state: oauth.generateRandomState(),
    nonce: oauth.generateRandomNonce(),
    verifier,
    created: Date.now(),
  };
  const params = {
    client_id: config.options.clientId,
    redirect_uri: config.options.redirectUri,
    response_type: 'code',
    scope: config.scope,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state: transaction.state,
    nonce: transaction.nonce,
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

  if (config.options.lang) url.searchParams.set('ui_locales', config.options.lang);
  if (config.options.theme) url.searchParams.set('theme', config.options.theme);

  return { url, transaction };
}
