import { ConfigError } from '@ogm/config';

export function publicApiSettings(appValue: string, apiValue?: string, domainValue?: string) {
  if (apiValue === undefined && domainValue === undefined) return undefined;
  if (!apiValue || !domainValue)
    throw new ConfigError('api', [apiValue ? 'OGM_AUTH_COOKIE_DOMAIN' : 'OGM_PUBLIC_API_ORIGIN'], []);

  const api = new URL(apiValue);
  const app = new URL(appValue);
  const domain = domainValue.replace(/^\./u, '').toLowerCase();
  const inDomain = (url: URL) => url.hostname === domain || url.hostname.endsWith(`.${domain}`);
  if (api.protocol !== 'https:' || api.origin !== apiValue.replace(/\/$/u, '') || api.hostname === app.hostname) {
    throw new ConfigError(
      'api',
      [],
      [{ name: 'OGM_PUBLIC_API_ORIGIN', reason: 'must be a bare HTTPS origin on its own host' }],
    );
  }
  if (app.protocol !== 'https:' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(domain) || !inDomain(app) || !inDomain(api)) {
    throw new ConfigError(
      'api',
      [],
      [{ name: 'OGM_AUTH_COOKIE_DOMAIN', reason: 'must cover the HTTPS app and API hostnames' }],
    );
  }
  return { origin: api.origin, domain: `.${domain}` };
}

export function publicAssetOrigin(appValue: string, assetValue?: string): string | undefined {
  if (!assetValue) return undefined;
  const asset = new URL(assetValue);
  if (
    asset.protocol !== 'https:' ||
    asset.origin !== assetValue.replace(/\/$/u, '') ||
    asset.hostname === new URL(appValue).hostname
  ) {
    throw new ConfigError(
      'api',
      [],
      [{ name: 'OGM_PUBLIC_ASSET_ORIGIN', reason: 'must be a bare HTTPS origin on its own host' }],
    );
  }
  return asset.origin;
}
