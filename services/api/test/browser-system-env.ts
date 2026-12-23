// `assetOrigin` alone is the proxied public app (#3305): /api and /auth through the app host, bytes on their own origin.
export type DirectApiFixture = {
  origin?: string;
  cookieDomain?: string;
  previewOrigin?: string;
  assetOrigin?: string;
  google?: boolean;
};
export const GOOGLE_CLIENT_ID = 'client-id.apps.googleusercontent.com';
export const SESSION_SECRET = 'local-test-session-secret-0123456789';

export function setBrowserSystemEnv(scratch: string, appOrigin: string, directApi?: DirectApiFixture): () => void {
  const overrides: Record<string, string> = {
    TMPDIR: scratch,
    OGM_APP_ORIGIN: appOrigin,
    OGM_SESSION_SECRET: SESSION_SECRET,
    OGM_WS_TOKEN_SECRET: 'local-test-websocket-secret-0123456789',
    OGM_ALLOWED_EMAILS: 'player@example.test,peer@example.test',
    OGM_MAINTAINER_EMAILS: '',
    GOOGLE_CLIENT_ID: directApi?.google ? GOOGLE_CLIENT_ID : '',
    GOOGLE_CLIENT_SECRET: directApi?.google ? 'client-secret' : '',
    SMTP_URL: '',
    SMTP_FROM: '',
    RESEND_API_KEY: '',
    OGM_PUBLIC_API_ORIGIN: directApi?.origin ?? '',
    OGM_AUTH_COOKIE_DOMAIN: directApi?.cookieDomain ?? '',
    OGM_PREVIEW_ORIGINS: directApi?.previewOrigin ?? '',
    OGM_PUBLIC_ASSET_ORIGIN: directApi?.assetOrigin ?? '',
  };
  // eslint-disable-next-line no-restricted-properties -- test-only auth setup reads its environment at startup.
  const testEnvironment = process.env;
  // HOME too: a live workspace is found through the home folder, so a test that seeds one moves it.
  const previous = Object.fromEntries([...Object.keys(overrides), 'HOME'].map((key) => [key, testEnvironment[key]]));
  Object.assign(testEnvironment, overrides);
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete testEnvironment[key];
      else testEnvironment[key] = value;
    }
  };
}
