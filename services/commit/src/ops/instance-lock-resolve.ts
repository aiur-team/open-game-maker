import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { stringify } from 'yaml';
import { toolchainEnvironment } from '@ogm/config';

import {
  instanceLockSettings,
  instanceResolutionManifest,
  mergeInstanceLockImporter,
  VENDOR_ARCHIVE,
} from './instance-lockfile.js';

const run = promisify(execFile);
const TIMEOUT_MS = 90_000;

export class InstanceLockResolutionError extends Error {}

export type InstanceCoreFile = { path: string; content: Uint8Array };

/** Resolve the new importer using the actual instance tarballs and pnpm. The scratch workspace
 * contains only controlled manifests and immutable vendored archives. */
export async function resolveInstanceLockImporter(
  lockfile: string,
  folder: string,
  packageJson: string,
  coreFiles: InstanceCoreFile[],
): Promise<string> {
  if (!/^games\/[a-z0-9][a-z0-9-]*$/u.test(folder)) throw new Error('invalid game importer path');
  const { settings, overrides } = instanceLockSettings(lockfile);
  const scratchManifest = instanceResolutionManifest(packageJson);
  const work = await mkdtemp(join(tmpdir(), 'ogm-instance-lock-'));
  try {
    const game = join(work, folder);
    await mkdir(game, { recursive: true });
    await writeFile(join(game, 'package.json'), JSON.stringify(scratchManifest));
    await writeFile(
      join(work, 'package.json'),
      JSON.stringify({ name: 'ogm-lock-resolver', private: true, packageManager: 'pnpm@10.33.0' }),
    );
    await writeFile(join(work, 'pnpm-workspace.yaml'), stringify({ packages: ['games/*'], ...settings, overrides }));
    // Supply prior resolutions so pnpm keeps compatible transitive versions already pinned by the instance.
    // Workspace discovery still sees only the real projects present in scratch.
    await writeFile(join(work, 'pnpm-lock.yaml'), lockfile);
    for (const file of coreFiles) {
      if (!VENDOR_ARCHIVE.test(file.path)) throw new Error('invalid vendored core archive path');
      const destination = join(work, file.path);
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, file.content);
    }
    const toolchain = toolchainEnvironment();
    try {
      await run(
        'pnpm',
        [
          'install',
          '--lockfile-only',
          '--no-frozen-lockfile',
          '--ignore-scripts',
          '--ignore-pnpmfile',
          '--registry=https://registry.npmjs.org',
          '--config.userconfig=/dev/null',
          '--config.globalconfig=/dev/null',
        ],
        {
          cwd: work,
          env: {
            PATH: toolchain.PATH,
            HOME: work,
            TMPDIR: work,
            CI: 'true',
            COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
            COREPACK_DEFAULT_TO_LATEST: '0',
            // The service's pinned pnpm is already provisioned. Reuse Corepack's tool cache while keeping
            // the package-manager configuration and npm store isolated from the service user's home.
            COREPACK_HOME:
              toolchain.COREPACK_HOME ?? join(toolchain.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'node/corepack'),
            COREPACK_ENABLE_NETWORK: '0',
          },
          timeout: TIMEOUT_MS,
          maxBuffer: 1_000_000,
        },
      );
    } catch {
      throw new InstanceLockResolutionError(
        'pnpm could not resolve the new game dependencies in the instance core set',
      );
    }
    return mergeInstanceLockImporter(
      lockfile,
      await readFile(join(work, 'pnpm-lock.yaml'), 'utf8'),
      folder,
      packageJson,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
