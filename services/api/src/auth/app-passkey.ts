import { passkey } from '@better-auth/passkey';
import { APIError, getSessionFromCtx } from 'better-auth/api';

import { signInNotAllowed } from './ownership-hooks.js';

const PASSKEY_SIGN_IN_PATHS = new Set([
  '/passkey/generate-authenticate-options',
  '/passkey/verify-authentication',
  '/passkey/authenticate',
]);

/** The app's passkeys. HTTPS previews use them as related origins: the web deploy lists those in /.well-known/webauthn. */
export function appPasskey(appOrigin: string, previewOrigins: string[]): ReturnType<typeof passkey> {
  return passkey({
    rpID: new URL(appOrigin).hostname,
    rpName: 'Open Game Maker',
    origin: [appOrigin, ...previewOrigins.filter((origin) => origin.startsWith('https:'))],
  });
}

export async function guardPasskeyManagement(
  ctx: Parameters<typeof getSessionFromCtx>[0],
  isAllowed: (email: string) => boolean,
): Promise<void> {
  // The session-create hook enforces the allowlist when a passkey starts a new session.
  if (PASSKEY_SIGN_IN_PATHS.has(ctx.path)) return;
  const session = await getSessionFromCtx(ctx, { disableCookieCache: true, disableRefresh: true });
  if (!session || !isAllowed(session.user.email)) throw signInNotAllowed();

  const expectedUserId = ctx.headers?.get('x-ogm-expected-user-id');
  if (ctx.path === '/passkey/verify-registration' && expectedUserId && session.user.id !== expectedUserId) {
    throw new APIError('CONFLICT', {
      code: 'ACCOUNT_CHANGED',
      message: 'The signed-in account changed. Reload Settings to try again.',
    });
  }
}
