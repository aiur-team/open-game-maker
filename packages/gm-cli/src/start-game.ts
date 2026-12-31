import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, delimiter, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderOwnGame, type PinnedManifest } from '@ogm/game-repo-template';

import { signedInApp } from './account/store.js';
import { EXIT, UsageError, type GmContext } from './command.js';
import { command as syncSkills } from './commands/skills/sync.js';
import { isEmptyDirectory } from './filesystem.js';
import { isGame } from './layers.js';
import { DEFAULT_TEMPLATES, gmCliVersion } from './skills/pack.js';

/** The game packages an installed `gm` carries (`core-release files`); a studio checkout has no such folder. */
export const CORE = fileURLToPath(new URL('../../../core/', import.meta.url));
const ENGINES: Record<string, string> = { '3d': 'three.js', '2d': 'Phaser', multiplayer: 'Phaser with rooms' };
const NODE_MAJOR = 24;
const PNPM = 'pnpm@10.33.0';
const CLIENTS = { claude: 'Claude Code', codex: 'Codex' };
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export type StartOptions = { core?: string; node?: string };
type Core = { sha: string; packages: Record<string, { file: string; integrity: string }> };

function onPath(ctx: GmContext, program: string): boolean {
  const folders = (ctx.env?.PATH ?? '').split(delimiter).filter(Boolean);
  return folders.some((folder) => ['', '.cmd', '.exe'].some((end) => existsSync(join(folder, `${program}${end}`))));
}

export function readCore(folder: string): Core {
  const path = join(folder, 'core.json');
  if (!existsSync(path))
    throw new UsageError(
      'this gm runs from a studio checkout and carries no packages for a new game',
      'gm new in an instance repository, or install the released gm',
    );
  return (JSON.parse(readFileSync(path, 'utf8')) as { core: Core }).core;
}

/** Copies the vendored packages, each checked against the checksum the release recorded for it, into a game or workspace. */
export function vendorCore(from: string, core: Core, game: string): void {
  for (const { file, integrity } of Object.values(core.packages)) {
    const bytes = readFileSync(join(from, basename(file)));
    if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== integrity)
      throw new UsageError(`${basename(file)} does not match its checksum`, 'install gm again');
    mkdirSync(dirname(join(game, file)), { recursive: true });
    writeFileSync(join(game, file), bytes);
  }
  cpSync(join(from, 'core.json'), join(game, 'vendor/core.json'));
}

function createGame(destination: string, engine: string, coreDir: string): void {
  const core = readCore(coreDir);
  const template = `game-${engine}`;
  mkdirSync(dirname(destination), { recursive: true });
  const staging = mkdtempSync(join(dirname(destination), '.gm-start-'));
  try {
    cpSync(join(DEFAULT_TEMPLATES, template), staging, {
      recursive: true,
      /* A studio checkout has these beside the template's own files. */
      filter: (path) => !['node_modules', 'dist', 'test-results'].includes(basename(path)),
    });
    vendorCore(coreDir, core, staging);
    const read = (name: string) => readFileSync(join(staging, name), 'utf8');
    const files = renderOwnGame({
      slug: basename(destination),
      manifest: JSON.parse(read('package.json')) as PinnedManifest,
      tsconfig: read('tsconfig.json'),
      core: Object.fromEntries(Object.entries(core.packages).map(([name, { file }]) => [name, `file:${file}`])),
    });
    const lock = {
      v: 1,
      template,
      core: { sha: core.sha },
      createdAt: new Date().toISOString(),
      gmVersion: gmCliVersion(),
    };
    for (const { path, content } of [
      ...files,
      { path: 'gm.lock.json', content: `${JSON.stringify(lock, null, 2)}\n` },
    ]) {
      mkdirSync(dirname(join(staging, path)), { recursive: true });
      writeFileSync(join(staging, path), content);
    }
    if (existsSync(destination)) rmdirSync(destination);
    renameSync(staging, destination);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** A repository of its own, unless the folder already lies in one. Returns whether git is there. */
function initRepository(game: string): boolean {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: game, stdio: 'pipe' });
  try {
    git('--version');
  } catch {
    return false;
  }
  try {
    git('rev-parse', '--git-dir');
  } catch {
    git('init', '--quiet', '--initial-branch=main');
  }
  return true;
}

export async function startGame(
  ctx: GmContext,
  args: string[],
  flags: Record<string, unknown>,
  { core = CORE, node = process.versions.node }: StartOptions = {},
): Promise<number> {
  if (args.length > 1) throw new UsageError('gm start takes one folder', 'gm start my-game');
  if (Number.parseInt(node, 10) < NODE_MAJOR)
    throw new UsageError(
      `Game Maker needs Node ${NODE_MAJOR} or newer, this is ${node}`,
      'install it from https://nodejs.org',
    );
  const engine = typeof flags.engine === 'string' ? flags.engine : '3d';
  if (!Object.hasOwn(ENGINES, engine))
    throw new UsageError(`--engine must be one of ${Object.keys(ENGINES).join(', ')}`, 'gm start my-game --engine 3d');

  const game = resolve(ctx.cwd, args[0] ?? '.');
  const opened = isGame(game);
  if (!opened) {
    if (args.length === 0) throw new UsageError('this folder holds no game; name one to make', 'gm start my-game');
    if (existsSync(game) && !isEmptyDirectory(game))
      throw new UsageError(`${game} is not empty and holds no game`, 'gm start my-game');
    if (!NAME.test(basename(game)))
      throw new UsageError(
        `invalid game name "${basename(game)}"`,
        'use lower-case letters, numbers and single hyphens',
      );
    createGame(game, engine, core);
  }
  const git = initRepository(game);
  await syncSkills.run({ ...ctx, cwd: game, json: false, out: () => {} }, [], {});

  const clients = Object.entries(CLIENTS).flatMap(([program, name]) => (onPath(ctx, program) ? [name] : []));
  const folder = relative(ctx.cwd, game);
  ctx.out(`${opened ? 'opened' : 'made'} ${game}${opened ? '' : ` (${engine}, ${ENGINES[engine]})`}`);
  ctx.out(`node: ${node}, fine`);
  if (!git) ctx.out('git: not found; install it to keep versions of the game');
  ctx.out(
    `skills: installed for Claude Code, Codex and clients that read .agents/skills; found here: ${clients.join(', ') || 'neither Claude Code nor Codex'}`,
  );
  const app = signedInApp(ctx);
  ctx.out(
    app
      ? `sign-in: this computer is signed in at ${app}`
      : 'sign-in: none; making and playing a game on this machine needs none, the app needs gm login',
  );
  ctx.out('next:');
  if (!onPath(ctx, 'pnpm')) ctx.out(`  npm install -g ${PNPM}`);
  if (folder) ctx.out(`  cd ${folder}`);
  for (const step of ['pnpm install', 'pnpm test', 'pnpm dev']) ctx.out(`  ${step}`);
  ctx.out('read: AGENTS.md in the game, then the skill it names for what you want to do (gm skills show <name>)');
  ctx.emit('start', { opened, engine: opened ? null : engine });
  return EXIT.ok;
}
