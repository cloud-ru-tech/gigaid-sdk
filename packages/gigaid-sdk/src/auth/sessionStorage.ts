import { type AuthSession, GigaIDAuthChangeReason } from '../types/auth.js';
import type { AuthSyncState } from '../types/authSync.js';
import { areNonEmptyStrings, isNonEmptyString, isRecord } from '../utils/validation.js';

function isSession(value: unknown): value is AuthSession {
  if (!isRecord(value) || !isRecord(value.tokens)) return false;
  const { id, tokens, subject, nonce, expiresAt } = value;

  return (
    areNonEmptyStrings(id, subject, nonce, tokens.access_token, tokens.id_token) &&
    typeof tokens.token_type === 'string' &&
    tokens.token_type.toLowerCase() === 'bearer' &&
    (tokens.refresh_token === undefined || isNonEmptyString(tokens.refresh_token)) &&
    (tokens.scope === undefined || typeof tokens.scope === 'string') &&
    (tokens.expires_in === undefined ||
      (typeof tokens.expires_in === 'number' && Number.isFinite(tokens.expires_in) && tokens.expires_in >= 0)) &&
    (expiresAt === undefined || (typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt >= 0))
  );
}

export function parseAuthSyncState(value: unknown): AuthSyncState | undefined {
  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 0 ||
    !isNonEmptyString(value.writer) ||
    !Object.values(GigaIDAuthChangeReason).includes(value.reason as GigaIDAuthChangeReason)
  )
    return undefined;

  const reason = value.reason as GigaIDAuthChangeReason;
  const cleared = reason === GigaIDAuthChangeReason.Logout || reason === GigaIDAuthChangeReason.Expired;

  if (cleared ? value.session !== undefined : !isSession(value.session)) return undefined;
  const session = isSession(value.session)
    ? { ...value.session, tokens: Object.freeze({ ...value.session.tokens }) }
    : undefined;

  return { revision: value.revision as number, writer: value.writer, reason, session };
}

export function clearAuthSession(key: string, storage?: Storage): void {
  storage?.removeItem(key);
}

export function readAuthSession(key: string, storage?: Storage): AuthSyncState | undefined {
  const stored = storage?.getItem(key);
  if (stored == null) return undefined;

  const state = parseAuthSyncState(JSON.parse(stored));
  if (!state) clearAuthSession(key, storage);
  return state;
}

export function writeAuthSession(key: string, state: AuthSyncState, storage?: Storage): void {
  // A failed write must not leave the refresh token from before rotation in the cache.
  clearAuthSession(key, storage);
  storage?.setItem(key, JSON.stringify(state));
}
