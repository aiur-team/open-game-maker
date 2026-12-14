import { expect, it } from 'vitest';
import { decodeModuleSpecifier } from './module-specifier.js';

it.each([
  ['plain.js', 'plain.js'],
  [String.raw`./\x61\u0062\u{1f642}.js`, './ab🙂.js'],
  [String.raw`./quo\'te\\name.js`, "./quo'te\\name.js"],
  ['a\\\r\nb', 'ab'],
  [String.raw`./\xq0`, undefined],
  [String.raw`./\u{110000}`, undefined],
  [String.raw`./\01`, undefined],
])('decodes %s without evaluating it', (raw, expected) => {
  expect(decodeModuleSpecifier(raw)).toBe(expected);
});
