import type { HostFileGrant } from '@ogm/asset-cards/host-grants';
import type { AssetsLock } from '@ogm/contracts';

import type { Visibility } from '../types.js';
import type { PinnedFile } from './pinned-files.js';
import type { BoundaryActor, BoundaryFile, BoundaryFileStatus, BoundaryInput } from './types.js';

export function fileStatus(status: string): BoundaryFileStatus {
  if (status === 'added' || status === 'removed' || status === 'renamed') return status;
  if (status === 'copied') return 'added';
  return 'modified';
}

export function baseInput(input: {
  actor?: BoundaryActor;
  blocklist: ReadonlySet<string> | null;
  draft: boolean;
  files: BoundaryFile[];
  exactFiles?: true;
  lockfile: AssetsLock | null;
  inventoryText?: string | null;
  baseLockfile?: AssetsLock | null;
  unchangedPinnedFiles?: PinnedFile[];
  vendoredTotalBytes?: number;
  invalidPinnedPaths?: string[];
  coreFiles?: BoundaryFile[];
  profileNames: string[];
  visibility: Visibility;
  mode: 'diff' | 'tree';
  gamePath?: string;
  ogmDir?: 'ogm' | undefined;
  promotion?: boolean;
  fileGrants?: HostFileGrant[] | undefined;
}): BoundaryInput {
  return {
    actor: input.actor ?? 'agent',
    ...input,
    ...(input.gamePath === undefined ? {} : { gamePath: input.gamePath }),
    ...(input.promotion === true ? { promotion: true } : {}),
  };
}
