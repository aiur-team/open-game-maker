import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

const launcher = fileURLToPath(new URL('../../pkg/miyoo/launch.sh', import.meta.url));
const exec = promisify(execFile);

it('flushes each trial boot attempt before launching the runtime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hx25-launch-'));
  const runtime = join(root, 'runtime');
  const bin = join(root, 'bin');
  try {
    await Promise.all([
      mkdir(bin),
      ...['0.3.0', '0.4.0'].map((version) => mkdir(join(runtime, version), { recursive: true })),
    ]);
    await Promise.all([
      writeFile(join(runtime, 'previous'), '0.3.0\n'),
      writeFile(join(runtime, 'current'), '0.4.0\n'),
      writeFile(join(runtime, 'pending'), '0\n0.4.0\n'),
      writeFile(join(runtime, '0.3.0', 'run.sh'), 'printf "fallback\\n" >> "$OGM_ROOT/order"\n'),
      writeFile(
        join(runtime, '0.4.0', 'run.sh'),
        `printf 'trial %s\\n' "$(head -n 1 "$OGM_ROOT/runtime/pending")" >> "$OGM_ROOT/order"
exit 1
`,
      ),
      writeFile(
        join(bin, 'sync'),
        `#!/bin/sh
printf 'sync %s %s\\n' "$(cat "$OGM_ROOT/runtime/current")" "$(head -n 1 "$OGM_ROOT/runtime/pending")" >> "$OGM_ROOT/order"
`,
        { mode: 0o755 },
      ),
    ]);

    await exec('sh', [launcher], {
      env: { ...env, OGM_ROOT: root, PATH: [bin, env.PATH].join(delimiter) },
      timeout: 3_000,
    });

    expect((await readFile(join(root, 'order'), 'utf8')).trimEnd().split('\n')).toEqual([
      'sync 0.4.0 1',
      'trial 1',
      'sync 0.4.0 2',
      'trial 2',
      'sync 0.3.0 2',
      'fallback',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  { reason: 'the card cannot record the rollback', current: '0.4.0', pending: '2\n0.4.0\n', blocked: 'bad.tmp' },
  { reason: 'the card cannot record a trial attempt', current: '0.4.0', pending: '0\n0.4.0\n', blocked: 'pending.tmp' },
  { reason: 'a completed rollback still has a legacy counter', current: '0.3.0', pending: '2\n' },
])('starts the fallback when $reason', async ({ current, pending, blocked }) => {
  const root = await mkdtemp(join(tmpdir(), 'hx25-launch-'));
  const runtime = join(root, 'runtime');
  try {
    await Promise.all(['0.3.0', '0.4.0'].map((version) => mkdir(join(runtime, version), { recursive: true })));
    await Promise.all([
      writeFile(join(runtime, '0.3.0', 'run.sh'), 'printf \'fallback:%s\\n\' "$OGM_SKIPPED_RUNTIME"\n'),
      writeFile(join(runtime, '0.4.0', 'run.sh'), "printf 'trial\\n'\n"),
      writeFile(join(runtime, 'previous'), '0.3.0\n'),
      writeFile(join(runtime, 'current'), `${current}\n`),
      writeFile(join(runtime, 'pending'), pending),
      blocked ? mkdir(join(runtime, blocked)) : writeFile(join(runtime, 'bad'), '0.4.0\n'),
    ]);

    const result = await exec('sh', [launcher], { env: { ...env, OGM_ROOT: root }, timeout: 3_000 });
    expect(result.stdout).toBe(`fallback:${blocked ? current : ''}\n`);
    await expect(readFile(join(runtime, 'pending'), 'utf8')).resolves.toBe(pending);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
