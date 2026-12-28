import type { AppDeps } from './types.js';

/** The app and internal previews authorized by the authentication configuration. */
export function isTrustedAppOrigin(config: AppDeps['config'], origin: string): boolean {
  if (!URL.canParse(config.appOrigin)) return false;
  return new URL(config.appOrigin).origin === origin || (config.previewOrigins ?? []).includes(origin);
}

export function isPublicApiRequest(config: AppDeps['config'], requestUrl: string): boolean {
  return !!config.publicApiOrigin && new URL(requestUrl).host === new URL(config.publicApiOrigin).host;
}

/** What goes before the path of a picture. Prod serves none itself: its addresses are complete (#3723). */
export function publicResourceRoot(config: AppDeps['config'], request: Request): string {
  return !config.production && isPublicApiRequest(config, request.url) ? config.publicApiOrigin! : '';
}

/** Preserve the origin of the same-origin preview proxy in absolute media links. */
export function resourceOrigin(config: AppDeps['config'], request: Request): string {
  return isPublicApiRequest(config, request.url) ? config.publicApiOrigin! : appPageOrigin(config, request);
}

/** The app a page link leads back to: the preview the request came from, otherwise the public app. */
export function appPageOrigin(config: AppDeps['config'], request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get('x-forwarded-host');
  const preview = config.previewOrigins?.find((origin) => {
    const previewUrl = new URL(origin);
    return previewUrl.origin === url.origin || previewUrl.host === host;
  });
  return preview ?? config.appOrigin;
}
