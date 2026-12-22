import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReleaseGit } from './publish-history.js';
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
  },
) {
  const baseSha = resolveReleaseSource(git, facts.publishedReleaseId, facts.publishedBuildSha, facts.publishedTag);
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
    JSON.stringify({ baseReleaseId: facts.publishedReleaseId, baseSha, entries }),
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
