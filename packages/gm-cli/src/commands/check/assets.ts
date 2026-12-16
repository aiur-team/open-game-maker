import { rightsForCard } from '@ogm/asset-cards/lock-entry';
import { isAtlasSpriteId } from '@ogm/asset-cards/lookup';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { repoVisibility } from '../../context.js';
import { readLock } from '../../lock.js';
import { entrySource, repoPaths, resolveEntry } from '../../resolve.js';
import { refusalsForCheck, type Refusal } from '../../rules.js';
import { createExportCheck, librarySourceIds } from './assets/export-check.js';
import { readAssetLibrary, unavailableLibrary } from './assets/library.js';
import { collectAssetReferences } from './assets/references.js';
import {
  invalidLockRefusals,
  printRefusals,
  shippedRefusals,
  stagedManifestRefusals,
  unlistedRefusals,
  untrackedFileRefusals,
} from './assets/refusals.js';

function finishCheck(ctx: GmContext, publish: boolean, refusals: Refusal[]): number {
  printRefusals(ctx, refusals);
  ctx.emit('assets.check', { publish, violations: refusals.length });
  return refusals.length === 0 ? EXIT.ok : EXIT.failed;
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
    const publish = flags.publish === true;
    const { files, references } = await collectAssetReferences(ctx.cwd, artifact);
    let lock;
    try {
      lock = await readLock(ctx.cwd);
    } catch (error) {
      return finishCheck(ctx, publish, invalidLockRefusals(error, exportMode !== undefined));
    }
    const refusals = artifact ? [] : await stagedManifestRefusals(ctx.cwd);
    if (lock === null) {
      const missingLockRefusals = untrackedFileRefusals(files);
      missingLockRefusals.push(...unlistedRefusals([], references));
      missingLockRefusals.push(...refusals);
      if (artifact) {
        if (exportMode) {
          missingLockRefusals.push({
            code: 'rights',
            rule: 'export',
            id: 'assets.lock.json',
            path: 'assets.lock.json',
            detail: 'a built release needs an asset lock for an export rights check',
          });
        }
        missingLockRefusals.push(...(await shippedRefusals(ctx.cwd, new Set(), exportMode !== undefined)));
      }
      if (missingLockRefusals.length === 0 && !ctx.json) ctx.out('no assets');
      return finishCheck(ctx, publish, missingLockRefusals);
    }

    const directIds = lock.assets.map((entry) => entry.id);
    const sourceIds = exportMode ? librarySourceIds(lock) : new Set<string>();
    const library = await readAssetLibrary(
      ctx,
      directIds,
      sourceIds,
      exportMode !== undefined,
      lock.assets.some((entry) => entrySource(entry) === 'library'),
    );
    const exportCheck = exportMode ? createExportCheck(lock, exportMode, sourceIds, library) : null;
    const currentVisibility = await repoVisibility(ctx.cwd, flags['repo-visibility']);
    /* `gm build assets` resolves files itself so a missing one fails only that asset; it passes `skipFiles`. */
    /* A built release holds the processed files under a/, not the lock's sources; shippedRefusals covers them. */
    const checkFiles = flags.skipFiles !== true && !artifact;
    const offline =
      flags.skipFiles === true && lock.assets.some((entry) => isAtlasSpriteId(entry.id))
        ? await unavailableLibrary(ctx.assetsRoot)
        : false;
    const { collections } = library;
    for (const entry of lock.assets) {
      const card = exportCheck ? await library.findExportCard(entry.id) : library.findCard(entry.id);
      const currentRights = card ? rightsForCard(card, collections) : undefined;
      if (exportCheck && card) refusals.push(...(await exportCheck.checkEntry(entry, card, currentRights)));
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
        )
          .filter(
            (item) =>
              !(
                flags.skipFiles === true &&
                offline &&
                entrySource(entry) === 'vendored' &&
                isAtlasSpriteId(entry.id) &&
                item.rule === 'unknown-id'
              ),
          )
          .map((item) => ({ ...item, path: entry.path })),
      );
    }
    if (exportCheck) {
      for (const refusal of await exportCheck.finish()) refusals.push(refusal);
    }

    const lockedPaths = new Set(lock.assets.flatMap((entry) => repoPaths(entry, library.cachedCard(entry.id))));
    for (const refusal of untrackedFileRefusals(files, lockedPaths)) refusals.push(refusal);
    refusals.push(...unlistedRefusals(directIds, references));
    if (artifact) {
      refusals.push(...(await shippedRefusals(ctx.cwd, new Set(directIds), exportMode !== undefined)));
    }
    return finishCheck(ctx, publish, refusals);
  },
};
