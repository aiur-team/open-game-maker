/*
 * The sandbox for code from outside the studio (#4698). Its profiles name what a build may read, and nothing else of
 * the machine is there: no other folder, no mounted disk, no socket. Codex adds the system's own programs (`:minimal`).
 */
import { existsSync, realpathSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CommandError } from './command.js';
import type { OutsideWork } from './publish-outside.js';

export type ClosedSandbox = {
  /** The checked-out game, the only folder that every step may write. */
  work: string;
  /** The studio's own checkout. Only `gameassets` reads it, which runs the studio's `gm` and nothing of the game. */
  core: string;
  /** The originals of this game, for `gameassets` alone. */
  staged: string;
  tools: readonly string[];
  /** The shared package store: written by pnpm's install, which runs nothing of the game, and read by the build. */
  store?: string | undefined;
  /** This job's own copy. */
  npmCache: string;
};

const inside = (path: string, root: string) => {
  const from = relative(root, path);
  return from !== '..' && !from.startsWith(`..${sep}`) && !isAbsolute(from);
};

/** The folder of a tool; for one from npm all of its `node_modules`, where the programs that it starts itself are. */
function toolFolder(file: string): string {
  const packages = `${sep}node_modules${sep}`;
  return file.includes(packages) ? file.slice(0, file.indexOf(packages) + packages.length - 1) : dirname(file);
}

const TOOLS = ['node', 'pnpm', 'pnpx', 'npm', 'npx', 'corepack', 'codex', 'ffmpeg', 'ffprobe'];

/** What a build starts or reads on this host besides the system's own programs, wherever it is installed. */
export function toolPaths(path: string, home: string): string[] {
  const found = path
    .split(delimiter)
    .filter((folder) => isAbsolute(folder))
    .flatMap((folder) => TOOLS.map((name) => join(folder, name)))
    .filter((file) => existsSync(file));
  const paths = [process.execPath, ...found].flatMap((file) =>
    /* A tool right in the home, or above it, brings itself along and not its folder. */
    [file, realpathSync(file)].map((one) => (inside(realpathSync(home), toolFolder(one)) ? one : toolFolder(one))),
  );
  const caches = ['.cache/node/corepack', '.cache/ms-playwright']
    .map((folder) => join(home, folder))
    .filter(existsSync);
  return [...new Set([...paths, ...caches])].filter((one) => !/^\/(?:usr\/)?s?bin(?:\/|$)/u.test(one)).sort();
}

export function writeClosedSandbox(profileDir: string, given: ClosedSandbox): void {
  const { work, core, staged, tools, store, npmCache } = given;
  const profile = (name: string, extra: Record<string, 'read' | 'write'>, network = false) => {
    const permissions = {
      ':minimal': 'read',
      ...Object.fromEntries(tools.map((tool) => [tool, 'read'])),
      ...(store ? { [store]: 'read' } : {}),
      ...extra,
      [work]: 'write',
      /* Git runs on the host afterwards. */
      ...(existsSync(join(work, '.git')) ? { [join(work, '.git')]: 'read' } : {}),
    };
    return [
      `[permissions.${name}.filesystem]`,
      ...Object.entries(permissions).map(([path, may]) => `${JSON.stringify(path)} = ${JSON.stringify(may)}`),
      ...(network ? [`[permissions.${name}.network]`, 'enabled = true'] : []),
    ];
  };
  /* What the studio's `gm` consists of; `gm` needs the commit service's rules for file names. */
  const studio = ['packages', 'services/commit', 'node_modules'].map((folder) => [join(core, folder), 'read'] as const);
  writeFileSync(
    join(profileDir, 'config.toml'),
    [
      'default_permissions = "gamebuilder"',
      '[shell_environment_policy]',
      'inherit = "all"',
      ...profile('gameassets', { ...Object.fromEntries(studio), [staged]: 'read' }),
      ...profile('gameinstall', store ? { [store]: 'write' } : {}),
      ...profile('npminstall', { [npmCache]: 'write' }),
      ...profile('gamebuilder', { [npmCache]: 'write' }),
      /* Its sockets work, for a test that serves something; `closedCommand` gives it a network of its own. */
      ...profile('gametest', { [npmCache]: 'write' }, true),
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
}

/**
 * A network that holds only the command itself. It is made before the sandbox starts, so that the abstract Unix sockets
 * of the host, which no folder rule covers, are out of reach as well.
 */
const OWN_NETWORK = [
  ...['unshare', '--map-current-user', '--keep-caps', '-n'],
  ...['sh', '-c', 'ip link set lo up && exec "$@"', 'sh'],
];

const GIB = 1024 ** 3;
export const CLOSED_LIMITS = { maxBytes: 8 * GIB, minFreeBytes: 5 * GIB };

const limitFile = (folder: string) => join(folder, 'limit-reached');

/** The whole command line of one step: watched for its size, in a network of its own, in the sandbox. */
export function closedCommand(
  codex: readonly string[],
  ownNetwork: boolean,
  folder: string,
  limits = CLOSED_LIMITS,
): string[] {
  const watch = fileURLToPath(new URL(`./publish-limits${extname(import.meta.url)}`, import.meta.url));
  const { maxBytes, minFreeBytes } = limits;
  rmSync(limitFile(folder), { force: true });
  return [
    ...[process.execPath, watch, limitFile(folder), folder, String(maxBytes), String(minFreeBytes)],
    ...(ownNetwork ? OWN_NETWORK : []),
    ...codex,
  ];
}

/** Refuses the build when the watch ended its last step. The verdict is out of reach of the game. */
export function assertInLimits(folder: string, outside?: OutsideWork): void {
  if (!existsSync(limitFile(folder))) return;
  outside?.at('build size', true);
  throw new CommandError(readFileSync(limitFile(folder), 'utf8'));
}
