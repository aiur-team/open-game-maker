import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

it('defines every catalogue token the styles use without a fallback', () => {
  const sourceRoot = resolve(process.cwd(), 'src');
  const css = readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.css'))
    .map((file) => readFileSync(resolve(sourceRoot, file), 'utf8'))
    .join('\n');
  const defined = new Set([...css.matchAll(/(--catalogue-[\w-]+)\s*:/g)].map(([, name]) => name));
  const used = new Set([...css.matchAll(/var\((--catalogue-[\w-]+)\)/g)].map(([, name]) => name));
  expect([...used].filter((name) => !defined.has(name))).toEqual([]);
});
