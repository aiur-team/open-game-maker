import { describe, expect, it } from 'vitest';

import { validateIdentityEnv } from '../src/app/identity-env.js';

const address = 'https://studio.example.test';
const key = 'k'.repeat(32);

describe('the settings for passing requests on to the studio (#4734)', () => {
  it('starts without them, with both, and with one of them, which is off', () => {
    for (const env of [
      {},
      { OGM_STUDIO_API_URL: address },
      { OGM_STUDIO_STATEMENT_KEY: key },
      { OGM_STUDIO_API_URL: address, OGM_STUDIO_STATEMENT_KEY: key },
      { OGM_STUDIO_API_URL: 'http://127.0.0.1:14000' },
    ])
      expect(() => validateIdentityEnv(env)).not.toThrow();
  });

  it('refuses a short key and an address that is not https, and never prints the key', () => {
    expect(() => validateIdentityEnv({ OGM_STUDIO_STATEMENT_KEY: 'k'.repeat(31) })).toThrow(
      /OGM_STUDIO_STATEMENT_KEY(?!.*kkkk)/u,
    );
    expect(() => validateIdentityEnv({ OGM_STUDIO_API_URL: 'http://studio.example.test' })).toThrow(
      /OGM_STUDIO_API_URL/u,
    );
  });
});
