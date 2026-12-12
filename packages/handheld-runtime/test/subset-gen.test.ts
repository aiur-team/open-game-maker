import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('keeps the native limits and unsupported API message synchronized with the SDK', () => {
  const generator = fileURLToPath(new URL('../scripts/gen-subset.mjs', import.meta.url));
  const header = new URL('../src/bind/subset_gen.h', import.meta.url);
  expect(execFileSync(process.execPath, [generator], { encoding: 'utf8' })).toBe(readFileSync(header, 'utf8'));
});
