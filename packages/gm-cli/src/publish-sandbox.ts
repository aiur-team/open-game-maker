import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CommandError } from './command.js';

function workspaceRoots(workspaces: string[]): string[] {
  const roots = new Set<string>();
  for (const workspace of workspaces) {
    let current = realpathSync(workspace);
    roots.add(current);
    while (true) {
      const marker = join(current, '.git');
      try {
        const stat = statSync(marker);
        if (
          (stat.isDirectory() && existsSync(join(marker, 'HEAD'))) ||
          (stat.isFile() && stat.size <= 4096 && readFileSync(marker, 'utf8').startsWith('gitdir: '))
        )
          roots.add(current);
      } catch {
        // Not a Git repository root.
      }
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  return [...roots];
}

/** Resolve the host launcher without trusting any writable game checkout or its symlinks. */
export function sandboxPath(workspaces: string[], searchPath: string): string {
  const roots = workspaceRoots(workspaces);
  const insideWorkspace = (path: string) =>
    roots.some((root) => {
      const local = relative(root, path);
      return local === '' || (local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local));
    });
  const safe: string[] = [];
  for (const directory of searchPath.split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    try {
      const actual = realpathSync(directory);
      if (insideWorkspace(resolve(directory)) || insideWorkspace(actual) || !statSync(actual).isDirectory()) continue;
      safe.push(actual);
    } catch {
      // Try the next host PATH entry.
    }
  }
  return safe.join(delimiter);
}

/** Resolve the host launcher before running any workspace code. */
export function trustedExecutable(name: string, workspaces: string[], searchPath: string): string {
  for (const directory of sandboxPath(workspaces, searchPath).split(delimiter)) {
    if (!directory) continue;
    try {
      const actual = realpathSync(join(directory, name));
      const roots = workspaceRoots(workspaces);
      if (
        roots.some((root) => {
          const local = relative(root, actual);
          return local === '' || (local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local));
        }) ||
        !statSync(actual).isFile()
      )
        continue;
      accessSync(actual, constants.X_OK);
      return actual;
    } catch {
      // Try the next host PATH entry.
    }
  }
  throw new CommandError(`no trusted ${name} executable outside the game workspaces`);
}

export function sandboxExecutable(workspaces: string[], searchPath: string): string {
  return trustedExecutable('codex', workspaces, searchPath);
}

/** Remove host-only values before invoking any game-controlled command. */
export function publishChildEnv(
  env: Record<string, string | undefined> | undefined,
): Record<string, string | undefined> {
  const child: Record<string, string | undefined> = { ...env, GIT_TERMINAL_PROMPT: '0' };
  delete child.OGM_INTERNAL_TOKEN;
  delete child.OGM_AGENT_TOKEN;
  delete child.OGM_PUBLISH_STAGED_ASSETS;
  return child;
}

/** Hide the registry and all registered checkouts from a standalone game's scripts. */
export function registeredPublishRoots(data: string | undefined): string[] {
  if (!data || !isAbsolute(data)) throw new CommandError('host game registry is unavailable');
  let db: DatabaseSync | undefined;
  try {
    const root = realpathSync(data);
    db = new DatabaseSync(join(root, 'ogm.sqlite3'), { readOnly: true });
    const checkouts = db
      .prepare('select checkout_path from game_daemons')
      .all()
      .map(({ checkout_path: path }) => {
        if (typeof path !== 'string' || !isAbsolute(path)) throw new Error();
        return existsSync(path) ? realpathSync(path) : resolve(path);
      });
    return [...new Set([root, ...checkouts])];
  } catch {
    throw new CommandError('host game registry is unavailable');
  } finally {
    db?.close();
  }
}

export function publishProtectedRoots(
  assetRoots: (string | null | undefined)[],
  checkout: string | false,
  env: { OGM_DATA_DIR?: string | undefined },
  requireRegistry = false,
): string[] {
  const roots = assetRoots
    .filter((root): root is string => !!root)
    .flatMap((root) => (existsSync(root) ? [root, realpathSync(root)] : [root]));
  if (checkout) {
    roots.push(realpathSync(checkout));
    if (env.OGM_DATA_DIR || requireRegistry) roots.push(...registeredPublishRoots(env.OGM_DATA_DIR));
  }
  return roots;
}

/** What code from outside may not see on top of that (#4698). */
export type OutsideSandbox = {
  /** Everything in the home that a build does not need, whatever it is called. */
  hidden: string[];
  /** The studio's own checkout. Only `gameassets` reads it, which runs the studio's `gm` and nothing of the game. */
  core: string;
};

/**
 * Create network-off check profiles which hide host credentials and other daemon workspaces.
 * `gamebuilder` (builds and tests) may write only the pnpm store's `projects` registry, where pnpm links each project.
 * `gameinstall` (the dependency install alone) may write the whole store: adding a local `file:` tarball, as every game
 * vendors core, writes `index/`, `files/` and a `file+<path>` folder named after the tarball (#1570).
 * `npminstall` permits writes only to the job's private npm cache, not the pnpm store. `gametest` (the game's own tests)
 * is `gamebuilder` with the sandbox's socket filter lifted, because a test may serve
 * a fake route on 127.0.0.1 (Blobs' voice renderer). It stays offline because publish runs it in a fresh network
 * namespace that holds only loopback (`unshare -rn`), so no host or outside address is reachable.
 */
export function writePublishSandbox(
  profileDir: string,
  home: string,
  workRoot: string,
  checkout: string,
  assetRoots: string[] = [],
  stagedRoots: string[] = [],
  pnpmStore?: string,
  npmCache?: string,
  outside?: OutsideSandbox,
): void {
  const denied = [
    ...['.config/gh', '.config/ogm', '.config/netlify'],
    '.ssh',
    '.aws',
    '.npmrc',
    '.git-credentials',
    '.codex',
    '.claude',
    '.claude-2',
    '.aiur/.env',
    '.aiur/accounts',
    '.aiur/github-budget',
    '.aiur/w',
    '.aiur/workspaces',
    '.aiur/repo',
    '.local/share/ogm/daemons',
    '.local/state/ogm/prototype-review-posts',
    '.local/state/ogm/standalone',
    '.local/state/ogm/publish',
    '.cache/ogm/assets',
    '.cache/ogm/publish-assets',
  ].map((part) => join(home, part));
  denied.push(...assetRoots);
  // A nested deny requires bubblewrap to create a mount point inside the
  // already-denied parent. The parent alone also hides this profile.
  const profileFromWorkRoot = relative(workRoot, profileDir);
  if (profileFromWorkRoot === '..' || profileFromWorkRoot.startsWith(`..${sep}`) || isAbsolute(profileFromWorkRoot))
    denied.push(profileDir);
  denied.push(workRoot, ...(outside ? [...outside.hidden, join(outside.core, 'assets-local')] : []));
  const insideCheckout = (path: string) => {
    const fromCheckout = relative(checkout, path);
    return (
      fromCheckout !== '' && fromCheckout !== '..' && !fromCheckout.startsWith(`..${sep}`) && !isAbsolute(fromCheckout)
    );
  };
  const nestedDenies = [...denied, profileDir].filter(insideCheckout);
  const profile = (name: string, storeWrite: string | undefined, network = false) => {
    // Some paths coincide for a root preview (workRoot === checkout) or an npm install
    // (the staged cache is also storeWrite). TOML rejects repeated keys.
    const permissions = new Map<string, string>([[':slash_tmp', 'deny']]);
    for (const path of denied) permissions.set(path, 'deny');
    if (outside && name !== 'gameassets') permissions.set(outside.core, 'deny');
    permissions.set(checkout, 'write');
    // Build scripts may write outputs, but must not change metadata used by later host-side Git commands.
    if (existsSync(join(checkout, '.git'))) permissions.set(join(checkout, '.git'), 'read');
    for (const path of nestedDenies) permissions.set(path, 'deny');
    if (storeWrite) permissions.set(storeWrite, 'write');
    // The staged copies sit under the denied work root, and codex mounts only "write" carve-outs there: a "read"
    // carve-out left them missing, so every game build failed to find its blobs (#1548).
    for (const path of stagedRoots) permissions.set(path, 'write');
    // Bubblewrap cannot mount a child inside an already masked directory. Keep a child mask if a more
    // specific permission reopens its parent, such as a protected file under the staged asset directory.
    for (const [path, permission] of permissions) {
      if (permission !== 'deny' || !isAbsolute(path)) continue;
      let ancestor = path;
      while (dirname(ancestor) !== ancestor) {
        ancestor = dirname(ancestor);
        const inherited = permissions.get(ancestor);
        if (!inherited) continue;
        if (inherited === 'deny') permissions.delete(path);
        break;
      }
    }
    return [
      `[permissions.${name}]`,
      'extends = ":workspace"',
      `[permissions.${name}.filesystem]`,
      ...[...permissions].map(([path, permission]) => `${JSON.stringify(path)} = ${JSON.stringify(permission)}`),
      ...(network ? [`[permissions.${name}.network]`, 'enabled = true'] : []),
    ];
  };
  const linkedProjects = pnpmStore && !outside ? join(pnpmStore, 'projects') : undefined;
  writeFileSync(
    join(profileDir, 'config.toml'),
    [
      'default_permissions = "gamebuilder"',
      '[shell_environment_policy]',
      'inherit = "all"',
      ...profile('gamebuilder', linkedProjects),
      ...profile('gameinstall', pnpmStore),
      ...profile('npminstall', npmCache),
      ...profile('gametest', linkedProjects, true),
      ...(outside ? profile('gameassets', undefined) : []),
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
}

/** The game process gets only operational values, never the host's credential environment. */
export function publishSandboxEnv(env: Record<string, string | undefined>, profileDir: string): Record<string, string> {
  const allowed = [
    'PATH',
    'HOME',
    'XDG_RUNTIME_DIR',
    'COREPACK_HOME',
    'PNPM_HOME',
    'npm_config_store_dir',
    'npm_config_cache',
    'npm_config_logs_max',
    'TMPDIR',
    'CI',
    'NODE_ENV',
    'OGM_BUILD_OUTPUT_DIR',
    'OGM_ASSETS_ROOT',
    'OGM_PUBLISH_STAGED_ASSETS',
    'OGM_BLOB_ROOT',
    'GM_ASSET_CACHE_DIR',
    'GM_VERIFY_SOFTWARE_GL',
    // gm publish runs timed-out tests again on one worker under host load (og#1641).
    'VITEST_MAX_WORKERS',
    // These harmless paths are used by the publish command's isolated test fixture.
    'PNPM_LOG',
    'BUILD_ARGS_LOG',
    'BUILD_ENV_LOG',
    'ASSET_CACHE_SENTINEL',
  ];
  const result: Record<string, string> = { CODEX_HOME: profileDir, GIT_TERMINAL_PROMPT: '0' };
  for (const name of allowed) if (env[name] !== undefined) result[name] = env[name]!;
  return result;
}
