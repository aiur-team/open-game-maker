import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

import {
  AssetAllowlist,
  AssetDecisions,
  AssetPackRules,
  serializeAssetAllowlist,
  serializeAssetDecisions,
  serializeAssetPackRules,
  type AssetAllowlist as List,
  type AssetDecisions as Decisions,
  type AssetPackRules as Rules,
} from '@ogm/contracts';

import { CommandError, UsageError } from './command.js';
import { gameDir, workspaceRoot } from './outbox.js';

export function allowlistPath(cwd: string): string {
  const root = workspaceRoot(cwd);
  const game = gameDir(cwd, root);
  if (!existsSync(join(game, 'gm.manifest.json'))) {
    throw new UsageError('not inside a game workspace', 'run gm from a game folder');
  }
  const slug = basename(game);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)) {
    throw new UsageError('invalid game folder name', 'use a game folder named with its slug');
  }
  const file = join(root, 'docs', slug, 'assets.allow.json');
  for (const path of [join(root, 'docs'), join(root, 'docs', slug), file]) {
    try {
      if (lstatSync(path).isSymbolicLink()) throw new CommandError(`asset allowlist path is a symbolic link: ${path}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return file;
}

export function readAllowlist(file: string): List {
  if (existsSync(`${file}.transaction`))
    throw new CommandError(
      'incomplete asset selection update; retry gm assets allow to recover; if a stale lock remains, remove it only after confirming no gm assets allow is running',
    );
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, assets: [] };
    throw error;
  }
  try {
    return AssetAllowlist.parse(JSON.parse(text));
  } catch {
    throw new CommandError(`invalid asset allowlist: ${file}`);
  }
}

export function writeAllowlist(file: string, list: List): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = join(dirname(file), `.assets.allow.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, serializeAssetAllowlist(list), { flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function rulesPath(file: string): string {
  const path = join(dirname(file), 'assets.pack-rules.json');
  try {
    if (lstatSync(path).isSymbolicLink()) throw new CommandError(`asset pack rules path is a symbolic link: ${path}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return path;
}

export function readPackRules(file: string): Rules {
  if (existsSync(`${file}.transaction`))
    throw new CommandError(
      'incomplete asset selection update; retry gm assets allow to recover; if a stale lock remains, remove it only after confirming no gm assets allow is running',
    );
  const path = rulesPath(file);
  try {
    return AssetPackRules.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, packs: [], excluded: [] };
    throw new CommandError(`invalid asset pack rules: ${path}`);
  }
}

export function writePackRules(file: string, rules: Rules): void {
  const path = rulesPath(file);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.assets.pack-rules.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, serializeAssetPackRules(rules), { flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function decisionsPath(file: string): string {
  const path = join(dirname(file), 'assets.decisions.json');
  try {
    if (lstatSync(path).isSymbolicLink()) throw new CommandError(`asset decisions path is a symbolic link: ${path}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return path;
}

export function readAssetDecisions(file: string): Decisions {
  if (existsSync(`${file}.transaction`)) throw new CommandError('incomplete asset selection update');
  const path = decisionsPath(file);
  try {
    return AssetDecisions.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, assets: [] };
    throw new CommandError(`invalid asset decisions: ${path}`);
  }
}

function writeAssetDecisions(file: string, decisions: Decisions): void {
  const path = decisionsPath(file);
  const temporary = join(dirname(path), `.assets.decisions.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, serializeAssetDecisions(decisions), { flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** A journal makes interrupted selection changes fail closed and replay on the next write. */
export function writeSelection(file: string, list: List, rules: Rules, decisions?: Decisions): void {
  const transaction = `${file}.transaction`;
  const temporary = `${transaction}.${randomUUID()}.tmp`;
  const revisedRules = AssetPackRules.parse({ ...rules, revision: randomUUID() });
  try {
    writeFileSync(
      temporary,
      JSON.stringify({
        list: AssetAllowlist.parse(list),
        rules: revisedRules,
        ...(decisions ? { decisions: AssetDecisions.parse(decisions) } : {}),
      }),
      {
        flag: 'wx',
      },
    );
    linkSync(temporary, transaction);
  } finally {
    rmSync(temporary, { force: true });
  }
  writePackRules(file, revisedRules);
  if (decisions) writeAssetDecisions(file, decisions);
  writeAllowlist(file, list);
  rmSync(transaction);
}

/** A stable sidecar revision makes a two-file snapshot possible without writing to the checkout. */
export function readSelection(
  file: string,
  sources = { list: readAllowlist, rules: readPackRules },
): { list: List; rules: Rules } {
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = sources.rules(file);
    const list = sources.list(file);
    const after = sources.rules(file);
    if (JSON.stringify(before) === JSON.stringify(after)) return { list, rules: after };
  }
  throw new CommandError('asset selection changed while reading; retry the command');
}

/** Read decisions with the same stable selection revision used by the search path. */
export function readDecisionSelection(file: string): { list: List; rules: Rules; decisions: Decisions } {
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = readPackRules(file);
    const list = readAllowlist(file);
    const decisions = readAssetDecisions(file);
    const after = readPackRules(file);
    if (JSON.stringify(before) === JSON.stringify(after)) return { list, rules: after, decisions };
  }
  throw new CommandError('asset selection changed while reading; retry the command');
}

function recoverSelection(file: string): void {
  const transaction = `${file}.transaction`;
  if (!existsSync(transaction)) return;
  if (lstatSync(transaction).isSymbolicLink())
    throw new CommandError(`asset selection transaction is a symbolic link: ${transaction}`);
  let saved: { list: List; rules: Rules; decisions?: Decisions };
  try {
    const raw = JSON.parse(readFileSync(transaction, 'utf8')) as { list: unknown; rules: unknown; decisions?: unknown };
    saved = {
      list: AssetAllowlist.parse(raw.list),
      rules: AssetPackRules.parse(raw.rules),
      ...(raw.decisions === undefined ? {} : { decisions: AssetDecisions.parse(raw.decisions) }),
    };
  } catch {
    throw new CommandError(`invalid asset selection transaction: ${transaction}`);
  }
  writePackRules(file, saved.rules);
  if (saved.decisions) writeAssetDecisions(file, saved.decisions);
  writeAllowlist(file, saved.list);
  rmSync(transaction);
}

/** Refuse concurrent writers rather than silently losing a selection. */
export function withAllowlistLock<T>(file: string, work: () => T): T {
  mkdirSync(dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  let handle: number;
  try {
    handle = openSync(lock, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new CommandError(`another write holds ${lock}; retry, or remove it if no gm assets allow is running`);
    }
    throw error;
  }
  try {
    closeSync(handle);
    recoverSelection(file);
    return work();
  } finally {
    rmSync(lock, { force: true });
  }
}
