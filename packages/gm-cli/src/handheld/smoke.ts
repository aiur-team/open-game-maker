import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

import { PROFILES } from '@ogm/contracts';

import { unpackPak } from './pack.js';

const run = promisify(execFile);
const ticks = 300;
const memoryKiB = PROFILES.mini.budgets.peak! / 1024;

export async function smokePak(file: string, ogmrt: string) {
  const scratch = await mkdtemp(join(tmpdir(), 'ogm-pak-smoke-'));
  try {
    const root = join(scratch, 'pak');
    const { manifest: game } = await unpackPak(file, root);
    if (game.kind === 'rom') return { kind: 'rom' as const };
    const binary = resolve(ogmrt);
    try {
      if (!(await stat(binary)).isFile()) throw new Error('Expected a runtime executable');
      await access(binary, constants.X_OK);
    } catch {
      throw new Error(
        'ogmrt is unavailable. Set OGMRT_BIN to a built runtime, or run cmake --preset x86 && cmake --build --preset x86 in packages/handheld-runtime.',
      );
    }
    const { stdout } = await run(
      binary,
      [game.entry, '--ticks', String(ticks), '--logical', `${game.logical.w}x${game.logical.h}`, '--state-json'],
      { cwd: root, env: { OGM_MEM_KB: String(memoryKiB) }, timeout: 60_000, maxBuffer: 1 << 20 },
    ).catch((error: Error & { stderr?: string }) => {
      const detail = error.stderr?.trim().split('\n').slice(-4).join('\n') || error.message;
      throw new Error(`ogmrt smoke failed with OGM_MEM_KB=${memoryKiB}:\n${detail}`);
    });
    const lines = stdout.trimEnd().split('\n');
    const state = lines.find((line) => line.startsWith('state '))?.slice(6);
    if (!lines.some((line) => line.startsWith(`summary ticks=${ticks} `)) || state === undefined) {
      throw new Error(`ogmrt smoke did not report ${ticks} ticks and state JSON`);
    }
    return { kind: 'ogm' as const, ticks, state: JSON.parse(state) as unknown };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
