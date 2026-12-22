import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

import { CommandError } from '../command.js';
import { publishSandboxEnv } from '../publish-sandbox.js';
import { removePrivateTree } from './cleanup.js';

type Environment = Record<string, string | undefined>;
export type SandboxOptions = {
  sandboxBinary: string;
  toolchains?: string[];
  corepackCache?: string;
  pnpmStore?: string;
  npmCache?: string;
  protectedRoots?: string[];
  conformanceBrowserCache?: string;
};

function within(path: string, parent: string): boolean {
  const part = relative(parent, path);
  return part === '' || (!part.startsWith(`..${sep}`) && part !== '..' && !isAbsolute(part));
}

function nativeSandbox(path: string): string {
  if (!isAbsolute(path)) throw new CommandError('sandbox binary must be an absolute path');
  try {
    const binary = realpathSync(path);
    accessSync(binary, constants.X_OK);
    const fd = openSync(binary, 'r');
    const magic = Buffer.alloc(4);
    try {
      readSync(fd, magic, 0, magic.length, 0);
    } finally {
      closeSync(fd);
    }
    if (!magic.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) throw new Error('not a native Linux binary');
    return binary;
  } catch {
    throw new CommandError('sandbox binary must be an installed, executable native Linux binary');
  }
}

function copyTrustedDirectory(
  source: string,
  destination: string,
  checkout: string,
  homes: string[],
  protectedRoots: string[],
): void {
  if (!isAbsolute(source)) throw new CommandError('toolchain and cache paths must be absolute');
  let real: string;
  try {
    real = realpathSync(source);
    if (!statSync(real).isDirectory()) throw new Error('not a directory');
  } catch {
    throw new CommandError('cannot read a toolchain or cache directory');
  }
  const privatePaths = [
    ...homes.flatMap((home) =>
      ['.config', '.ssh', '.aws', '.codex', '.claude', '.aiur', '.local/share/ogm', '.cache/ogm'].map((path) => {
        const candidate = join(home, path);
        return existsSync(candidate) ? realpathSync(candidate) : candidate;
      }),
    ),
    ...protectedRoots,
  ];
  if (
    homes.some((home) => within(home, real)) ||
    within(checkout, real) ||
    within(real, checkout) ||
    privatePaths.some((path) => within(path, real) || within(real, path))
  )
    throw new CommandError('toolchain or cache directory overlaps the checkout or protected host files');
  cpSync(real, destination, { recursive: true, verbatimSymlinks: true, errorOnExist: true });
}

function sandboxConfig(
  checkout: string,
  readonly: string[],
  denied: string[],
  allowLoopbackNamespace: boolean,
): string {
  const filesystem = [
    '":slash_tmp" = "deny"',
    ...denied.map((path) => `${JSON.stringify(path)} = "deny"`),
    `${JSON.stringify(checkout)} = "write"`,
    `${JSON.stringify(join(checkout, '.git'))} = "deny"`,
    ...readonly.map((path) => `${JSON.stringify(path)} = "read"`),
  ];
  return [
    'default_permissions = "gamebuilder"',
    '[shell_environment_policy]',
    'inherit = "all"',
    '[permissions.gamebuilder]',
    'extends = ":workspace"',
    '[permissions.gamebuilder.filesystem]',
    ...filesystem,
    ...(allowLoopbackNamespace
      ? [
          '[permissions.gameconformance]',
          'extends = ":workspace"',
          '[permissions.gameconformance.filesystem]',
          // A new network namespace cannot hide filesystem-backed Unix sockets.
          '":root" = "deny"',
          '":minimal" = "read"',
          '"/run" = "deny"',
          ...filesystem,
          '[permissions.gameconformance.network]',
          'enabled = true',
        ]
      : []),
    '',
  ].join('\n');
}

/** Restrict recipe code to the checkout, hide its Git metadata and the host home, and disable network access. */
export function createImportSandbox(checkout: string, env: Environment, options: SandboxOptions) {
  if (process.platform !== 'linux') throw new CommandError('import builds require the Linux Codex sandbox');
  const binary = nativeSandbox(options.sandboxBinary);
  const requestedHome = env.HOME ?? homedir();
  if (!isAbsolute(requestedHome)) throw new CommandError('cannot determine a safe host home for the import sandbox');
  let home: string;
  let accountHome: string;
  try {
    home = realpathSync(requestedHome);
    accountHome = realpathSync(userInfo().homedir);
  } catch {
    throw new CommandError('cannot resolve the host home for the import sandbox');
  }
  const homes = [...new Set([home, accountHome])];
  if (homes.includes('/')) throw new CommandError('cannot determine a safe host home for the import sandbox');
  if (homes.some((path) => within(path, checkout)))
    throw new CommandError('the checkout must not contain a host home directory');
  const protectedRoots = (options.protectedRoots ?? []).map((path) => {
    if (!isAbsolute(path)) throw new CommandError('protected asset paths must be absolute');
    return existsSync(path) ? realpathSync(path) : path;
  });
  if (protectedRoots.some((root) => within(checkout, root)))
    throw new CommandError('the checkout overlaps a protected asset path');
  const parent = dirname(checkout);
  const systemTmp = realpathSync('/tmp');
  const profile = mkdtempSync(join(parent, '.ogm-import-profile-'));
  let scratch: string | undefined;
  try {
    scratch = mkdtempSync(join(checkout, '.ogm-import-tmp-'));
    const runner = join(scratch, 'codex');
    copyFileSync(binary, runner, constants.COPYFILE_EXCL);
    chmodSync(runner, 0o700);
    const toolchainPaths: string[] = [];
    const readonly = [runner];
    for (const [index, source] of (options.toolchains ?? []).entries()) {
      const target = join(scratch, `toolchain-${index}`);
      copyTrustedDirectory(source, target, checkout, homes, protectedRoots);
      toolchainPaths.push(join(target, 'bin'), target);
      if (options.conformanceBrowserCache) readonly.push(target);
    }
    const corepack = options.corepackCache ? join(scratch, 'corepack') : undefined;
    const store = options.pnpmStore ? join(scratch, 'pnpm-store') : undefined;
    if (corepack) copyTrustedDirectory(options.corepackCache!, corepack, checkout, homes, protectedRoots);
    if (store) copyTrustedDirectory(options.pnpmStore!, store, checkout, homes, protectedRoots);
    const npmCache = join(scratch, 'npm-cache');
    if (options.npmCache) copyTrustedDirectory(options.npmCache, npmCache, checkout, homes, protectedRoots);
    else mkdirSync(npmCache);
    const browsers = options.conformanceBrowserCache ? join(scratch, 'browsers') : undefined;
    if (browsers) {
      copyTrustedDirectory(options.conformanceBrowserCache!, browsers, checkout, homes, protectedRoots);
      readonly.push(browsers);
    }
    const denied = homes.filter(
      (path) => !within(path, systemTmp) && !homes.some((other) => other !== path && within(path, other)),
    );
    if (!denied.some((path) => within(parent, path)) && !within(parent, systemTmp)) denied.push(parent);
    for (const root of protectedRoots) {
      if (within(root, systemTmp) && !within(root, checkout)) continue;
      if (!denied.some((path) => within(root, path)) || within(root, checkout)) denied.push(root);
    }
    const config = sandboxConfig(checkout, readonly, denied, browsers !== undefined);
    writeFileSync(join(profile, 'config.toml'), config, { mode: 0o600 });
    const childEnv = publishSandboxEnv({ ...env, HOME: home, TMPDIR: scratch, XDG_RUNTIME_DIR: scratch }, profile);
    childEnv.PATH = [...toolchainPaths, env.PATH ?? '/usr/bin:/bin'].join(':');
    childEnv.npm_config_cache = npmCache;
    if (corepack) childEnv.COREPACK_HOME = corepack;
    if (store) childEnv.npm_config_store_dir = store;
    if (browsers) childEnv.PLAYWRIGHT_BROWSERS_PATH = browsers;
    return {
      binary: runner,
      env: childEnv,
      scratch,
      cleanup() {
        removePrivateTree(scratch!);
        removePrivateTree(profile);
      },
    };
  } catch (error) {
    if (scratch) removePrivateTree(scratch);
    removePrivateTree(profile);
    throw error;
  }
}
