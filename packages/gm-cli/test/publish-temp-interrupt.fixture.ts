import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { inject, it } from 'vitest';

import { testTempDir as publishTempDir } from '../../../scripts/test/temp-directories.js';

it('interrupts its runner after creating a publish directory', async () => {
  publishTempDir('publish-interrupted-');
  writeFileSync(join(inject('testTempControlRoot'), 'probe-interrupt-ready'), 'ready');
  process.kill(process.ppid, 'SIGTERM');
  await new Promise(() => {});
}, 120_000);
