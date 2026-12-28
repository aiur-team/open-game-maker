import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

it('loads in a browser: runtime contract imports come from @ogm/contracts/browser', () => {
  // The root entry reads files with node:fs; a game bundle importing it fails before its first frame.
  const runtimeRootImport = /^import (?!type )[^;]*from '@ogm\/contracts';/m;
  const sources = readdirSync(import.meta.dirname).filter((name) => /^[a-z-]+\.ts$/.test(name));
  expect(sources).toContain('scene-convert.ts');
  expect(
    sources.filter((name) => runtimeRootImport.test(readFileSync(join(import.meta.dirname, name), 'utf8'))),
  ).toEqual([]);
});
