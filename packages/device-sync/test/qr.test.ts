import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';

import { b64uDecode, b64uEncode, canonicalize, verifyRecord } from '../src/device.js';
import { encodeScoreClaim, scoreClaimQr, scoreClaimUrl } from '../src/qr.js';
import { decodeScoreClaim, MAX_SCORE_CLAIM_PAYLOAD_LENGTH } from '../src/qr-decode.js';
import { makeStore } from './fixture.js';

const appOrigin = 'https://ogm.example';

function signedBest() {
  const { store, scope: fixtureScope } = makeStore();
  const scope = {
    ...fixtureScope,
    gameId: 'g_12345678-1234-4123-8123-123456789abc',
    build: 'build_01J00000000000000000000000',
    release: 'rel_01J00000000000000000000001',
  };
  store.appendScore({ ...scope, board: 'high', value: 42 });
  const score = store.appendScore({
    ...scope,
    board: 'high',
    player: 'Mía 🐸',
    value: 48_210,
    run: { durationMs: 19_972, mode: '練習', seed: -99, bonus: 12 },
  });
  return { score, store };
}

describe('score claim QR', () => {
  it('preserves the record signature and canonical receipt, including metadata and the chain link', () => {
    const { score, store } = signedBest();
    const restored = decodeScoreClaim(encodeScoreClaim(score));
    expect(restored).toStrictEqual(score);
    expect(canonicalize(restored)).toBe(canonicalize(score));
    expect(verifyRecord(restored, store.identity.signer.publicKey)).toBe(true);
    expect(restored.prev).not.toBe('');
  });

  it('preserves optional fields when no release or run metadata was recorded', () => {
    const { store, scope } = makeStore();
    const score = store.appendScore({ ...scope, release: undefined, board: 'high', value: 10 });
    expect(decodeScoreClaim(encodeScoreClaim(score))).toStrictEqual(score);
  });

  it('scans the generated modules back into the phone URL and original score', () => {
    const { score } = signedBest();
    const matrix = scoreClaimQr(appOrigin, score);
    const quietZone = 4;
    const modulePixels = 4;
    const size = (matrix.length + quietZone * 2) * modulePixels;
    const rgba = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (matrix[Math.floor(y / modulePixels) - quietZone]?.[Math.floor(x / modulePixels) - quietZone]) {
          const offset = (y * size + x) * 4;
          rgba.fill(0, offset, offset + 3);
        }
      }
    }

    const scanned = jsQR(rgba, size, size);
    expect(scanned?.data).toBe(scoreClaimUrl(`${appOrigin}/`, score));
    const url = new URL(scanned!.data);
    expect(url.origin).toBe(appOrigin);
    expect(url.pathname).toBe('/s');
    expect(url.search).toBe('');
    expect(decodeScoreClaim(url.hash.slice(1))).toStrictEqual(score);
  });

  it('rejects malformed, unsigned, oversized and unknown-version input', () => {
    const { score } = signedBest();
    const payload = encodeScoreClaim(score);
    const unknownVersion = b64uDecode(payload);
    unknownVersion[0] = 2;
    expect(() => decodeScoreClaim(b64uEncode(unknownVersion))).toThrow();
    for (const malformed of [
      '',
      '%%%_',
      `${payload}=`,
      payload.slice(0, -8),
      'A'.repeat(MAX_SCORE_CLAIM_PAYLOAD_LENGTH + 1),
    ]) {
      expect(() => decodeScoreClaim(malformed)).toThrow();
    }
    expect(() => encodeScoreClaim({ ...score, sig: undefined })).toThrow();
    expect(() => encodeScoreClaim({ ...score, id: `${score.device}:0` })).toThrow();
    const run = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`stat${i}`, 'x'.repeat(64)]));
    expect(() => encodeScoreClaim({ ...score, run })).toThrow(/too large/);
  });

  it('requires a plain app origin for the scan destination', () => {
    const { score } = signedBest();
    for (const origin of [
      'javascript:alert(1)',
      `${appOrigin}/api/v1`,
      `${appOrigin}?redirect=/`,
      'https://user@ogm.example',
      'https://K.example',
      'https://ſ.example',
    ]) {
      expect(() => scoreClaimUrl(origin, score)).toThrow();
    }
  });
});
