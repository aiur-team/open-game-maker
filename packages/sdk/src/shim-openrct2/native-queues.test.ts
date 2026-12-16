// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// eslint-disable-next-line no-restricted-properties -- optional local source checkout for this test fixture
const source = process.env.OGM_OPENRCT2_SRC;
const fixture = fileURLToPath(new URL('../../test/openrct2-job-queues.cpp', import.meta.url));

it.skipIf(!source)(
  'runs the patched native job queues on the calling thread',
  () => {
    const executable = join(mkdtempSync(join(tmpdir(), 'ogm-openrct2-queues-')), 'queues');
    execFileSync('g++', [
      '-std=c++20',
      '-pthread',
      '-D__EMSCRIPTEN__',
      '-I',
      source!,
      fixture,
      join(source!, 'openrct2/core/JobPool.cpp'),
      '-o',
      executable,
    ]);
    expect(() => execFileSync(executable)).not.toThrow();
  },
  30_000,
);
