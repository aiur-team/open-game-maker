import { execFileSync } from 'node:child_process';
import { it } from 'vitest';

it('resolves contract families and keeps internal files private', () => {
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
        import assert from 'node:assert/strict';

        for (const [subpath, path] of [
          ['', 'dist/index.js'],
          ['/browser', 'dist/browser.js'],
          ['/transport', 'dist/transport.js'],
          ['/health', 'dist/health.js'],
          ['/room', 'dist/room.js'],
          ['/future-family', 'dist/future-family.js'],
          ['/schemas/health.v1.json', 'schemas/health.v1.json'],
          ['/fixtures/health.v1.json', 'fixtures/health.v1.json'],
        ]) {
          assert.equal(import.meta.resolve('@ogm/contracts' + subpath), new URL(path, import.meta.url).href);
        }

        for (const path of ['index', 'card.generated', 'binary', 'bin/validate-cards', 'internal/helper']) {
          assert.throws(() => import.meta.resolve('@ogm/contracts/' + path), {
            code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
          });
        }
      `,
    ],
    { cwd: new URL('../', import.meta.url) },
  );
});
