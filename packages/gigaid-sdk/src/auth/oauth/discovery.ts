import * as oauth from 'oauth4webapi';

export function createDiscovery(issuer: URL): () => Promise<oauth.AuthorizationServer> {
  let discovery: Promise<oauth.AuthorizationServer> | undefined;

  async function requestDiscovery(): Promise<oauth.AuthorizationServer> {
    const response = await oauth.discoveryRequest(issuer);
    return oauth.processDiscoveryResponse(issuer, response);
  }

  async function loadDiscovery(): Promise<oauth.AuthorizationServer> {
    try {
      return await requestDiscovery();
    } catch (error: unknown) {
      discovery = undefined;
      throw error;
    }
  }

  return () => {
    if (!discovery) {
      discovery = loadDiscovery();
    }

    return discovery;
  };
}
