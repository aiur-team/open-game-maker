import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import { cachePlanSchema, type BoundaryVerdict, type LockEntry } from '@ogm/contracts';
import { lockEntrySchema } from '@ogm/contracts/assets';

import { exportPack } from '../../../assets-export/plan.js';
import { EXIT, type GmContext } from '../../../command.js';
import { InvalidLockError } from '../../../lock.js';
import { checkPublishManifests } from '../../../publish-assets.js';
import { unlisted, type References } from '../../../references.js';
import type { Refusal } from '../../../rules.js';

function unknownIdRefusal(id: string, path: string, detail: string): Refusal {
  return { code: 'rights', rule: 'unknown-id', id, path, detail };
}

/**
 * A built release (`--artifact`) ships its locked assets content-addressed under `a/`, and `assets/cache-plan.json` names
 * the asset ids each one was built from. Everything else in a build (code chunks, wasm, gm's own JSON) is bundler
 * output, not a licensed asset. Every shipped asset must be in the plan and every id it came from must be locked.
 */
export async function shippedRefusals(
  cwd: string,
  locked: ReadonlySet<string>,
  checkingExport: boolean,
): Promise<Refusal[]> {
  const planPath = join(cwd, 'assets', 'cache-plan.json');
  const planned = new Map<string, string[]>();
  if (existsSync(planPath)) {
    let plan;
    try {
      plan = cachePlanSchema.parse(JSON.parse(await readFile(planPath, 'utf8')) as unknown);
    } catch (error) {
      return [
        unknownIdRefusal(
          'assets/cache-plan.json',
          'assets/cache-plan.json',
          `invalid cache plan: ${(error as Error).message}`,
        ),
      ];
    }
    for (const entry of plan.entries) {
      const name = /(?:^|\/)a\/([^/]+)$/.exec(entry.url)?.[1];
      if (name) planned.set(name, [...(planned.get(name) ?? []), ...(entry.ids ?? [])]);
    }
  }
  const directory = await readdir(join(cwd, 'a')).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    if (!checkingExport) throw error;
    return null;
  });
  if (directory === null) return [unknownIdRefusal('a', 'a', 'shipped assets could not be read')];
  const shipped = directory.map((name) => name.replace(/\.br$/, ''));
  const refusals: Refusal[] = [];
  for (const name of [...new Set([...shipped, ...planned.keys()])].sort()) {
    const path = `a/${name}`;
    const ids = planned.get(name) ?? [];
    if (ids.length === 0) {
      refusals.push(unknownIdRefusal(path, path, 'shipped asset names no asset in the build cache plan'));
    }
    for (const id of new Set(ids)) {
      if (!locked.has(id)) {
        refusals.push(unknownIdRefusal(id, path, 'shipped asset is not represented in assets.lock.json'));
      }
    }
  }
  return refusals;
}

/** Every asset id the game's code names must be on its list: the list is what the build ships. */
export function unlistedRefusals(listed: Iterable<string>, references: References | null): Refusal[] {
  if (references === null) return [];
  return unlisted(listed, references).map(({ id, file }) => ({
    code: 'rights',
    rule: 'unlisted',
    id,
    path: file,
    detail: `${file} uses it but assets.lock.json does not list it. Try: gm assets ${id.startsWith('t3:') ? 'register <path>' : `use ${id}`}`,
  }));
}

export function printRefusals(ctx: GmContext, refusals: Refusal[]): void {
  const reasons: BoundaryVerdict['reasons'] = refusals.map((item) => ({
    code: 'rights',
    path: item.path,
    detail: `${item.id} ${item.rule} ${item.detail}`,
  }));
  if (ctx.json) ctx.out(JSON.stringify({ allowed: reasons.length === 0, reasons } satisfies BoundaryVerdict));
  else for (const item of refusals) ctx.err(`${item.id}  ${item.rule}  ${item.detail}`);
}

const rawAssetsSchema = z.object({ assets: z.array(z.unknown()) });
const assetIdentitySchema = lockEntrySchema.pick({ id: true }).extend({
  credit: lockEntrySchema.shape.credit.catch(undefined),
  derived_from: lockEntrySchema.shape.derived_from.catch(undefined),
  license: lockEntrySchema.shape.license.catch('unknown licence'),
  meta: lockEntrySchema.shape.meta.catch(undefined),
  path: lockEntrySchema.shape.path.catch('assets.lock.json'),
});

export function invalidLockRefusals(error: unknown, checkingExport: boolean): Refusal[] {
  const lockRefusal: Refusal = {
    code: 'rights',
    rule: 'stale-rights',
    id: 'assets.lock.json',
    detail: error instanceof Error ? error.message : String(error),
  };
  if (!checkingExport || !(error instanceof InvalidLockError)) return [lockRefusal];
  const raw = rawAssetsSchema.safeParse(error.input);
  if (!raw.success) return [lockRefusal];

  // An invalid lock always fails. Read the rejected entries only to identify affected assets in the verdict.
  const refusals = new Map<number, Refusal>();
  let hasOtherIssues = false;
  for (const issue of error.validation.issues) {
    const [root, index, field] = issue.path;
    if (root !== 'assets' || typeof index !== 'number' || field !== 'rights') {
      hasOtherIssues = true;
      continue;
    }
    if (refusals.has(index)) continue;
    const entry = assetIdentitySchema.safeParse(raw.data.assets[index]);
    if (!entry.success) {
      hasOtherIssues = true;
      continue;
    }
    const detail = issue.code === 'custom' ? issue.message : 'Asset has missing or invalid rights';
    refusals.set(index, exportRefusal(entry.data, detail));
  }
  return [...refusals.values(), ...(hasOtherIssues || refusals.size === 0 ? [lockRefusal] : [])];
}

export function exportRefusal(
  entry: Pick<LockEntry, 'id' | 'path' | 'license' | 'credit' | 'derived_from' | 'meta'>,
  detail: string,
): Refusal {
  return {
    code: 'rights',
    rule: 'export',
    id: entry.id,
    path: entry.path,
    detail: `${exportPack(entry)} ${entry.license}: ${detail}`,
  };
}

export function untrackedFileRefusals(files: string[], lockedPaths: ReadonlySet<string> = new Set()): Refusal[] {
  return files
    .filter((path) => !lockedPaths.has(path))
    .map((path) => unknownIdRefusal(path, path, 'file is not represented in assets.lock.json'));
}

export async function stagedManifestRefusals(cwd: string): Promise<Refusal[]> {
  /* Publish stages loading-assets.json and host-media beside the lock; one bad id there blocked Blobs (#2028). */
  const staging = await checkPublishManifests(cwd);
  return staging ? [{ code: 'rights', rule: 'stale-rights', id: 'staged manifests', detail: staging }] : [];
}

export async function missingLock(
  cwd: string,
  files: string[],
  references: References | null,
  refusals: Refusal[],
  { overlay, artifact, checkingExport }: { overlay: boolean; artifact: boolean; checkingExport: boolean },
): Promise<Refusal[]> {
  const missingLockRefusals = untrackedFileRefusals(files);
  if (overlay)
    missingLockRefusals.push({
      code: 'rights',
      rule: 'missing-file',
      id: 'assets.lock.json',
      path: 'ogm/assets.lock.json',
      detail: 'an overlay requires its asset lock',
    });
  missingLockRefusals.push(...unlistedRefusals([], references));
  missingLockRefusals.push(...refusals);
  if (artifact) {
    if (checkingExport) {
      missingLockRefusals.push({
        code: 'rights',
        rule: 'export',
        id: 'assets.lock.json',
        path: 'assets.lock.json',
        detail: 'a built release needs an asset lock for an export rights check',
      });
    }
    missingLockRefusals.push(...(await shippedRefusals(cwd, new Set(), checkingExport)));
  }
  return missingLockRefusals;
}

export function finishCheck(ctx: GmContext, publish: boolean, refusals: Refusal[]): number {
  printRefusals(ctx, refusals);
  ctx.emit('assets.check', { publish, violations: refusals.length });
  return refusals.length === 0 ? EXIT.ok : EXIT.failed;
}
