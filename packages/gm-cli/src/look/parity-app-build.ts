import { execFileSync } from 'node:child_process';
import { cpSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CommandError, type GmContext } from '../command.js';
import { rejectSymlinkDirectories } from '../commands/capture/shell.js';
import {
  buildFingerprint,
  commandOutput,
  createParityScratch,
  extract,
  rejectEscapingLinks,
  runParityBuildCommand,
} from './parity-build.js';
import { cleanHead } from './run-provenance.js';

export const APP_BUILD_RECEIPT = '.gm-app-parity.json';

/** A receipt binds the bytes captured later to a successful app build of this clean checkout. */
export function verifiedAppBuild(dist: string, head: string, fingerprint: string): boolean {
  try {
    const path = join(dist, APP_BUILD_RECEIPT);
    rejectSymlinkDirectories(dirname(path));
    if (!lstatSync(path).isFile()) return false;
    const receipt = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown; head?: unknown; distHash?: unknown };
    return receipt.version === 1 && receipt.head === head && receipt.distHash === fingerprint;
  } catch {
    return false;
  }
}

export async function buildAppForParity(ctx: GmContext, root: string, timeoutMs = 600_000): Promise<void> {
  const dist = join(root, 'apps/web/dist');
  const receipt = join(dist, APP_BUILD_RECEIPT);
  rejectSymlinkDirectories(dirname(receipt));
  rmSync(receipt, { force: true });
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (cleanHead(root) !== head) throw new CommandError('app parity build needs a clean source tree');
  const controller = new AbortController();
  const stop = () => controller.abort();
  const scratch = createParityScratch('gm-app-parity-build-');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const source = join(scratch, 'source');
    mkdirSync(source);
    await extract(root, head, [], source, controller.signal);
    rejectEscapingLinks(realpathSync(source));
    // Vite's host overrides and ignored .env.local files must not change a HEAD-attested capture.
    // eslint-disable-next-line no-restricted-properties -- copy the environment for a child, without its Vite overrides
    const env = { ...process.env };
    for (const name of Object.keys(env))
      if (/^VITE_/i.test(name) || name === 'NODE_ENV' || name === 'NODE_OPTIONS') delete env[name];
    /* The public app has the game's own chat on, so the check looks at that one. */
    env.VITE_PRIVATE_GAME_CONVERSATION = '1';
    const store = (await runParityBuildCommand('pnpm', ['store', 'path'], root, 60_000, controller.signal, env)).trim();
    await runParityBuildCommand(
      'pnpm',
      [
        'install',
        '--filter',
        '@ogm/web...',
        '--frozen-lockfile',
        '--offline',
        '--ignore-scripts',
        '--store-dir',
        store,
      ],
      source,
      600_000,
      controller.signal,
      env,
    );
    await runParityBuildCommand('pnpm', ['--filter', '@ogm/web', 'build'], source, timeoutMs, controller.signal, env);
    if (cleanHead(root) !== head) throw new Error('source changed during the app build');
    const built = join(source, 'apps/web/dist');
    buildFingerprint(built);
    rmSync(dist, { recursive: true, force: true });
    cpSync(built, dist, { recursive: true });
  } catch (error) {
    const { code, exitCode } = error as { code?: unknown; exitCode?: unknown };
    const detail = commandOutput(error) || (error instanceof Error ? error.message : String(error));
    const title =
      code === 'ETIMEDOUT'
        ? 'app build timed out'
        : `app build failed${typeof exitCode === 'number' ? ` (exit ${exitCode})` : ''}`;
    throw new CommandError(`${title}${detail ? `: ${detail}` : ''}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
  if (cleanHead(root) !== head) throw new CommandError('source changed during the app build');
  const distHash = buildFingerprint(dist, APP_BUILD_RECEIPT);
  const temporary = join(dirname(receipt), `parity-build-${process.pid}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify({ version: 1, head, distHash }) + '\n', { flag: 'wx' });
    renameSync(temporary, receipt);
  } finally {
    rmSync(temporary, { force: true });
  }
  ctx.out(`app parity build recorded for ${head}`);
}
