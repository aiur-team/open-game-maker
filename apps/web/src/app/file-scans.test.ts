import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

/*
 * Vitest keeps a compiled file until its text changes, except one that holds exactly `import.meta.glob(`. Written with a
 * type (`glob<Type>(`), a scan is kept too, and after a merge adds files every test still sees the old list.
 */
it('scans folders in the form that Vitest never keeps', () => {
  const sourceRoot = resolve(process.cwd(), 'src');
  const scans = readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => ({ file, text: readFileSync(resolve(sourceRoot, file), 'utf8') }))
    .filter(({ text }) => /import\.meta\.glob\b/.test(text));
  expect(scans.length).toBeGreaterThan(0);
  expect(scans.filter(({ text }) => !/import\.meta\.glob\(/.test(text)).map(({ file }) => file)).toEqual([]);
});
