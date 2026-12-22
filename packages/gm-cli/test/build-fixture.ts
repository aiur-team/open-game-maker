import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers.js';

export const manifest = {
  id: 'fixture',
  sdk: '*',
  title: 'Fixture',
  inputs: { actions: { jump: 'button' }, icons: { jump: 'jump' } },
  presentation: { orientation: 'landscape', minLogical: { w: 640, h: 480 }, fit: 'fixed' },
  view: 'side',
  dimension: '2d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: ['select'],
  gizmos: {},
  saves: false,
  overrides: { aliases: {}, retired: [] },
};
export const design = { schemaVersion: 1, globals: {}, entities: {} };

/** A game dir whose `pnpm build` writes the given files into dist/ (or exits 1 when `fail`). */
export function game(files: Record<string, unknown>, fail = false, includePublishFiles = true): string {
  files = includePublishFiles
    ? { 'index.html': '<script src="./assets/main.js"></script>', 'credits.json': {}, ...files }
    : files;
  const cwd = tempDir('gm-build-');
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'fixture', scripts: { build: 'node build.mjs' } }));
  writeFileSync(
    join(cwd, 'build.mjs'),
    [
      "import { mkdirSync, writeFileSync } from 'node:fs';",
      "mkdirSync('dist/design', { recursive: true });",
      ...Object.entries(files).map(
        ([file, value]) =>
          `writeFileSync('dist/${file}', ${JSON.stringify(typeof value === 'string' ? value : JSON.stringify(value))});`,
      ),
      fail ? "console.error('bundle exploded'); process.exit(1);" : '',
    ].join('\n'),
  );
  return cwd;
}
