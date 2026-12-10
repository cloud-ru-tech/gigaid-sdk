/** Surface errors from browser event handlers without interrupting session propagation. */
export function reportAuthError(error: unknown): void {
  if (typeof globalThis.reportError === 'function') globalThis.reportError(error);
  else console.error(error);
}
