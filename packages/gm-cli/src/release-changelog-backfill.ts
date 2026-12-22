import type { ChangeNote } from '@ogm/contracts';
import { collectReleaseNotes, resolveReleaseSource } from './publish-release-notes.js';

type Git = (args: string[]) => { ok: boolean; out: string; err: string };
export type ReleaseCandidate = {
  id: string;
  sha: string;
  sourceSha: string | null;
  tag: string;
  kind: 'publish' | 'rollback';
  backfilled: boolean;
};

export function planChangelogBackfill(input: {
  releases: ReleaseCandidate[];
  git: Git;
  repoPath: string;
  limit: number;
  publicRepo?: boolean;
}) {
  const entries: { id: string; sha: string; items: ChangeNote[] }[] = [];
  const start = Math.max(0, input.releases.length - input.limit);
  for (let index = start; index < input.releases.length; index += 1) {
    const release = input.releases[index]!;
    if (release.kind !== 'publish' || release.backfilled) continue;
    const previous = input.releases[index - 1];
    const base = previous ? resolveReleaseSource(input.git, previous.id, previous.sourceSha, previous.tag) : null;
    const head = resolveReleaseSource(input.git, release.id, release.sourceSha, release.tag);
    if (!head) continue;
    const items = collectReleaseNotes({
      git: input.git,
      base,
      head,
      repoPath: input.repoPath,
      publicRepo: input.publicRepo,
    });
    if (items.length) entries.push({ id: release.id, sha: release.sha, items });
  }
  return entries;
}
