import type { ChangeNote } from '@ogm/contracts';
import { collectReleaseNotes, resolveReleaseSource } from './publish-release-notes.js';
import type { RepoMove } from '@ogm/game-repo-template/release-commit-map';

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
  move?: RepoMove | null;
}) {
  const entries: { id: string; sha: string; items: ChangeNote[] }[] = [];
  const start = Math.max(0, input.releases.length - input.limit);
  for (let index = start; index < input.releases.length; index += 1) {
    const release = input.releases[index]!;
    if (release.kind !== 'publish' || release.backfilled) continue;
    const previous = input.releases[index - 1];
    const source = ({ id, sourceSha, tag }: ReleaseCandidate) =>
      resolveReleaseSource(input.git, id, sourceSha, tag, input.move);
    const base = previous ? source(previous) : null;
    const head = source(release);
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
