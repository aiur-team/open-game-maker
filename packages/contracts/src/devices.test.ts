import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { PairClaimRequestSchema, PairJsonSchema, devicesPath } from './devices.js';

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/devices/${name}.json`, import.meta.url), 'utf8'));
}

describe('handheld pairing contracts', () => {
  it('round-trips the pairing file and encodes individual device URLs', () => {
    const input = fixture('pair-json');
    expect(PairJsonSchema.parse(input)).toEqual(input);
    expect(devicesPath()).toBe('/me/devices');
    expect(devicesPath('one/two')).toBe('/me/devices/one%2Ftwo');
  });

  it('accepts canonical 32-byte public keys and rejects alternative or truncated encodings', () => {
    const request = PairClaimRequestSchema.parse(fixture('pair-claim.request'));
    for (const publicKey of [request.publicKey.slice(1), `${request.publicKey.slice(1)}B`]) {
      const result = PairClaimRequestSchema.safeParse({ ...request, publicKey });
      expect(result.error?.issues).toEqual([expect.objectContaining({ path: ['publicKey'] })]);
    }
  });
});
