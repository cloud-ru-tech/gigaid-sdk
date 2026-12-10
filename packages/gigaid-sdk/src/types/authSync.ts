import type { AuthSession, GigaIDAuthChangeReason } from './auth.js';

export type AuthSyncState = {
  revision: number;
  writer: string;
  reason: GigaIDAuthChangeReason;
  session?: AuthSession;
};

export enum AuthSyncMessageType {
  Request = 'request',
  Snapshot = 'snapshot',
  Update = 'update',
}

export type AuthSyncMessage =
  | { type: AuthSyncMessageType.Request; requestId: string }
  | { type: AuthSyncMessageType.Snapshot; requestId: string; state?: AuthSyncState }
  | { type: AuthSyncMessageType.Update; state: AuthSyncState };
