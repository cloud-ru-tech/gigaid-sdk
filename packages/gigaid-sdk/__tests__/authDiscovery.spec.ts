// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDiscovery } from '../src/auth/oauth/discovery';

const issuer = new URL('https://id.example/auth/system/openid');
const metadata = {
  issuer: issuer.href,
  authorization_endpoint: issuer.href + '/auth',
  token_endpoint: issuer.href + '/token',
  jwks_uri: issuer.href + '/certs',
};

describe('createDiscovery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shares an in-flight request and keeps the successful result cached', async () => {
    let resolveResponse!: (response: Response) => void;
    const response = new Promise<Response>(resolve => {
      resolveResponse = resolve;
    });
    const fetch = vi.fn<typeof globalThis.fetch>(() => response);
    vi.stubGlobal('fetch', fetch);
    const discover = createDiscovery(issuer);

    const first = discover();
    const second = discover();
    expect(second).toBe(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0][0])).toBe(issuer.href + '/.well-known/openid-configuration');

    resolveResponse(Response.json(metadata));
    await expect(first).resolves.toEqual(metadata);
    expect(discover()).toBe(first);
    await expect(second).resolves.toEqual(metadata);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { reason: 'rejection', fail: (error: Error) => Promise.reject(error) },
    {
      reason: 'synchronous throw',
      fail: (error: Error): Promise<Response> => {
        throw error;
      },
    },
  ])('retries after a request $reason and preserves the error', async ({ fail }) => {
    const error = new Error('Discovery unavailable');
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementationOnce(() => fail(error))
      .mockResolvedValue(Response.json(metadata));
    vi.stubGlobal('fetch', fetch);
    const discover = createDiscovery(issuer);

    const first = discover();
    expect(discover()).toBe(first);
    await expect(first).rejects.toBe(error);

    const retry = discover();
    expect(retry).not.toBe(first);
    await expect(retry).resolves.toEqual(metadata);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retries when discovery metadata fails issuer validation', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ ...metadata, issuer: 'https://other.example' }))
      .mockResolvedValueOnce(Response.json(metadata));
    vi.stubGlobal('fetch', fetch);
    const discover = createDiscovery(issuer);

    await expect(discover()).rejects.toThrow(/issuer/i);
    await expect(discover()).resolves.toEqual(metadata);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
