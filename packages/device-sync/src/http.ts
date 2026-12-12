export function deviceEndpoint(apiBase: string, path: string): string {
  if (!/^https?:\/\/[^\s/?#@\\]+(?:\/[^\s?#\\]*)?$/.test(apiBase)) throw new TypeError('Invalid device API base');
  return `${apiBase.replace(/\/+$/, '')}${path}`;
}
