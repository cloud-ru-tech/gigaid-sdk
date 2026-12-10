import { type AuthSyncMessage, AuthSyncMessageType, type AuthSyncState } from '../types/authSync.js';
import { reportAuthError } from '../utils/errors.js';
import { parseAuthSyncState } from './sessionStorage.js';

const SYNC_WAIT_MS = 100;

export function isNewerAuthState(incoming: AuthSyncState, current: AuthSyncState | undefined): boolean {
  return (
    !current ||
    incoming.revision > current.revision ||
    (incoming.revision === current.revision && incoming.writer > current.writer)
  );
}

/** Coordinates live same-origin tabs. Messages are deliberately not a durable shared cache. */
export class AuthTabSync {
  private readonly channel: BroadcastChannel;
  private readonly locks: LockManager;
  private readonly page: Window;
  private readonly document: Document;
  private readonly lockName: string;
  private readonly abort = new AbortController();
  private readonly pending = new Map<string, (error?: Error) => void>();
  private disposed = false;

  constructor(
    namespace: string,
    private readonly getState: () => AuthSyncState | undefined,
    private readonly acceptState: (state: AuthSyncState) => void,
  ) {
    if (
      typeof window === 'undefined' ||
      typeof BroadcastChannel === 'undefined' ||
      typeof navigator === 'undefined' ||
      typeof navigator.locks?.request !== 'function'
    ) {
      throw new Error('GigaID: syncTabs requires BroadcastChannel and Web Locks in a secure browser context');
    }

    this.page = window;
    this.document = window.document;
    this.locks = navigator.locks;
    this.lockName = `gigaid:auth-lock:${namespace}`;
    this.channel = new BroadcastChannel(`gigaid:auth-tabs:${namespace}`);
    this.channel.addEventListener('message', this.onMessage);
    this.page.addEventListener('pageshow', this.onWake);
    this.document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('GigaID: tab synchronization is disposed');
  }

  private send(message: AuthSyncMessage): void {
    this.assertActive();
    this.channel.postMessage(message);
  }

  private readonly onMessage = (event: MessageEvent<unknown>): void => {
    if (this.disposed || typeof event.data !== 'object' || event.data === null) return;
    const message = event.data as Record<string, unknown>;
    try {
      if (message.type === AuthSyncMessageType.Request && typeof message.requestId === 'string') {
        this.send({
          type: AuthSyncMessageType.Snapshot,
          requestId: message.requestId,
          state: this.getState(),
        });
        return;
      }
      if (
        message.type !== AuthSyncMessageType.Update &&
        !(
          message.type === AuthSyncMessageType.Snapshot &&
          typeof message.requestId === 'string' &&
          this.pending.has(message.requestId)
        )
      ) {
        return;
      }
      const state = parseAuthSyncState(message.state);
      if (state && isNewerAuthState(state, this.getState())) this.acceptState(state);
    } catch (error) {
      reportAuthError(error);
    }
  };

  private readonly onWake = (): void => {
    // Wake-up only reconciles snapshots; it does not start a background token request or login.
    this.synchronize().catch((error: unknown) => {
      if (!this.disposed) reportAuthError(error);
    });
  };

  private readonly onVisibilityChange = (): void => {
    if (this.document.visibilityState === 'visible') this.onWake();
  };

  publish(state: AuthSyncState): void {
    this.send({ type: AuthSyncMessageType.Update, state });
  }

  synchronize(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('GigaID: tab synchronization is disposed'));
    const requestId = crypto.randomUUID();
    return new Promise<void>((resolve, reject) => {
      // Collect all responsive peers rather than taking the first (possibly stale) snapshot.
      const timer = setTimeout(() => this.pending.get(requestId)?.(), SYNC_WAIT_MS);
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        if (error) reject(error);
        else resolve();
      };
      this.pending.set(requestId, finish);
      try {
        this.send({ type: AuthSyncMessageType.Request, requestId });
      } catch (error) {
        finish(error instanceof Error ? error : new Error('GigaID: tab synchronization failed'));
      }
    });
  }

  async runExclusive<T>(callback: () => Promise<T>): Promise<T> {
    this.assertActive();
    return this.locks.request(this.lockName, { signal: this.abort.signal }, async () => {
      // Always request a fresh snapshot after acquiring the lock: a waiting tab may have an old RT.
      await this.synchronize();
      this.assertActive();
      return await callback();
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    this.page.removeEventListener('pageshow', this.onWake);
    this.document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.channel.removeEventListener('message', this.onMessage);
    this.channel.close();
    for (const finish of this.pending.values()) finish(new Error('GigaID: tab synchronization is disposed'));
  }
}
