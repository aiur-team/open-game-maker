import { join } from 'node:path';
import { rightsForCard } from '@ogm/asset-cards/lock-entry';

import { UsageError, type GmCommand } from '../../command.js';
import { assetGamePaths } from '../../asset-game-paths.js';
import { repoVisibility } from '../../context.js';
import { readLock } from '../../lock.js';
import { repoPaths, resolveEntry } from '../../resolve.js';
import { assetCheckProvenance } from '../../provenance-refusals.js';
import { refusalsForCheck } from '../../rules.js';
import { assertNoSymlinks } from '../build/assets/files.js';
import { createExportCheck, librarySourceIds } from './assets/export-check.js';
import { includeRefusal, readAssetLibrary } from './assets/library.js';
import { collectAssetReferences } from './assets/references.js';
import { releaseFlags, releaseGameFolder } from './assets/release-game.js';
import {
  invalidLockRefusals,
  missingLock,
  finishCheck,
  shippedRefusals,
  stagedManifestRefusals,
  unlistedRefusals,
  untrackedFileRefusals,
} from './assets/refusals.js';

export const command: GmCommand = {
  name: 'check assets',
  summary: 'verify asset files, lock integrity, publish or export rights, and that the code uses only listed assets',
  usage:
    '[--publish] [--export personal|shareable] [--artifact [--game <folder>]] [--repo-visibility public|private] [--json]',
  example: 'check assets --publish --repo-visibility public',
  flags: {
    publish: { type: 'boolean', default: false, help: 'apply publish-time rights rules' },
    export: { type: 'string', help: 'personal or shareable: apply export rights rules' },
    'repo-visibility': { type: 'string', help: 'public or private repository visibility' },
    ...releaseFlags,
  },
  async run(ctx, _args, flags) {
    const exportMode = flags.export;
    if (exportMode !== undefined && exportMode !== 'personal' && exportMode !== 'shareable') {
      throw new UsageError('--export must be personal or shareable', 'gm help check assets');
    }
    const artifact = flags.artifact === true;
    const publish = flags.publish === true;
    const releaseGame = releaseGameFolder(flags.game, artifact);
    const granted = exportMode ? (await import('../../export-grants.js')).grantedExportRefusals(ctx) : [];
    if (granted.length > 0) return finishCheck(ctx, publish, granted);
    const { metadata, files: filesRoot } = artifact ? { metadata: ctx.cwd, files: ctx.cwd } : assetGamePaths(ctx.cwd);
    ctx = { ...ctx, cwd: metadata };
    const { files, references } = await collectAssetReferences(ctx.cwd, artifact, metadata === filesRoot ? '' : 'ogm/');
    let lock;
    try {
      if (metadata !== filesRoot) await assertNoSymlinks(filesRoot, join(metadata, 'assets.lock.json'));
      lock = await readLock(ctx.cwd);
    } catch (error) {
      return finishCheck(ctx, publish, invalidLockRefusals(error, exportMode !== undefined));
    }
    const refusals = artifact ? [] : await stagedManifestRefusals(ctx.cwd);
    if (lock === null) {
      const missingLockRefusals = await missingLock(ctx.cwd, files, references, refusals, {
        overlay: metadata !== filesRoot,
        artifact,
        checkingExport: exportMode !== undefined,
      });
      if (missingLockRefusals.length === 0 && !ctx.json) ctx.out('no assets');
      return finishCheck(ctx, publish, missingLockRefusals);
    }

    const directIds = lock.assets.map((entry) => entry.id);
    const sourceIds = exportMode ? librarySourceIds(lock) : new Set<string>();
    const library = await readAssetLibrary(ctx, lock.assets, sourceIds, Boolean(exportMode), flags.skipFiles === true);
    const exportCheck = exportMode ? createExportCheck(lock, exportMode, sourceIds, library) : null;
    const currentVisibility = await repoVisibility(ctx.cwd, flags['repo-visibility']);
    /* `gm build assets` resolves files itself so a missing one fails only that asset; it passes `skipFiles`. */
    /* A built release holds the processed files under a/, not the lock's sources; shippedRefusals covers them. */
    const checkFiles = flags.skipFiles !== true && !artifact;
    const { collections, offlineAtlas } = library;
    for (const entry of lock.assets) {
      const card = exportCheck ? await library.findExportCard(entry.id) : library.findCard(entry.id);
      const currentRights = card ? rightsForCard(card, collections) : undefined;
      if (exportCheck && card) refusals.push(...(await exportCheck.checkEntry(entry, card, currentRights)));
      if (checkFiles) {
        const resolution = await resolveEntry(entry, {
          cwd: filesRoot,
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
        ).flatMap((item) => (includeRefusal(item, entry, offlineAtlas) ? [{ ...item, path: entry.path }] : [])),
      );
    }
    if (exportCheck) refusals.push(...(await exportCheck.finish()));
    refusals.push(
      ...(await assetCheckProvenance(
        { ...ctx, cwd: filesRoot },
        lock,
        currentVisibility,
        exportMode,
        flags.skipFiles === true,
        releaseGame,
      )),
    );

    const lockedPaths = new Set(lock.assets.flatMap((entry) => repoPaths(entry, library.cachedCard(entry.id))));
    for (const refusal of untrackedFileRefusals(files, lockedPaths)) refusals.push(refusal);
    refusals.push(...unlistedRefusals(directIds, references));
    if (artifact) refusals.push(...(await shippedRefusals(ctx.cwd, new Set(directIds), exportMode !== undefined)));
    return finishCheck(ctx, publish, refusals);
  },
};
