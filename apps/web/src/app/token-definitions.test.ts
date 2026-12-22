import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

const read = (folder: string, name: RegExp) =>
  readdirSync(resolve(process.cwd(), folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => name.test(file))
    .map((file) => ({ file, text: readFileSync(resolve(process.cwd(), folder, file), 'utf8') }));

/* The browser drops a declaration whose name nothing defines, and says nothing: a button simply has no ring. */
it('defines every custom property that a stylesheet reads without a fallback', () => {
  const styles = read('src', /\.css$/).map(({ file, text }) => ({ file, text: text.replace(/\/\*[\s\S]*?\*\//g, '') }));
  const code = [...read('src', /(?<!\.test)\.tsx?$/), ...read('vendor', /\.m?js$/)];
  /* `--name: value` in CSS and markup; `'--name': value` or `setProperty('--name', value)` in code. */
  const set = /(?<![\w-])(--[\w-]+)(?:\s*:|['"](?: as string\])?\s*[:,])/g;
  const defined = new Set(
    [...styles, ...read('public', /\.css$/), ...code].flatMap(({ text }) =>
      [...text.matchAll(set)].map(([, name]) => name),
    ),
  );
  const missing = styles.flatMap(({ file, text }) =>
    [...text.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)]
      .filter(([, name]) => !defined.has(name))
      .map(([, name]) => `${file}: ${name}`),
  );
  expect(missing).toEqual([]);
});
