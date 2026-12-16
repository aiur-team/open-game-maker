import type { LockEntry } from '@ogm/contracts';

import type { BoundaryFile, BoundaryReason, BoundaryRule } from '../types.js';

/* Lock paths are relative to the game folder; in a games monorepo the tree's paths carry the game folder prefix. */
function gameRelative(path: string, gamePath: string | undefined): string {
  const normalized = path.replaceAll('\\', '/');
  if (gamePath === undefined) return normalized;
  const prefix = gamePath.replaceAll('\\', '/').replace(/\/+$/, '') + '/';
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
}

function isAsset(file: BoundaryFile, gamePath: string | undefined): boolean {
  return file.status !== 'removed' && gameRelative(file.path, gamePath).startsWith('assets/');
}

function inRepo(entry: LockEntry): boolean {
  return (entry.source ?? 'vendored') === 'vendored';
}

function detail(entry: LockEntry, rule: string): BoundaryReason {
  return { code: 'rights', path: entry.path, detail: `${entry.id}: ${rule}` };
}

function entryReasons(
  entry: LockEntry,
  input: Parameters<BoundaryRule>[0],
  sourceHashes?: ReadonlySet<string>,
): BoundaryReason[] {
  const reasons: BoundaryReason[] = [];
  const hasInGame = entry.rights.uses.includes('in-game');
  const draftPlaceholder = input.mode === 'diff' && input.draft && entry.rights.uses.includes('placeholder');
  if (!hasInGame && !draftPlaceholder) {
    reasons.push(
      detail(
        entry,
        input.mode === 'tree' ? 'placeholder-only assets cannot be published' : 'rights do not allow in-game use',
      ),
    );
  }
  if (
    sourceHashes !== undefined &&
    !inRepo(entry) &&
    input.lockfile?.audience !== 'public' &&
    entry.rights.audience === 'private' &&
    entry.rights.redistribution === 'none' &&
    !sourceHashes.has(entry.sha256) &&
    !entry.files?.some(({ sha256 }) => sourceHashes.has(sha256))
  ) {
    return reasons;
  }
  /* A private game's builds are served only behind login; vendored.ts still keeps its bytes out of the repo. */
  const privateGame = input.lockfile?.audience !== 'public' && input.visibility === 'private';
  if (entry.rights.redistribution === 'none' && !privateGame) {
    reasons.push(detail(entry, 'rights prohibit redistribution outside a private game'));
  }
  if (input.visibility === 'public' && entry.rights.audience === 'private') {
    reasons.push(detail(entry, 'private-audience asset cannot enter a public repository'));
  }
  return reasons;
}

export const rightsRule: BoundaryRule = (input) => {
  if (input.lockfile === null) {
    return input.mode === 'tree'
      ? [{ code: 'rights', path: 'assets.lock.json', detail: 'assets.lock.json is missing' }]
      : [];
  }

  /* Library and blob entries name bytes outside the repo (D-ASSETS-REFERENCE); only vendored ones own repo files. */
  const repoFiles = new Map<string, { entry: LockEntry; sha256: string }>();
  for (const entry of input.lockfile.assets.filter(inRepo)) {
    for (const locked of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
      repoFiles.set(locked.path.replaceAll('\\', '/'), { entry, sha256: locked.sha256 });
    }
  }
  const files = new Map(
    input.files
      .filter((file) => file.status !== 'removed')
      .map((file) => [gameRelative(file.path, input.gamePath), file]),
  );
  // A public source tree must contain neither the locked asset nor its companions.
  const sourceHashes =
    input.visibility === 'public' && input.privateInstance === true
      ? new Set(input.files.filter((file) => file.status !== 'removed').map((file) => file.sha256))
      : undefined;
  const reasons: BoundaryReason[] = [];
  const checked = new Set<string>();

  for (const file of input.files.filter((candidate) => isAsset(candidate, input.gamePath))) {
    const locked = repoFiles.get(gameRelative(file.path, input.gamePath));
    if (locked === undefined) continue;
    if (file.sha256 !== locked.sha256) {
      reasons.push({ ...detail(locked.entry, 'sha256 does not match assets.lock.json'), path: file.path });
    }
    if (checked.has(locked.entry.id)) continue;
    checked.add(locked.entry.id);
    reasons.push(...entryReasons(locked.entry, input));
  }

  const checkWholeLock = input.mode === 'tree' || files.has('assets.lock.json');
  if (checkWholeLock) {
    for (const entry of input.lockfile.assets) {
      if (!checked.has(entry.id)) reasons.push(...entryReasons(entry, input, sourceHashes));
    }
    if (input.mode === 'tree') {
      for (const [path, locked] of repoFiles) {
        if (!files.has(path)) reasons.push({ ...detail(locked.entry, 'locked asset file is missing'), path });
      }
    }
  }
  return reasons;
};
