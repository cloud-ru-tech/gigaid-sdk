import type { Client } from 'oauth4webapi';

import type { GigaIDAuthOptions, LoginTransaction } from './auth.js';

export type AuthConfig = {
  readonly options: Readonly<GigaIDAuthOptions>;
  readonly issuer: URL;
  readonly client: Client;
  readonly scope: string;
  readonly transactionKey: string;
  readonly sessionKey?: string;
};

export type AuthLoginRequest = {
  url: URL;
  transaction: LoginTransaction;
};
