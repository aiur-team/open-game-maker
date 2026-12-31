import { createHash, randomInt } from 'node:crypto';

import { isFitShortCode, SHORT_CODE_ALPHABET, SHORT_CODE_LENGTH } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';

const TRIES = 20;

const draw = (): string =>
  Array.from({ length: SHORT_CODE_LENGTH }, () => SHORT_CODE_ALPHABET[randomInt(SHORT_CODE_ALPHABET.length)]).join('');

function drawFit(): string {
  // One draw in six fits.
  for (;;) {
    const code = draw();
    if (isFitShortCode(code)) return code;
  }
}

/** A code of the app's short links that nothing holds yet. Call it in the transaction that stores the code. */
export function newShortCode(isTaken: (code: string) => boolean, next: () => string = drawFit): string {
  for (let tries = 0; tries < TRIES; tries += 1) {
    const code = next();
    if (!isTaken(code)) return code;
  }
  throw new HttpError(503, 'short_codes_unavailable');
}

/** The code that always belongs to this name, so the studio and production agree on it without telling each other. */
export function derivedShortCode(name: string): string {
  for (let round = 0; ; round += 1) {
    const digest = createHash('sha256').update(`${name}:${round}`).digest();
    const code = Array.from(
      digest.subarray(0, SHORT_CODE_LENGTH),
      (byte) => SHORT_CODE_ALPHABET[byte % SHORT_CODE_ALPHABET.length],
    ).join('');
    if (isFitShortCode(code)) return code;
  }
}
