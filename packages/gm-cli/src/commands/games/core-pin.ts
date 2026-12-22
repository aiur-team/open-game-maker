import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { localGitEnvironment } from '@ogm/commit/local-boundary';
import { buildCorePinRecord } from '@ogm/game-repo-template/core-pin-build';
import {
  CORE_PIN_PATH,
  corePinDirectory,
  corePinProblem,
  writeCorePinRecord,
} from '@ogm/game-repo-template/core-pin-record';

import { CommandError, EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';
import { committedOverlayDirectory } from '../../publish-overlay.js';

/** What the game asks for: a core commit and package names. The build refuses anything that is not core's own. */
function requestedPin(text: string): { sha: string; packages: string[] } {
  try {
    const { core } = JSON.parse(text) as { core: { sha: string; packages: Record<string, unknown> } };
    if (typeof core.sha === 'string') return { sha: core.sha, packages: Object.keys(core.packages) };
  } catch {
    // Reported below: the file is the game's, so its shape is not trusted.
  }
  throw new UsageError(`${CORE_PIN_PATH} is not a core pin`, 'render the game with a vendored core');
}

/**
 * The boundary accepts a vendored core only when its bytes equal a record in ~/.config/ogm/core-pins. This writes that
 * record from core's own main, then says whether the game's committed files match it.
 */
async function recordCorePin(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  if (args.length) throw new UsageError('gm games core-pin takes no arguments', 'gm help games core-pin');
  const home = ctx.home ?? homedir();
  const checkout = resolve(ctx.cwd, typeof flags.checkout === 'string' ? flags.checkout : '.');
  const git = (...gitArgs: string[]) =>
    execFileSync('git', ['-C', checkout, ...gitArgs], {
      env: localGitEnvironment({ path: ctx.env?.PATH, home }),
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const ref = typeof flags.sha === 'string' ? flags.sha : 'HEAD';
  let commit: string;
  try {
    commit = git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).toString().trim();
  } catch {
    throw new UsageError(`cannot resolve "${ref}" in ${checkout}`, 'pass --checkout <path> and --sha <ref>');
  }
  const overlay = committedOverlayDirectory((gitArgs) => git(...gitArgs).toString(), commit, '');
  const prefix = overlay ? `${overlay}/` : '';
  const files = git('ls-tree', '-r', '-z', '--full-tree', commit, '--', `${prefix}vendor/core`, prefix + CORE_PIN_PATH)
    .toString()
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [, mode, object, path] = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/u.exec(line)!;
      const content = git('cat-file', 'blob', object!);
      const sha256 = createHash('sha256').update(content).digest('hex');
      return { path: path!.slice(prefix.length), mode, bytes: content.length, sha256, content };
    });
  const pin = files.find(({ path }) => path === CORE_PIN_PATH);
  if (!pin) throw new UsageError(`${commit} has no ${prefix}${CORE_PIN_PATH}`, 'gm help games core-pin');
  const { sha, packages } = requestedPin(pin.content.toString('utf8'));

  const work = join(home, '.local', 'state', 'ogm', 'core-pins');
  mkdirSync(work, { recursive: true, mode: 0o700 });
  const scratch = mkdtempSync(join(work, 'build-'));
  let built: Awaited<ReturnType<typeof buildCorePinRecord>>;
  try {
    if (!ctx.json) ctx.out(`building core ${sha} from core main`);
    built = await buildCorePinRecord({ sha, packages, scratch });
  } catch (error) {
    throw new CommandError(`no core pin recorded: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  writeCorePinRecord(corePinDirectory(home), built);
  const problem = corePinProblem(built.record, files);
  if (ctx.json) printJson(ctx, { core: sha, record: built.key, matches: !problem, ...(problem ? { problem } : {}) });
  else if (problem) ctx.err(`recorded core ${sha}, but this game does not match it: ${problem}`);
  else ctx.out(`recorded core ${sha}; ${commit} vendors exactly these files`);
  return problem ? EXIT.failed : EXIT.ok;
}

export const command: GmCommand = {
  name: 'games core-pin',
  summary: "record this host's own build of the core commit a standalone game pins",
  usage: '--checkout <path> [--sha <ref>]',
  example: 'games core-pin --checkout ~/games/lantern --sha origin/main',
  flags: {
    checkout: { type: 'string', help: 'standalone game checkout (default the current directory)' },
    sha: { type: 'string', help: 'game commit or ref whose pin to record (default HEAD)' },
  },
  run: recordCorePin,
};
