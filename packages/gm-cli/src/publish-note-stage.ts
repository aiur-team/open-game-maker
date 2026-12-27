import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReleaseGit } from './publish-history.js';
import type { RepoMove } from '@ogm/game-repo-template/release-commit-map';
import { collectReleaseNotes, resolveReleaseSource } from './publish-release-notes.js';

export function stageReleaseNotes(
  git: ReleaseGit,
  stage: string,
  head: string,
  facts: {
    publishedReleaseId: string | null;
    publishedBuildSha: string | null;
    publishedTag: string | null;
    repoPath: string;
    metadataPath?: string;
    repoVisibility: 'public' | 'private';
    /** Kept with the build, so the API still knows it after the grants are gone (#3660). */
    hostFileGrants?: boolean;
    /** Set when the game moved here from another repository. */
    move?: RepoMove | null;
  },
) {
  const baseSha = resolveReleaseSource(
    git,
    facts.publishedReleaseId,
    facts.publishedBuildSha,
    facts.publishedTag,
    facts.move,
  );
  const entries = collectReleaseNotes({
    git,
    base: baseSha,
    head,
    repoPath: facts.repoPath,
    metadataPath: facts.metadataPath,
    publicRepo: facts.repoVisibility === 'public',
    requireClassified: true,
  });
  writeFileSync(
    join(stage, '.ogm-release-notes.json'),
    JSON.stringify({ baseReleaseId: facts.publishedReleaseId, baseSha, entries, hostFileGrants: facts.hostFileGrants }),
    { flag: 'wx' },
  );
}

export function stageReleaseArtifact(
  git: ReleaseGit,
  stage: string,
  source: string,
  head: string,
  facts: Parameters<typeof stageReleaseNotes>[3],
) {
  cpSync(source, stage, { recursive: true, verbatimSymlinks: true });
  stageReleaseNotes(git, stage, head, facts);
}
