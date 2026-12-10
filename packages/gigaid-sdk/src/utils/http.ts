/** HTTPS URL suitable for a browser OAuth redirect or endpoint. */
export function isHttpUrl(url: URL): boolean {
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
}

export function parseHttpsUrl(value: string | undefined, name: string): URL {
  if (!value) throw new Error(`GigaID: missing ${name}`);
  const url = new URL(value);
  if (!isHttpUrl(url)) throw new Error(`GigaID: invalid ${name}`);
  return url;
}
