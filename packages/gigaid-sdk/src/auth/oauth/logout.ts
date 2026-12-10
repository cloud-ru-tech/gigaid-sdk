import * as oauth from 'oauth4webapi';

import type { GigaIDTokens } from '../../types/auth.js';
import type { AuthConfig } from '../../types/authOAuth.js';

export async function revokeAuthSession(
  server: oauth.AuthorizationServer,
  config: AuthConfig,
  tokens: GigaIDTokens,
): Promise<void> {
  const response = await oauth.revocationRequest(
    server,
    config.client,
    oauth.None(),
    tokens.refresh_token ?? tokens.access_token,
    { additionalParameters: { token_type_hint: tokens.refresh_token ? 'refresh_token' : 'access_token' } },
  );
  await oauth.processRevocationResponse(response);
}
