import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { BoundaryVerdict, type BoundaryVerdict as BoundaryVerdictType } from '@ogm/contracts';

export type RightsReason = BoundaryVerdictType['reasons'][number];

export class RightsCheckUnavailable extends Error {
  constructor(
    message: string,
    readonly cliPath?: string,
  ) {
    super(message);
    this.name = 'RightsCheckUnavailable';
  }
}

/** `gamePath` is the released game's registered folder; without it no rights grant applies. */
export type RightsCheck = (
  artifactPath: string,
  visibility: 'public' | 'private',
  gamePath?: string | null,
) => Promise<RightsReason[]>;

export type RightsRunner = (input: {
  cwd: string;
  args: string[];
}) => Promise<{ code: number; stdout: string; stderr: string }>;

// A large game's check loads the whole asset card index: Blobs took 63 s on the NUC under load (2026-11-29).
const RIGHTS_TIMEOUT_MS = 300_000;

export const gmBin = fileURLToPath(new URL('../../../../packages/gm-cli/dist/index.js', import.meta.url));

export const createGmRunner =
  (bin: string): RightsRunner =>
  async ({ cwd, args }) => {
    try {
      await access(bin);
    } catch {
      throw new RightsCheckUnavailable(`gm CLI is unavailable at ${bin}`, bin);
    }
    return new Promise((resolve, reject) => {
      execFile(
        process.execPath,
        [bin, ...args],
        { cwd, timeout: RIGHTS_TIMEOUT_MS, maxBuffer: 8_388_608 },
        (error, stdout, stderr) => {
          if (!error) resolve({ code: 0, stdout, stderr });
          else if (typeof error.code === 'number') resolve({ code: error.code, stdout, stderr });
          else reject(new RightsCheckUnavailable(stderr.trim() || error.message));
        },
      );
    });
  };

const runGm = createGmRunner(gmBin);

export async function checkPublishRights(
  artifactPath: string,
  visibility: 'public' | 'private',
  gamePath?: string | null,
  run: RightsRunner = runGm,
): Promise<RightsReason[]> {
  /* The artifact folder is named after its build; rights grants bind to the registered game folder (#3177). */
  const game = /^games\/([a-z0-9][a-z0-9-]*)$/u.exec(gamePath ?? '')?.[1];
  const result = await run({
    cwd: artifactPath,
    args: [
      'check',
      'assets',
      '--publish',
      '--artifact',
      '--repo-visibility',
      visibility,
      ...(game ? ['--game', game] : []),
      '--json',
    ],
  });
  if (result.code === 0) return [];
  if (result.code === 1) {
    try {
      return BoundaryVerdict.parse(JSON.parse(result.stdout) as unknown).reasons;
    } catch (error) {
      throw new RightsCheckUnavailable(`invalid gm rights result: ${(error as Error).message}`);
    }
  }
  throw new RightsCheckUnavailable(result.stderr.trim() || `gm check assets exited ${result.code}`);
}
