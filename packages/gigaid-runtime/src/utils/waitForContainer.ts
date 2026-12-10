import type { RenderButtonOptions, RenderButtonResult } from '../types/index.js';

// Maximum allowed container wait time: 1 hour.
const MAX_TIMEOUT_MS = 60 * 60 * 1000;

function isHTMLElement(element: Element | null): element is HTMLElement {
  const constructor =
    element?.ownerDocument?.defaultView?.HTMLElement ?? (typeof HTMLElement === 'undefined' ? undefined : HTMLElement);

  return Boolean(constructor && element instanceof constructor);
}

function waitForSelector(container: string, timeoutMs: number, signal?: AbortSignal): Promise<RenderButtonResult> {
  return new Promise(resolve => {
    let settled = false;
    const cleanup: (() => void)[] = [];

    const finish = (result: RenderButtonResult) => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup.forEach(dispose => dispose());
      resolve(result);
    };

    const onAbort = () => finish({ ok: false, error: 'aborted' });
    const observer = new MutationObserver(() => {
      const match = document.querySelector(container);

      if (match) {
        finish(isHTMLElement(match) ? { ok: true, container: match } : { ok: false, error: 'invalid-container' });
      }
    });

    cleanup.push(() => observer.disconnect());
    observer.observe(document, { childList: true, subtree: true, attributes: true });
    const timeout = setTimeout(() => finish({ ok: false, error: 'container-not-found' }), timeoutMs);
    cleanup.push(() => clearTimeout(timeout));
    signal?.addEventListener('abort', onAbort, { once: true });
    cleanup.push(() => signal?.removeEventListener('abort', onAbort));

    if (signal?.aborted) {
      onAbort();
    }
  });
}

/** Resolves expected lookup failures without rejecting the caller's promise. */
export function waitForContainer({
  container,
  timeoutMs = 5000,
  signal,
}: Pick<RenderButtonOptions, 'container' | 'timeoutMs' | 'signal'>): Promise<RenderButtonResult> {
  if (signal?.aborted) {
    return Promise.resolve({ ok: false, error: 'aborted' });
  }

  if (typeof container !== 'string') {
    return Promise.resolve(
      isHTMLElement(container) ? { ok: true, container } : { ok: false, error: 'invalid-container' },
    );
  }

  if (typeof document === 'undefined') {
    return Promise.resolve({ ok: false, error: 'dom-unavailable' });
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > MAX_TIMEOUT_MS) {
    return Promise.resolve({ ok: false, error: 'invalid-timeout' });
  }

  let element: Element | null;

  try {
    element = document.querySelector(container);
  } catch {
    return Promise.resolve({ ok: false, error: 'invalid-selector' });
  }

  if (element) {
    return Promise.resolve(
      isHTMLElement(element) ? { ok: true, container: element } : { ok: false, error: 'invalid-container' },
    );
  }

  if (timeoutMs === 0) {
    return Promise.resolve({ ok: false, error: 'container-not-found' });
  }

  return waitForSelector(container, timeoutMs, signal);
}
