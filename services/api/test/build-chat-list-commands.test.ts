import { expect, it, vi } from 'vitest';

import { listCommands } from '../src/build-chat/store.js';
import { makeDeps } from './helpers.js';

it('compiles the Command query once, because background loops read every job on every pass', () => {
  const deps = makeDeps();
  const prepare = vi.spyOn(deps.sqlite, 'prepare');

  for (const jobId of ['first', 'second', 'third']) expect(listCommands(deps.sqlite, jobId)).toEqual([]);

  expect(prepare).toHaveBeenCalledTimes(1);
});
