import { passkey } from '@better-auth/passkey';
import { APIError, getSessionFromCtx } from 'better-auth/api';

import { signInNotAllowed } from './ownership-hooks.js';

const PASSKEY_SIGN_IN_PATHS = new Set([
  '/passkey/generate-authenticate-options',
  '/passkey/verify-authentication',
  '/passkey/authenticate',
]);

/** Passkeys for the relying party at `rpOrigin`, also accepted from `relatedOrigins` (HTTPS only, via /.well-known/webauthn). */
export function appPasskey(rpOrigin: string, relatedOrigins: string[]): ReturnType<typeof passkey> {
  return passkey({
    rpID: new URL(rpOrigin).hostname,
    rpName: 'Open Game Maker',
    origin: [rpOrigin, ...relatedOrigins.filter((origin) => origin.startsWith('https:'))],
  });
}

/**
 * A passkey is bound to one relying party, and Safari refuses another host's rpId, so each HTTPS preview signs in with
 * passkeys of its own (#3400): passkey requests from a listed preview go to its own auth instance, the rest to none.
 */
export function previewPasskeyRouter<T>(previewOrigins: string[], make: (origin: string) => T) {
  const previews = previewOrigins
    .filter((origin) => origin.startsWith('https:'))
    .map((origin) => ({ origin, host: new URL(origin).host, auth: make(origin) }));
  return (request: Request): T | undefined => {
    if (!new URL(request.url).pathname.startsWith('/auth/passkey/')) return undefined;
    // A same-origin GET carries no Origin header; the preview proxy names its host in X-Forwarded-Host.
    const origin = request.headers.get('origin');
    const host = request.headers.get('x-forwarded-host');
    return previews.find((preview) => (origin ? preview.origin === origin : preview.host === host))?.auth;
  };
}

export async function guardPasskeyManagement(
  ctx: Parameters<typeof getSessionFromCtx>[0],
  isAllowed: (email: string) => boolean,
): Promise<void> {
  // The session-create hook enforces the allowlist when a passkey starts a new session.
  if (PASSKEY_SIGN_IN_PATHS.has(ctx.path)) return;
  const session = await getSessionFromCtx(ctx, { disableCookieCache: true, disableRefresh: true });
  if (!session || !isAllowed(session.user.email)) throw signInNotAllowed();

  // Account names the user it shows: as `context` on the options request, so a switched cookie is refused before the
  // password manager saves a credential, and as a header on verification.
  const expectedUserId =
    ctx.path === '/passkey/generate-register-options'
      ? ctx.query?.context
      : ctx.path === '/passkey/verify-registration'
        ? ctx.headers?.get('x-ogm-expected-user-id')
        : undefined;
  if (expectedUserId && session.user.id !== expectedUserId) {
    throw new APIError('CONFLICT', {
      code: 'ACCOUNT_CHANGED',
      message: 'The signed-in account changed. Reload this page to try again.',
    });
  }
}
