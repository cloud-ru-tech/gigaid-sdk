import type { GigaIdLocale, GigaIdTheme } from '@cloud-ru/gigaid-sdk';

export type RenderButtonOptions = {
  /** Called when the button is clicked; connect auth.login() here to start authorization. */
  onClick?: () => void;
  container: string | HTMLElement;
  locale?: GigaIdLocale;
  theme?: GigaIdTheme;
  /** Maximum wait for a selector match, in milliseconds. Default: 5000; 0 disables waiting. */
  timeoutMs?: number;
  /** Cancels the pending wait. Does not unmount an already rendered button. */
  signal?: AbortSignal;
};

export type RenderButtonError =
  | 'container-not-found'
  | 'invalid-container'
  | 'invalid-selector'
  | 'invalid-timeout'
  | 'aborted'
  | 'dom-unavailable';

export type RenderButtonResult = { ok: true; container: HTMLElement } | { ok: false; error: RenderButtonError };
