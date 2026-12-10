import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { GigaIdButton } from '@cloud-ru/gigaid-sdk';

import type { RenderButtonOptions, RenderButtonResult } from './types/index.js';
import { waitForContainer } from './utils/waitForContainer.js';

const roots = new WeakMap<HTMLElement, Root>();

/** Finds the container and requests a React render of the visual-only button. */
export async function renderButton({
  container,
  locale = 'ru',
  theme = 'light',
  timeoutMs,
  signal,
}: RenderButtonOptions): Promise<RenderButtonResult> {
  const result = await waitForContainer({ container, timeoutMs, signal });

  if (!result.ok) {
    return result;
  }

  if (signal?.aborted) {
    return { ok: false, error: 'aborted' };
  }

  let root = roots.get(result.container);

  if (!root) {
    root = createRoot(result.container);
    roots.set(result.container, root);
  }

  root.render(createElement(GigaIdButton, { locale, theme }));

  return result;
}
