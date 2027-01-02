import { RepoMoveError } from '@ogm/game-repo-template/release-commit-map';

import { GitHubRateLimitError } from '../github-request.js';
import { refused } from '../result.js';
import type { CommitOp, CommitResult } from '../types.js';
import type { OperationContext } from './context.js';
import { archiveGameRepository } from './archive-game-repository.js';
import { bringOffer, dropOffer, readOffer } from './bring-offer.js';
import { createBranch } from './create-branch.js';
import { createGame } from './create-game.js';
import { createGameRepository } from './create-game-repository.js';
import { forkGame } from './fork-game.js';
import { fileIssue } from './file-issue.js';
import { importGameRepository } from './import-game-repository.js';
import { foldDesign } from './fold-design.js';
import { landOffer } from './land-offer.js';
import { lockSlotAssets } from './lock-slot-assets.js';
import { merge } from './merge.js';
import { release } from './release.js';
import { restoreGame } from './restore-game.js';
import { saveEditorFiles } from './save-editor-files.js';
import { saveVersion } from './save-version.js';
import { setVisibility } from './set-visibility.js';
import { submitChange } from './submit-change.js';
import { compareOffer } from './take-offer.js';
import { takeOver } from './take-over.js';
import { updateAssetAllowlist } from './update-asset-allowlist.js';

export async function executeOperation(op: CommitOp, context: OperationContext): Promise<CommitResult> {
  try {
    switch (op.kind) {
      case 'update_asset_allowlist':
        return await updateAssetAllowlist(op, context);
      case 'lock_slot_assets':
        return await lockSlotAssets(op, context);
      case 'save_editor_files':
        return await saveEditorFiles(op, context);
      case 'save_version':
        return await saveVersion(op, context);
      case 'bring_offer':
        return await bringOffer(op, context);
      case 'read_offer':
        return await readOffer(op, context);
      case 'take_over':
        return await takeOver(op, context);
      case 'compare_offer':
        return await compareOffer(op, context);
      case 'land_offer':
        return await landOffer(op, context);
      case 'drop_offer':
        return await dropOffer(op, context);
      case 'create_game':
        if (op.importFrom) return await importGameRepository(op, op.importFrom, context);
        if (op.ownRepository) return await createGameRepository(op, context);
        return op.from ? await forkGame(op, op.from, context) : await createGame(op, context);
      case 'archive_game_repository':
        return await archiveGameRepository(op, context);
      case 'fold_design':
        return await foldDesign(op, context);
      case 'release':
        return await release(op, context);
      case 'restore_game':
        return await restoreGame(op, context);
      case 'merge':
        return await merge(op, context);
      case 'set_visibility':
        return await setVisibility(op, context);
      case 'create_branch':
        return await createBranch(op, context);
      case 'file_issue':
        return await fileIssue(op, context);
      case 'submit_change':
        return await submitChange(op, context);
    }
  } catch (error) {
    if (error instanceof GitHubRateLimitError) {
      return refused('denylist', 'github rate limited');
    }
    /*
     * Nothing was written yet; the host's map has to be corrected before this can work. Someone who copies a game may
     * not know its repositories, so for a copy only the audit log gets the message.
     */
    if (error instanceof RepoMoveError && op.kind !== 'create_game') return refused('path', error.message);
    throw error;
  }
}
