import type { ReleaseGit } from './publish-history.js';
import { isTicketNoteName, readReleaseNoteFile } from './release-note-file.js';
import {
  changedImporters,
  changedReleaseFiles,
  isCoreBumpRelease,
  isInternalReleasePath,
  type ReleaseFileChange,
} from './release-note-paths.js';

const gamePath = /^games\/([a-z0-9][a-z0-9-]*)\/(.+)$/su;

const isUnder = (path: string, directory: string) => path === directory || path.startsWith(`${directory}/`);

/** The games a change outside `games/` reaches, or undefined when it reaches every game. */
function gamesReached(git: ReleaseGit, base: string, head: string, changes: ReleaseFileChange[]): string[] | undefined {
  // A new core version reaches a game when that game's lockfile importer points at it, not when it is vendored.
  const shared = changes.some(
    ({ path, status }) =>
      isUnder(path, 'packages') ||
      (isUnder(path, 'vendor') && path !== 'vendor/core.json' && !(status === 'A' && path.startsWith('vendor/core/'))),
  );
  if (shared) return undefined;
  const lockfile = changes.find(({ path }) => path === 'pnpm-lock.yaml');
  if (!lockfile) return [];
  if (lockfile.status !== 'M') return undefined;
  return changedImporters(git, base, head, { newCores: true })?.filter((key) => /^games\/[^/]+$/u.test(key));
}

function sharedGames(git: ReleaseGit, head: string): string[] {
  const files = git(['ls-tree', '-r', '--name-only', '-z', head, '--', 'games/']);
  if (!files.ok) throw new Error('Could not list games for the release note check.');
  return files.out.split('\0').flatMap((file) => {
    const game = gamePath.exec(file);
    return game?.[2] === 'gm.manifest.json' && game[1] ? [`games/${game[1]}`] : [];
  });
}

/** Check the exact candidate diff using committed blobs from the trusted Git checkout. */
export function releaseNoteProblems({
  git,
  base,
  head,
  branch,
}: {
  git: ReleaseGit;
  base: string;
  head: string;
  branch: string;
}): string[] {
  const changes = changedReleaseFiles(git, base, head);
  if (!changes) throw new Error('Could not read the release note diff.');
  const paths = changes.map(({ path }) => path);
  if (branch === 'executor/core-bump' && isCoreBumpRelease(paths)) return [];

  const ticket = /^aiur\/([1-9][0-9]*)(?:$|[-/])/u.exec(branch)?.[1];
  const required = new Set(gamesReached(git, base, head, changes) ?? sharedGames(git, head));
  const classified = new Set<string>();
  const invalid = new Set<string>();
  const problems: string[] = [];
  for (const { path, status } of changes) {
    const match = gamePath.exec(path);
    if (!match) continue;
    const [, game, relative = ''] = match;
    const root = `games/${game}`;
    if ((status === 'A' || status === 'M') && relative.startsWith('release-notes/') && relative.endsWith('.json')) {
      const note = git(['show', `${head}:${path}`]);
      if (!note.ok) throw new Error(`Could not read release note: ${path}`);
      const result = readReleaseNoteFile(note.out);
      if ('problem' in result) {
        invalid.add(root);
        problems.push(
          `Invalid release note: ${path}: ${result.problem}. Follow gm-release-version to fix it in this PR.`,
        );
      } else if (isTicketNoteName(relative.slice('release-notes/'.length), ticket)) classified.add(root);
    } else if (!isInternalReleasePath(path, root)) {
      required.add(root);
    }
  }
  for (const game of required) {
    if (!classified.has(game) && !invalid.has(game)) {
      problems.push(
        `Add or update ${game}/release-notes/${ticket ?? '<ticket>'}.json (or ${ticket ?? '<ticket>'}-<n>.json) in this PR. See gm-release-version.`,
      );
    }
  }
  return problems;
}
