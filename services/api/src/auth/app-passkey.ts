import { passkey } from '@better-auth/passkey';

/** The app's passkeys. HTTPS previews use them as related origins: the web deploy lists those in /.well-known/webauthn. */
export function appPasskey(appOrigin: string, previewOrigins: string[]): ReturnType<typeof passkey> {
  return passkey({
    rpID: new URL(appOrigin).hostname,
    rpName: 'Open Game Maker',
    origin: [appOrigin, ...previewOrigins.filter((origin) => origin.startsWith('https:'))],
  });
}
