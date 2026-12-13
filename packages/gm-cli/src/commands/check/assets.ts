import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { z } from 'zod';

import { collectionParts, rightsForCard } from '@ogm/asset-cards/lock-entry';
import { buildPackIndex, cardById, packOf, resolve as resolveCard, type ResolvedCard } from '@ogm/asset-cards';
import { cachePlanSchema, type ArtifactExportRights, type BoundaryVerdict, type ExportBlocker } from '@ogm/contracts';
import { lockEntrySchema } from '@ogm/contracts/assets';

import { exportBlockers, exportPack, exportSourceIds, type ExportSource } from '../../assets-export/plan.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { repoVisibility, requireAssetsRoot, resolveContainedPath } from '../../context.js';
import { InvalidLockError, readLock } from '../../lock.js';
import { checkPublishManifests } from '../../publish-assets.js';
import { scanReferences, unlisted, type References } from '../../references.js';
import { repoPaths, resolveEntry } from '../../resolve.js';
import { refusalsForCheck, type LockRights, type Refusal } from '../../rules.js';

async function assetFiles(cwd: string): Promise<string[]> {
  const root = join(cwd, 'assets');
  if (!existsSync(root)) return [];
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(cwd, join(entry.parentPath, entry.name)).replaceAll(sep, '/'))
    .sort();
}

/**
 * A built release (`--artifact`) ships its locked assets content-addressed under `a/`, and `assets/cache-plan.json` names
 * the asset ids each one was built from. Everything else in a build (code chunks, wasm, gm's own JSON) is bundler
 * output, not a licensed asset. Every shipped asset must be in the plan and every id it came from must be locked.
 */
async function shippedRefusals(cwd: string, locked: ReadonlySet<string>, checkingExport: boolean): Promise<Refusal[]> {
  const refuse = (id: string, path: string, detail: string): Refusal => ({
    code: 'rights',
    rule: 'unknown-id',
    id,
    path,
    detail,
  });
  const planPath = join(cwd, 'assets', 'cache-plan.json');
  const planned = new Map<string, string[]>();
  if (existsSync(planPath)) {
    let plan;
    try {
      plan = cachePlanSchema.parse(JSON.parse(await readFile(planPath, 'utf8')) as unknown);
    } catch (error) {
      return [
        refuse('assets/cache-plan.json', 'assets/cache-plan.json', `invalid cache plan: ${(error as Error).message}`),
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
  if (directory === null) return [refuse('a', 'a', 'shipped assets could not be read')];
  const shipped = directory.map((name) => name.replace(/\.br$/, ''));
  const refusals: Refusal[] = [];
  for (const name of [...new Set([...shipped, ...planned.keys()])].sort()) {
    const path = `a/${name}`;
    const ids = planned.get(name) ?? [];
    if (ids.length === 0) refusals.push(refuse(path, path, 'shipped asset names no asset in the build cache plan'));
    for (const id of new Set(ids)) {
      if (!locked.has(id)) refusals.push(refuse(id, path, 'shipped asset is not represented in assets.lock.json'));
    }
  }
  return refusals;
}

/** Every asset id the game's code names must be on its list: the list is what the build ships. */
function unlistedRefusals(listed: string[], references: References): Refusal[] {
  return unlisted(listed, references).map(({ id, file }) => ({
    code: 'rights',
    rule: 'unlisted',
    id,
    path: file,
    detail: `${file} uses it but assets.lock.json does not list it. Try: gm assets ${id.startsWith('t3:') ? 'register <path>' : `use ${id}`}`,
  }));
}

type CheckRefusal = Refusal & { exportInfo?: { pack: string; license: string; reason: string } };

function exportBlockerFor(item: CheckRefusal): ExportBlocker {
  const info = item.exportInfo;
  return {
    kind: 'rights',
    reason: (info?.reason || item.detail || item.rule).slice(0, 200),
    ...(/^t[123]:/u.test(item.id) ? { assetId: item.id.slice(0, 120) } : {}),
    ...(info?.pack ? { pack: info.pack.slice(0, 120) } : {}),
    ...(info?.license ? { license: info.license.slice(0, 120) } : {}),
  };
}

function printRefusals(ctx: Parameters<GmCommand['run']>[0], refusals: CheckRefusal[], artifactExport: boolean): void {
  const reasons: BoundaryVerdict['reasons'] = refusals.map((item) => ({
    code: 'rights',
    path: item.path,
    detail: `${item.id} ${item.rule} ${item.detail}`,
  }));
  if (ctx.json) {
    const verdict: BoundaryVerdict = { allowed: reasons.length === 0, reasons };
    if (artifactExport) {
      const result: ArtifactExportRights = { ...verdict, blockers: refusals.map(exportBlockerFor) };
      ctx.out(JSON.stringify(result));
    } else {
      ctx.out(JSON.stringify(verdict));
    }
  } else for (const item of refusals) ctx.err(`${item.id}  ${item.rule}  ${item.detail}`);
}

const rawAssetsSchema = z.object({ assets: z.array(z.unknown()) });
const assetIdentitySchema = lockEntrySchema.pick({ id: true }).extend({
  credit: lockEntrySchema.shape.credit.catch(undefined),
  derived_from: lockEntrySchema.shape.derived_from.catch(undefined),
  license: lockEntrySchema.shape.license.catch('unknown licence'),
  meta: lockEntrySchema.shape.meta.catch(undefined),
  path: lockEntrySchema.shape.path.catch('assets.lock.json'),
});

async function currentSourceIds(assetsRoot: string, card: ResolvedCard): Promise<string[]> {
  const generated = card.generated;
  const sources = [
    ...(generated?.derived_from ?? []),
    ...(card.related ?? []).flatMap(({ rel, id }) => (rel === 'derived-from' ? [id] : [])),
  ];
  if (generated?.method !== '3d-render' || card.library_root !== `sets/${packOf(card.id)}`) {
    return sources;
  }

  // Older Sprite Forge cards omitted rights-bearing reference cards from their generated metadata.
  const { slug, version } = collectionParts(card.id);
  const extracted = await resolveContainedPath(assetsRoot, join(assetsRoot, 'sets', slug, version, 'extracted'));
  if (!extracted) throw new Error('missing sprite recipe directory');
  const { containedFile, readRecipe } = await import('../../sprite-forge.js');
  const recipe = await readRecipe(await containedFile(extracted, generated.recipe.path));
  const primary = card.source?.files.find((file) => file.role === 'primary');
  if (
    card.id !== `t1:${recipe.set}/${recipe.slug}@${recipe.version}` ||
    primary?.path !== `${recipe.slug}/${recipe.output}` ||
    primary.sha256 !== `sha256:${recipe.output_sha256}`
  ) {
    throw new Error('sprite recipe does not match card');
  }
  return [...new Set([...sources, ...recipe.derived_from, ...recipe.reference_card_ids])];
}

function invalidLockRefusals(error: unknown, checkingExport: boolean): CheckRefusal[] {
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
  const refusals = new Map<number, CheckRefusal>();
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
    const exportInfo = {
      pack: exportPack(entry.data),
      license: entry.data.license,
      reason: detail,
    };
    refusals.set(index, {
      code: 'rights',
      rule: 'export',
      id: entry.data.id,
      path: entry.data.path,
      detail: `${exportInfo.pack} ${exportInfo.license}: ${exportInfo.reason}`,
      exportInfo,
    });
  }
  return [...refusals.values(), ...(hasOtherIssues || refusals.size === 0 ? [lockRefusal] : [])];
}

export const command: GmCommand = {
  name: 'check assets',
  summary: 'verify asset files, lock integrity, publish or export rights, and that the code uses only listed assets',
  usage: '[--publish] [--export personal|shareable] [--artifact] [--repo-visibility public|private] [--json]',
  example: 'check assets --publish --repo-visibility public',
  flags: {
    publish: { type: 'boolean', default: false, help: 'apply publish-time rights rules' },
    export: { type: 'string', help: 'personal or shareable: apply export rights rules' },
    'repo-visibility': { type: 'string', help: 'public or private repository visibility' },
    artifact: {
      type: 'boolean',
      default: false,
      help: "check a built release (its assets.lock.json and a/ files) instead of a game's source",
    },
  },
  async run(ctx, _args, flags) {
    const exportMode = flags.export;
    if (exportMode !== undefined && exportMode !== 'personal' && exportMode !== 'shareable') {
      throw new UsageError('--export must be personal or shareable', 'gm help check assets');
    }
    const artifact = flags.artifact === true;
    const artifactExport = artifact && exportMode !== undefined;
    const files = artifact ? [] : await assetFiles(ctx.cwd);
    const references: References = artifact
      ? { ids: new Map(), sites: new Map(), patterns: [], sources: [] }
      : await scanReferences(ctx.cwd);
    let lock;
    try {
      lock = await readLock(ctx.cwd);
    } catch (error) {
      const refusals = invalidLockRefusals(error, exportMode !== undefined);
      printRefusals(ctx, refusals, artifactExport);
      ctx.emit('assets.check', { publish: flags.publish === true, violations: refusals.length });
      return EXIT.failed;
    }
    /* Publish stages loading-assets.json and host-media beside the lock; one bad id there blocked Blobs (#2028). */
    const staging = artifact ? null : await checkPublishManifests(ctx.cwd);
    const stagingRefusals: Refusal[] = staging
      ? [{ code: 'rights', rule: 'stale-rights', id: 'staged manifests', detail: staging }]
      : [];
    if (lock === null) {
      const refusals = files.map<Refusal>((path) => ({
        code: 'rights',
        rule: 'unknown-id',
        id: path,
        path,
        detail: 'file is not represented in assets.lock.json',
      }));
      refusals.push(...unlistedRefusals([], references));
      refusals.push(...stagingRefusals);
      if (artifact) {
        if (exportMode) {
          refusals.push({
            code: 'rights',
            rule: 'export',
            id: 'assets.lock.json',
            path: 'assets.lock.json',
            detail: 'a built release needs an asset lock for an export rights check',
          });
        }
        refusals.push(...(await shippedRefusals(ctx.cwd, new Set(), exportMode !== undefined)));
      }
      if (refusals.length === 0 && !ctx.json) ctx.out('no assets');
      printRefusals(ctx, refusals, artifactExport);
      ctx.emit('assets.check', { publish: flags.publish === true, violations: refusals.length });
      return refusals.length === 0 ? EXIT.ok : EXIT.failed;
    }

    const refusals: CheckRefusal[] = [...stagingRefusals];
    const directIds = lock.assets.map((entry) => entry.id);
    const isLibrarySource = (id: string) => /^t[12]:/.test(id);
    const sourceIds = new Set(exportMode ? lock.assets.flatMap(exportSourceIds).filter(isLibrarySource) : []);
    const hasLibraryEntries = directIds.some((id) => !id.startsWith('t3:'));
    const assetsRoot = hasLibraryEntries && !exportMode ? requireAssetsRoot(ctx) : ctx.assetsRoot;
    /* Only the relevant packs: the library-wide index can be stale and rebuilding it waits on a host lock (#2102). */
    const packIds = new Set([...directIds, ...sourceIds].map((id) => packOf(id) ?? ''));
    let unreadableLibrary = false;
    const readIndex = (packs: string[]) =>
      assetsRoot
        ? buildPackIndex(assetsRoot, packs, { includeInspiration: exportMode !== undefined }).catch(
            (error: unknown) => {
              if (!exportMode) throw error;
              unreadableLibrary = true;
              return null;
            },
          )
        : null;
    const index = hasLibraryEntries || sourceIds.size > 0 ? await readIndex([...packIds]) : null;
    const collections = index?.collections ?? {};
    const blockedCollectionStatus = (card: ResolvedCard) => {
      const status = card.collection ? collections[card.collection]?.status : undefined;
      return status === 'quarantined' || status === 'rejected' ? status : undefined;
    };
    const byId = new Map((index?.cards ?? []).map((card) => [card.id, card]));
    const findCard = (id: string) => {
      try {
        const card = byId.get(id) ?? (assetsRoot && index ? cardById(assetsRoot, index, id) : undefined);
        if (card) byId.set(card.id, card);
        return card;
      } catch (error) {
        if (!exportMode) throw error;
        unreadableLibrary = true;
        return undefined;
      }
    };
    const loadPack = async (pack: string | undefined) => {
      if (!pack || packIds.has(pack)) return;
      packIds.add(pack);
      const additional = await readIndex([pack]);
      if (!additional) return;
      Object.assign(collections, additional.collections);
      for (const card of additional.cards) byId.set(card.id, card);
    };
    const findExportCard = async (id: string, isSource = false) => {
      if (!isLibrarySource(id)) return undefined;
      await loadPack(packOf(id));
      // Older Pixabay lock IDs retain underscores that the card generator replaces with hyphens.
      const card =
        findCard(id) ??
        (isSource && id.startsWith('t1:pixabay-music-curated/') ? findCard(id.replaceAll('_', '-')) : undefined);
      if (!card?.collection) return card;
      if (!collections[card.collection]) await loadPack(packOf(card.collection));
      // An asset and its collection can come from different scoped index reads.
      return resolveCard(card, collections);
    };
    const publish = flags.publish === true;
    const currentVisibility = await repoVisibility(ctx.cwd, flags['repo-visibility']);
    /* `gm build assets` resolves files itself so a missing one fails only that asset; it passes `skipFiles`. */
    /* A built release holds the processed files under a/, not the lock's sources; shippedRefusals covers them. */
    const checkFiles = flags.skipFiles !== true && !artifact;
    const currentRightsById = new Map<string, LockRights>();
    const currentSources = new Map<string, ExportSource>();
    const recordSource = async (id: string, card: ResolvedCard) => {
      if (currentSources.has(id)) return true;
      if (!assetsRoot) return false;
      const derivedFrom = await currentSourceIds(assetsRoot, card).catch(() => null);
      if (derivedFrom === null) return false;
      for (const source of derivedFrom.filter(isLibrarySource)) sourceIds.add(source);
      currentSources.set(id, {
        status: blockedCollectionStatus(card) ?? card.status,
        license: card.resolved.license,
        rights: currentRightsById.get(id) ?? rightsForCard(card, collections),
        derivedFrom,
      });
      return true;
    };
    for (const entry of lock.assets) {
      const card = exportMode ? await findExportCard(entry.id) : findCard(entry.id);
      const currentRights = card ? rightsForCard(card, collections) : undefined;
      if (exportMode && currentRights) currentRightsById.set(entry.id, currentRights);
      const collectionStatus = exportMode && card ? blockedCollectionStatus(card) : undefined;
      if (collectionStatus) {
        refusals.push({
          code: 'rights',
          rule: 'export',
          id: entry.id,
          path: entry.path,
          detail: `${exportPack(entry)} ${entry.license}: Collection status is ${collectionStatus}`,
        });
      }
      if (exportMode && card && entry.meta?.generated && card.generated?.method !== entry.meta.generated.method) {
        refusals.push({
          code: 'rights',
          rule: 'export',
          id: entry.id,
          path: entry.path,
          detail: `${exportPack(entry)} ${entry.license}: Current card is missing the generated provenance recorded in the lock`,
        });
      }
      if (exportMode && card?.generated) {
        const recordedSources = new Set(exportSourceIds(entry));
        const unrecordedSource = card.generated.derived_from.find((id) => !recordedSources.has(id));
        if (unrecordedSource) {
          refusals.push({
            code: 'rights',
            rule: 'export',
            id: entry.id,
            path: entry.path,
            detail: `${exportPack(entry)} ${entry.license}: Current source ${unrecordedSource} is missing from the lock; refresh it`,
          });
        }
      }
      if (exportMode && card && !(await recordSource(entry.id, card))) {
        refusals.push({
          code: 'rights',
          rule: 'export',
          id: entry.id,
          path: entry.path,
          detail: `${exportPack(entry)} ${entry.license}: Current sprite recipe sources could not be verified`,
        });
      }
      if (checkFiles) {
        const resolution = await resolveEntry(entry, {
          cwd: ctx.cwd,
          assetsRoot: ctx.assetsRoot,
          blobRoot: ctx.blobRoot,
          collections,
        });
        if (!resolution.ok) {
          refusals.push({
            code: 'rights',
            rule: resolution.rule,
            id: entry.id,
            path: entry.path,
            detail: `${resolution.detail}. Try: ${resolution.fix}`,
          });
        }
      }
      refusals.push(
        ...refusalsForCheck(
          entry,
          card,
          /* The file rules ran above against the entry's source; only the rights rules apply here. */
          { exists: true, sha256: entry.sha256 },
          {
            publish,
            visibility: currentVisibility,
            ...(lock.audience ? { audience: lock.audience } : {}),
            ...(currentRights ? { currentRights } : {}),
          },
        ).map((item) => ({ ...item, path: entry.path })),
      );
    }
    if (exportMode) {
      for (const id of sourceIds) {
        if (currentSources.has(id)) continue;
        const card = await findExportCard(id, true);
        if (!card) continue;
        await recordSource(id, card);
      }
      if (unreadableLibrary) {
        refusals.push({
          code: 'rights',
          rule: 'export',
          id: 'asset library',
          detail: 'the current asset library could not be read',
        });
      }
      const pathsById = new Map(lock.assets.map((entry) => [entry.id, entry.path]));
      for (const blocker of exportBlockers(lock, exportMode, { currentRights: currentRightsById, currentSources })) {
        refusals.push({
          code: 'rights',
          rule: 'export',
          id: blocker.id,
          path: pathsById.get(blocker.id)!,
          detail: `${blocker.pack} ${blocker.license}: ${blocker.reason}`,
          exportInfo: blocker,
        });
      }
    }
    const lockedPaths = new Set(lock.assets.flatMap((entry) => repoPaths(entry, byId.get(entry.id))));
    for (const path of files.filter((file) => !lockedPaths.has(file))) {
      refusals.push({
        code: 'rights',
        rule: 'unknown-id',
        id: path,
        path,
        detail: 'file is not represented in assets.lock.json',
      });
    }
    refusals.push(
      ...unlistedRefusals(
        lock.assets.map((entry) => entry.id),
        references,
      ),
    );
    if (artifact) {
      refusals.push(...(await shippedRefusals(ctx.cwd, new Set(directIds), exportMode !== undefined)));
    }
    printRefusals(ctx, refusals, artifactExport);
    ctx.emit('assets.check', { publish, violations: refusals.length });
    return refusals.length === 0 ? EXIT.ok : EXIT.failed;
  },
};
