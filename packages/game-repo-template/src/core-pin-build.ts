import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isCorePackageName, runCommand, shortCoreSha, type RunCommand } from '@ogm/core-release';

import { corePinRecord, type BuiltCorePin } from './core-pin-record.js';
import { WORKSPACE_ROOT } from './files.js';
import { CORE_REPOSITORY } from './repo.js';

const MAIN = 'refs/ogm/core-main';

export type CorePinBuild = {
  /** The commit and core packages a game pins. Both only select what to build. */
  sha: string;
  packages: readonly string[];
  /** Core's own new-game template, pinned in the same build: its manifest and lock are left in `<scratch>/game`. */
  template?: { manifest: string; lock: string } | undefined;
  /** An empty private directory. The build runs in its own clone here, never in the host's core checkout. */
  scratch: string;
  coreRoot?: string;
  repository?: string;
  run?: RunCommand;
};

/**
 * Builds a core pin from core's own main, with that commit's own packing code, and returns the exact bytes a game may
 * vendor for it. No byte of the game is read here, so a game cannot influence the record it is checked against.
 */
export async function buildCorePinRecord({
  sha,
  packages,
  template,
  scratch,
  coreRoot = WORKSPACE_ROOT,
  repository = CORE_REPOSITORY,
  run = runCommand,
}: CorePinBuild): Promise<BuiltCorePin> {
  if (!/^[0-9a-f]{40}$/u.test(sha)) throw new Error('a core pin names a full lowercase commit id');
  const foreign = packages.find((name) => !isCorePackageName(name));
  if (packages.length === 0 || foreign !== undefined)
    throw new Error(`${foreign ?? 'an empty pin'} is not a core package`);
  const core = join(scratch, 'core');
  const game = join(scratch, 'game');
  // Replacement refs could make another commit answer to this id.
  const env = { CI: 'true', GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0' };
  const must = async (file: string, args: string[], cwd: string) => {
    const result = await run(file, args, { cwd, env });
    if (result.code === 0) return;
    const detail = `${result.stdout}\n${result.stderr}`.trim().split('\n').slice(-5).join('\n');
    throw new Error(`${file} ${args[0]} failed (exit ${result.code}): ${detail}`);
  };
  await must('git', ['clone', '--quiet', '--shared', '--no-checkout', coreRoot, core], scratch);
  await must('git', ['fetch', '--quiet', '--no-tags', repository, `+refs/heads/main:${MAIN}`], core);
  const onMain = await run('git', ['merge-base', '--is-ancestor', sha, MAIN], { cwd: core, env });
  if (onMain.code !== 0) throw new Error(`core ${shortCoreSha(sha)} is not on core main`);
  await must('git', ['-c', 'core.hooksPath=/dev/null', 'checkout', '--quiet', '--detach', sha], core);
  await must('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], core);
  await must('pnpm', ['--filter', '@ogm/game-repo-template...', 'run', 'build'], core);

  await mkdir(game);
  const dependencies = Object.fromEntries([...packages].sort().map((name) => [name, '*']));
  const manifest = template?.manifest ?? JSON.stringify({ name: 'core-pin', private: true, dependencies });
  await writeFile(join(game, 'package.json'), manifest);
  await writeFile(join(game, 'pnpm-lock.yaml'), template?.lock ?? "lockfileVersion: '9.0'\n");
  await must('node', [join(core, 'packages/game-repo-template/dist/bump-standalone.js'), sha, game], core);
  const vendored = await readdir(join(game, 'vendor'), { recursive: true, withFileTypes: true });
  return corePinRecord(
    sha,
    await Promise.all(
      vendored
        .filter((entry) => !entry.isDirectory())
        .map(async (entry) => {
          const path = join(entry.parentPath, entry.name);
          return { path: path.slice(game.length + 1), content: await readFile(path) };
        }),
    ),
  );
}
