import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, resolve } from 'node:path';

import type { AssetsLock, LockEntry } from '@ogm/contracts';
import { derivativeFailures } from '@ogm/game-repo-template';

import { checkedGameInventory, snapshotGameCheck } from '../../asset-inventory.js';
import { assetFolders } from '../../asset-game-paths.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { resolveContainedPath } from '../../context.js';
import { readLock, sha256File, writeLock } from '../../lock.js';
import {
  entrySource,
  isLibraryVendor,
  repoPaths,
  resolveEntry,
  type Locations,
  type ResolvedFile,
} from '../../resolve.js';

type Refusal = { id: string; rule: string; detail: string; fix: string };
type PlannedFile = ResolvedFile & { destination: string; repoPath: string; present: boolean };
type VendorPlan = { entry: LockEntry; files: PlannedFile[] };
type DestinationResult = { ok: true; file: PlannedFile } | { ok: false; refusal: Refusal };
type PlanResult = { ok: true; plan: VendorPlan } | { ok: false; refusal: Refusal };

function refusalLine(refusal: Refusal): string {
  return `${refusal.id}  ${refusal.rule}  ${refusal.detail}. Try: ${refusal.fix}`;
}

function collectionSlug(id: string): string {
  return id.slice(id.indexOf(':') + 1, id.indexOf('/'));
}

/** Keep each source tree intact and isolate equal pack paths under their collection slug. */
export function vendorPath(entry: LockEntry, path: string, prefix = ''): string | null {
  const portable = path.replaceAll('\\', '/');
  const own = portable.startsWith(prefix) ? portable.slice(prefix.length) : portable;
  const normalized = own.replace(/^assets\//u, '');
  if (normalized.startsWith('/') || /^[A-Za-z]:\//u.test(normalized)) return null;

  const root = posix.join('assets', collectionSlug(entry.id));
  const candidate = posix.join(root, normalized);
  const fromRoot = posix.relative(root, candidate);
  return fromRoot !== '' && fromRoot !== '..' && !fromRoot.startsWith('../') && !posix.isAbsolute(fromRoot)
    ? `${prefix}${candidate}`
    : null;
}

async function ensureRepoDirectory(cwd: string, repoPath: string): Promise<boolean> {
  let current = cwd;
  for (const part of dirname(repoPath).replaceAll('\\', '/').split('/').filter(Boolean)) {
    current = join(current, part);
    try {
      const found = await lstat(current);
      if (found.isSymbolicLink() || !found.isDirectory()) return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await mkdir(current);
    }
  }
  return (await resolveContainedPath(cwd, current)) !== null;
}

async function destinationRefusal(
  cwd: string,
  entry: LockEntry,
  file: ResolvedFile,
  held: Map<string, string>,
  prefix: string,
): Promise<DestinationResult> {
  const repoPath = vendorPath(entry, file.path, prefix);
  if (repoPath === null) {
    return {
      ok: false,
      refusal: {
        id: entry.id,
        rule: 'unsafe-destination',
        detail: `${file.path} escapes the asset collection directory`,
        fix: `remove the unsafe path from assets.lock.json, then retry gm assets vendor ${entry.id}`,
      },
    };
  }
  const heldBy = held.get(repoPath);
  if (heldBy !== undefined && heldBy !== entry.id) {
    return {
      ok: false,
      refusal: {
        id: entry.id,
        rule: 'name-collision',
        detail: `${repoPath} is already owned by ${heldBy}`,
        fix: `gm assets why ${entry.id}`,
      },
    };
  }

  const destination = resolve(cwd, repoPath);
  if (!(await ensureRepoDirectory(cwd, repoPath))) {
    return {
      ok: false,
      refusal: {
        id: entry.id,
        rule: 'unsafe-destination',
        detail: `${repoPath} resolves outside the game repo`,
        fix: 'replace the assets path with a real directory',
      },
    };
  }

  let present = false;
  try {
    const current = await lstat(destination);
    if (current.isSymbolicLink() || !current.isFile() || (await sha256File(destination)) !== file.sha256) {
      return {
        ok: false,
        refusal: {
          id: entry.id,
          rule: 'name-collision',
          detail: `${repoPath} already contains different bytes or is not a regular file`,
          fix: `move that path, then retry gm assets vendor ${entry.id}`,
        },
      };
    }
    present = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  return { ok: true, file: { ...file, destination, repoPath, present } };
}

function vendoredEntry(entry: LockEntry, files: PlannedFile[]): LockEntry {
  const [primary, ...companions] = files;
  return {
    ...entry,
    path: primary!.repoPath,
    sha256: primary!.sha256,
    source: 'vendored',
    ...(companions.length === 0
      ? { files: undefined }
      : { files: companions.map((file) => ({ path: file.repoPath, sha256: file.sha256 })) }),
  };
}

async function planEntry(
  entry: LockEntry,
  locations: Locations,
  held: Map<string, string>,
  prefix: string,
): Promise<PlanResult> {
  if (entry.rights.redistribution !== 'free') {
    return {
      ok: false,
      refusal: {
        id: entry.id,
        rule: 'no-redistribution',
        detail: `effective rights are ${entry.rights.redistribution}, so the files cannot be vendored into the repo`,
        fix: `gm assets why ${entry.id}`,
      },
    };
  }

  const resolution = await resolveEntry(entry, locations);
  if (!resolution.ok) {
    return {
      ok: false,
      refusal: {
        id: entry.id,
        rule: resolution.rule,
        detail: resolution.detail,
        fix: resolution.fix,
      },
    };
  }
  if (entrySource(entry) === 'vendored') return { ok: true, plan: { entry, files: [] } };

  const files: PlannedFile[] = [];
  const ownPaths = new Set<string>();
  for (const resolved of resolution.files) {
    const target = await destinationRefusal(locations.cwd, entry, resolved, held, prefix);
    if (!target.ok) return target;
    if (ownPaths.has(target.file.repoPath)) {
      return {
        ok: false,
        refusal: {
          id: entry.id,
          rule: 'name-collision',
          detail: `${target.file.repoPath} would hold more than one source file`,
          fix: `gm assets why ${entry.id}`,
        },
      };
    }
    ownPaths.add(target.file.repoPath);
    files.push(target.file);
  }
  return { ok: true, plan: { entry, files } };
}

async function applyPlans(cwd: string, lock: AssetsLock, plans: VendorPlan[]): Promise<AssetsLock> {
  const replacements = new Map<string, LockEntry>();
  const staged: Array<{ file: PlannedFile; temporary: string }> = [];
  try {
    for (const plan of plans) {
      if (plan.files.length === 0) continue;
      for (const file of plan.files.filter((candidate) => !candidate.present)) {
        const temporary = join(
          dirname(file.destination),
          `.${basename(file.destination)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
        );
        staged.push({ file, temporary });
        await copyFile(file.absolute, temporary, constants.COPYFILE_EXCL);
        if ((await sha256File(temporary)) !== file.sha256) {
          throw new Error(`copied asset failed sha256 verification: ${relative(cwd, file.destination)}`);
        }
      }
      replacements.set(plan.entry.id, vendoredEntry(plan.entry, plan.files));
    }

    for (const { file, temporary } of staged) await rename(temporary, file.destination);
  } finally {
    await Promise.all(staged.map(({ temporary }) => rm(temporary, { force: true })));
  }
  return replacements.size === 0
    ? lock
    : { ...lock, assets: lock.assets.map((entry) => replacements.get(entry.id) ?? entry) };
}

function requireGameBudget(sizes: Iterable<number>): void {
  if ([...sizes].reduce((sum, size) => sum + size, 0) > 64 * 1024 * 1024)
    throw new UsageError('vendored game assets exceed 64 MiB in total', 'gm assets vendor <id>');
}

export const command: GmCommand = {
  name: 'assets vendor',
  summary: 'copy redistributable game-owned assets; library packs must stay on the host',
  usage: '<id...>',
  example: 'assets vendor t3:coin-hop/model/door',
  flags: {},
  async run(ctx, args) {
    const ids = [...new Set(args)];
    if (ids.length === 0) throw new UsageError('no asset id given', 'gm assets vendor <id...>');
    const { metadata, files, prefix } = assetFolders(ctx.cwd);
    const lock = await readLock(metadata);
    if (lock === null) throw new UsageError('assets.lock.json not found', 'gm assets use <id>');

    const byId = new Map(lock.assets.map((entry) => [entry.id, entry]));
    const library = ids.find((id) => byId.has(id) && isLibraryVendor(id));
    if (library) throw new UsageError('library assets must be referenced, not vendored', `gm assets use ${library}`);
    const hashes = (entry: LockEntry) => [entry.sha256, ...(entry.files ?? []).map((file) => file.sha256)];
    const wanted = new Set(ids.flatMap((id) => (byId.has(id) ? hashes(byId.get(id)!) : [])));
    const forbidden = new Set(
      lock.assets
        .filter(
          (entry) => entry.source === 'library' || (entry.source === 'blob' && entry.rights.redistribution !== 'free'),
        )
        .flatMap(hashes),
    );
    if ([...wanted].some((hash) => forbidden.has(hash))) {
      throw new UsageError('library asset or restricted blob bytes cannot be vendored', 'gm assets use <id>');
    }
    if (wanted.size > 0) {
      try {
        const snapshot = new Map<string, number>();
        const sizes = new Set<number>();
        for (const entry of lock.assets.filter(
          (asset) => entrySource(asset) === 'vendored' || ids.includes(asset.id),
        )) {
          const result = await resolveEntry(entry, {
            cwd: files,
            assetsRoot: ctx.assetsRoot,
            blobRoot: ctx.blobRoot,
          });
          if (!result.ok) {
            ctx.err(refusalLine({ id: entry.id, rule: result.rule, detail: result.detail, fix: result.fix }));
            return EXIT.usage;
          }
          for (const file of result.files) {
            const size = (await stat(file.absolute)).size;
            if (size > 25 * 1024 * 1024) {
              throw new UsageError(`${file.path} exceeds 25 MiB`, `gm assets why ${entry.id}`);
            }
            sizes.add(size);
            const path = entrySource(entry) === 'vendored' ? file.path : vendorPath(entry, file.path, prefix);
            if (path !== null) snapshot.set(path, size);
          }
        }
        requireGameBudget(snapshot.values());
        const checked = await checkedGameInventory(metadata, ctx.assetsRoot);
        const search = { hashes: wanted, sizes: async () => sizes, entries: lock.assets };
        const { sources, matches } = await snapshotGameCheck(checked, lock.assets, search);
        const proposed = lock.assets.map((entry) =>
          ids.includes(entry.id) ? { ...entry, source: 'vendored' as const } : entry,
        );
        const failure = derivativeFailures(proposed, [], sources)[0];
        if (failure) throw new UsageError(failure.detail, `gm assets why ${failure.entry.id}`);
        for (const hash of matches) forbidden.add(hash);
      } catch (error) {
        if (error instanceof UsageError) throw error;
        throw new UsageError(
          error instanceof Error ? error.message : 'asset inventory unavailable',
          'gm assets inventory',
        );
      }
    }
    if ([...wanted].some((hash) => forbidden.has(hash))) {
      throw new UsageError('library asset or restricted blob bytes cannot be vendored', 'gm assets use <id>');
    }
    const held = new Map<string, string>(
      lock.assets.flatMap((entry) => repoPaths(entry).map((path) => [path.replaceAll('\\', '/'), entry.id] as const)),
    );
    const locations: Locations = { cwd: files, assetsRoot: ctx.assetsRoot, blobRoot: ctx.blobRoot };
    const plans: VendorPlan[] = [];
    const refusals: Refusal[] = [];
    for (const id of ids) {
      const entry = byId.get(id);
      if (entry === undefined) {
        refusals.push({
          id,
          rule: 'unknown-id',
          detail: 'asset is not present in assets.lock.json',
          fix: `gm assets use ${id}`,
        });
        continue;
      }
      const planned = await planEntry(entry, locations, held, prefix);
      if (!planned.ok) refusals.push(planned.refusal);
      else {
        plans.push(planned.plan);
        for (const file of planned.plan.files) held.set(file.repoPath, entry.id);
      }
    }

    const updated = await applyPlans(files, lock, plans);
    if (updated !== lock) await writeLock(metadata, updated);
    refusals.forEach((refusal) => ctx.err(refusalLine(refusal)));
    ctx.emit('assets.vendor', { ids, vendored: plans.length, refused: refusals.length });
    return refusals.length === 0 ? EXIT.ok : EXIT.usage;
  },
};
