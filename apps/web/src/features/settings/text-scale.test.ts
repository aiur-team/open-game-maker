import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { expect, it } from 'vitest';

const root = resolve(process.cwd(), 'src');

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? cssFiles(join(dir, entry.name)) : entry.name.endsWith('.css') ? [join(dir, entry.name)] : [],
  );
}

// #3405: Text size in app Settings scales all app text together, so no app font size may be a fixed length.
it('every app font size follows the Text size setting', () => {
  const fixed = cssFiles(root).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/(?:^|[;{\s])(?:font-size|font)\s*:\s*([^;{}]+);/g)]
      .filter(([, value]) => /\d(?:px|rem)\b/.test(value!) && !value!.includes('--ogm-text-scale'))
      .map(([declaration]) => `${relative(root, file)}: ${declaration.trim()}`),
  );
  expect(fixed).toEqual([]);
});
