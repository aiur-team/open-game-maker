import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { localGitEnvironment } from '@ogm/commit/local-boundary';
import {
  pinDirectory,
  pinProblem,
  writePinRecord,
  type BuiltHostPin,
  type PinKind,
} from '@ogm/game-repo-template/host-pin-record';

import { CommandError, EXIT, UsageError, type GmContext } from './command.js';
import { printJson } from './context.js';
import { committedOverlayDirectory } from './publish-overlay.js';

/** What a game commits for one pin. `game` is its folder in the repository, empty when it owns the repository. */
export function committedPin(
  ctx: GmContext,
  kind: PinKind,
  { checkout, ref, game }: { checkout: string; ref: string; game: string },
) {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', resolve(ctx.cwd, checkout), ...args], {
      env: localGitEnvironment({ path: ctx.env?.PATH, home: ctx.home ?? homedir() }),
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  let commit: string;
  try {
    commit = git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).toString().trim();
  } catch {
    throw new UsageError(`cannot resolve "${ref}" in ${checkout}`, 'pass --checkout <path> and --sha <ref>');
  }
  const folder = game || committedOverlayDirectory((args) => git(...args).toString(), commit, '');
  const prefix = folder ? `${folder}/` : '';
  const files = git('ls-tree', '-r', '-z', '--full-tree', commit, '--', prefix + kind.folder, prefix + kind.path)
    .toString()
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [, mode, object, path] = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/u.exec(line)!;
      const content = git('cat-file', 'blob', object!);
      const sha256 = createHash('sha256').update(content).digest('hex');
      return { path: path!.slice(prefix.length), mode, bytes: content.length, sha256, content };
    });
  const pin = files.find(({ path }) => path === kind.path);
  if (!pin) throw new UsageError(`${commit} has no ${prefix}${kind.path}`, `gm help games ${kind.name}-pin`);
  return { commit, files, text: pin.content.toString('utf8') };
}

/** Runs a host build in a private folder that is removed again. */
export async function inScratch<T>(ctx: GmContext, kind: PinKind, build: (scratch: string) => Promise<T>): Promise<T> {
  const work = join(ctx.home ?? homedir(), '.local', 'state', 'ogm', `${kind.name}-pins`);
  mkdirSync(work, { recursive: true, mode: 0o700 });
  const scratch = mkdtempSync(join(work, 'build-'));
  try {
    return await build(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Records the host's own build, then says whether the game's committed files match it. */
export async function recordPin(
  ctx: GmContext,
  kind: PinKind,
  committed: ReturnType<typeof committedPin>,
  build: (scratch: string) => Promise<BuiltHostPin>,
): Promise<number> {
  const built = await inScratch(ctx, kind, build).catch((error: unknown) => {
    throw new CommandError(`no ${kind.name} pin recorded: ${error instanceof Error ? error.message : String(error)}`);
  });
  const { sha } = built.record;
  writePinRecord(kind, pinDirectory(kind, ctx.home ?? homedir()), built);
  const problem = pinProblem(kind, built.record, committed.files);
  if (ctx.json)
    printJson(ctx, { [kind.name]: sha, record: built.key, matches: !problem, ...(problem ? { problem } : {}) });
  else if (problem) ctx.err(`recorded ${kind.name} ${sha}, but this game does not match it: ${problem}`);
  else ctx.out(`recorded ${kind.name} ${sha}; ${committed.commit} vendors exactly these files`);
  return problem ? EXIT.failed : EXIT.ok;
}
