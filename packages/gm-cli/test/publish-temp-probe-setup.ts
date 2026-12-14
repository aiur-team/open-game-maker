import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default function setup(): () => Promise<void> {
  return async () => {
    const root = tmpdir();
    const observed = join(root, 'probe-late-write');
    writeFileSync(join(root, 'probe-teardown-started'), 'ready');
    for (let attempt = 0; attempt < 1_000 && !existsSync(observed); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!existsSync(observed)) throw new Error('timed-out worker did not resume during global teardown');
  };
}
