import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Outside media URLs in Command fixtures never reach the network.
    globalSetup: ['../../scripts/test/temp-session.ts', 'test/migrated-db-global.ts'],
    setupFiles: [
      '../../scripts/test/temp-hooks.ts',
      '../../scripts/test/isolate-git-config.ts',
      'test/setup-migrated-db.ts',
      'test/setup-external-media.ts',
    ],
    // Every `makeApp()` scans the auth context, whose setup reads these names; values are test-only.
    env: {
      // Fixture remotes are folders, which the API itself never fetches from.
      GIT_ALLOW_PROTOCOL: 'file:https:ssh',
      OGM_APP_ORIGIN: 'https://makeopen.games',
      OGM_SESSION_SECRET: 'session-secret-for-tests-0123456789abcdef',
      OGM_WS_TOKEN_SECRET: 'ws-token-secret-for-tests-0123456789',
      OGM_ALLOWED_EMAILS: 'kim@example.com,sam@example.com,kit@example.com',
      OGM_MAINTAINER_EMAILS: '',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      SMTP_URL: '',
      SMTP_FROM: '',
      RESEND_API_KEY: '',
    },
    // The first Better Auth import in a worker takes several seconds.
    testTimeout: 20_000,
  },
});
