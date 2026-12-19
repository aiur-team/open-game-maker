import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('defines every board token the app uses, so no board control turns transparent (#2957)', () => {
  const root = resolve(import.meta.dirname, '../..');
  const css = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.css'))
    .map((file) => readFileSync(resolve(root, file), 'utf8'))
    .join('\n');
  const used = css.match(/(?<=var\()--[a-z]+-art-\d+(?=\))/gu) ?? [];
  const defined = new Set(css.match(/--[a-z]+-art-\d+(?=:)/gu));
  expect(used.length).toBeGreaterThan(0);
  expect([...new Set(used)].filter((token) => !defined.has(token))).toEqual([]);
});
