import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { ImportResult } from './run.js';

type MapInvocation = { manifestPath: string; assetsRoot: string; gmBin: string };
export type MapImportRunner = (invocation: MapInvocation) => Promise<ImportResult>;

const execFileAsync = promisify(execFile);
const workers = fileURLToPath(new URL('../../../scripts/py/', import.meta.url));

export const runMapImport: MapImportRunner = async ({ manifestPath, assetsRoot, gmBin }) => {
  // Map tagging is resumable and CPU-bound. The host's shared scheduler wraps
  // it in the heavy slice and waits for capacity alongside other local jobs.
  const heavy = join(homedir(), '.local/state/ogm/scratch/heavy-run.sh');
  const { stdout } = await execFileAsync(
    heavy,
    [
      'env',
      `OGM_ASSETS_ROOT=${assetsRoot}`,
      'HF_HUB_OFFLINE=1',
      'TRANSFORMERS_OFFLINE=1',
      join(workers, 'audio/.venv/bin/python'),
      '-I',
      join(workers, 'maps/vtt_intake.py'),
      '--manifest',
      manifestPath,
      '--gm-bin',
      gmBin,
    ],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  const result = JSON.parse(stdout.trim().split(/\r?\n/).at(-1) ?? '') as ImportResult;
  if (result.collection !== 't1:vtt-maps@v1' || result.status !== 'awaiting-license' || result.license !== null) {
    throw new Error('invalid private Maps intake result');
  }
  return result;
};
