import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isCorePackageName, runCommand, type RunCommand } from '@ogm/core-release';
import { parse, stringify } from 'yaml';

import { buildCorePinRecord } from './core-pin-build.js';
import type { BuiltCorePin } from './core-pin-record.js';
import { WORKSPACE_ROOT } from './files.js';
import { renderMovedGame } from './moved-game.js';
import { movedTemplate, vendoredFiles, type NewGameStarter } from './new-game.js';
import { parseTemplateRef, scaffold } from './repo.js';

const NAME = 'new-game';

/**
 * Pins one new-game template to this checkout's commit, which must be on core main, and returns it with the host's
 * record of the vendored bytes. Third-party packages keep the versions core's own lockfile has for the template.
 */
export async function buildNewGameStarter({
  templateRef,
  scratch,
  coreRoot = WORKSPACE_ROOT,
  run = runCommand,
  build = buildCorePinRecord,
}: {
  templateRef: string;
  scratch: string;
  coreRoot?: string;
  run?: RunCommand;
  build?: typeof buildCorePinRecord;
}): Promise<{ starter: NewGameStarter; record: BuiltCorePin }> {
  const engine = parseTemplateRef(templateRef);
  const folder = `templates/game-${engine}`;
  const git = async (...args: string[]) => {
    const result = await run('git', args, { cwd: coreRoot, env: {} });
    if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
    return result.stdout.trim();
  };
  const sha = await git('rev-parse', 'HEAD');
  const sources = [folder, 'package.json', 'pnpm-lock.yaml', 'tsconfig.base.json'];
  if (await git('status', '--porcelain', '--', ...sources)) throw new Error('the core checkout has local changes');
  const read = (path: string) => readFile(join(coreRoot, path), 'utf8');

  const template = {
    files: scaffold(engine, coreRoot, {}),
    shared: { manifest: await read('package.json'), tsconfig: await read('tsconfig.base.json') },
  };
  const core = parse(await read('pnpm-lock.yaml')) as { importers: Record<string, unknown> };
  const lock = stringify({ ...core, importers: { [`games/${NAME}`]: core.importers[folder] } });
  const moved = new Map(
    renderMovedGame(movedTemplate(template, NAME, `example/${NAME}`, lock)).map((file) => [file.path, file.content]),
  );
  const manifest = String(moved.get('package.json'));
  const { dependencies = {}, devDependencies = {} } = JSON.parse(manifest) as Record<string, Record<string, string>>;
  const record = await build({
    sha,
    packages: Object.keys({ ...dependencies, ...devDependencies }).filter(isCorePackageName),
    template: { manifest, lock: String(moved.get('pnpm-lock.yaml')) },
    scratch,
    coreRoot,
    run,
  });
  const game = join(scratch, 'game');
  const starter = {
    sha,
    template,
    manifest: await readFile(join(game, 'package.json'), 'utf8'),
    lock: await readFile(join(game, 'pnpm-lock.yaml'), 'utf8'),
    vendor: await vendoredFiles(game),
  };
  return { starter, record };
}
