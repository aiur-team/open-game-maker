import { Buffer } from 'node:buffer';
import { expect, it } from 'vitest';

import { b64uDecode, b64uEncode, utf8Decode, utf8Encode } from '../src/bytes.js';

it('matches Node UTF-8 for non-ASCII text and lone surrogates', () => {
  for (const text of ['é', '😀', '\u2028', '\ud800', '\udc00a\ud800']) {
    const encoded = utf8Encode(text);
    expect(Buffer.from(encoded)).toEqual(Buffer.from(text));
    expect(utf8Decode(encoded)).toBe(Buffer.from(text).toString());
  }
});

it('matches Node on one thousand deterministic binary inputs', () => {
  let state = 0x893dab17;
  for (let index = 0; index < 1000; index += 1) {
    const bytes = Uint8Array.from({ length: index % 80 }, () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state & 255;
    });
    const encoded = Buffer.from(bytes).toString('base64url');
    expect(b64uEncode(bytes)).toBe(encoded);
    expect(b64uDecode(encoded)).toEqual(bytes);
    expect(utf8Decode(bytes)).toBe(Buffer.from(bytes).toString());
  }
});

it('rejects padded, invalid, or ambiguous base64url tokens', () => {
  for (const value of ['YQ==', '+w', 'YQ\n', 'A', 'YR', 'AbD']) {
    expect(() => b64uDecode(value)).toThrow(TypeError);
  }
});
