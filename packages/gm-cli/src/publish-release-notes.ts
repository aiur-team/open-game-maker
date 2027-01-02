import { createHash } from 'node:crypto';
import type { ChangeNote } from '@ogm/contracts';
import { CommandError } from './command.js';
import { firstGameBoundary, releaseBoundary, releasePaths, type ReleaseGit } from './publish-history.js';
import { isTicketNoteName, readReleaseNoteFile } from './release-note-file.js';
import {
  changedReleaseFiles,
  isAboutOtherGame,
  isCoreBumpRelease,
  isGameScopedReleaseLockfile,
  isInternalReleasePath,
  type ReleaseFileChange,
} from './release-note-paths.js';
export { resolveReleaseSource } from './publish-history.js';

function changedFiles(git: ReleaseGit, sha: string) {
  const changes = changedReleaseFiles(git, `${sha}^`, sha);
  if (changes) return changes;
  const shallow = git(['rev-parse', '--is-shallow-repository']);
  const parents = git(['rev-list', '--parents', '-n', '1', sha]);
  if (!shallow.ok || shallow.out.trim() !== 'false' || !parents.ok || parents.out.trim() !== sha)
    throw new CommandError('Release history is incomplete; fetch the missing commits before publishing.');
  const files = git(['ls-tree', '-r', '--name-only', '-z', sha]);
  if (!files.ok) throw new CommandError('Could not inspect a commit for release notes.');
  return files.out
    .split('\0')
    .filter(Boolean)
    .map((path) => ({ status: 'A', path }));
}

function relevantFiles(
  git: ReleaseGit,
  sha: string,
  subject: string,
  repoPath: string,
  paths: string[],
  files: ReleaseFileChange[],
) {
  if (!repoPath) return files;
  const changedPaths = files.map(({ path }) => path);
  if (/^Merge pull request #\d+ from [^/]+\/executor\/core-bump$/u.test(subject) && isCoreBumpRelease(changedPaths))
    return [];
  const gameScopedLockfile = isGameScopedReleaseLockfile(git, `${sha}^`, sha, files);
  return files.filter(
    ({ path }) =>
      !(gameScopedLockfile && path === 'pnpm-lock.yaml') &&
      paths.some((scope) => path === scope || path.startsWith(`${scope}/`)),
  );
}

/** Whether head has corrected a note: it is valid there, or it was deleted. A git error reading head fails closed. */
function correctedAtHead(git: ReleaseGit, head: string, file: string): boolean {
  const listed = git(['ls-tree', '--name-only', head, '--', file]);
  if (!listed.ok) return false;
  if (!listed.out.trim()) return true;
  const content = git(['show', `${head}:${file}`]);
  if (!content.ok) return false;
  return 'note' in readReleaseNoteFile(content.out);
}

/** What a commit is called: a merged PR by its own title, which GitHub puts in the body. */
function mergedTitle(git: ReleaseGit, sha: string, subject: string): string {
  const merge = /^Merge pull request #(\d+) /u.exec(subject);
  if (!merge) return subject;
  const body = git(['show', '-s', '--format=%b', sha]);
  return `${body.out.split('\n').find((part) => part.trim()) ?? ''} (#${merge[1]})`;
}

function fromTitle(title: string, sha: string, slug: string): ChangeNote | undefined {
  const number = /\s*\(#(\d+)\)\s*$/u.exec(title)?.[1];
  const raw = title.replace(/\s*\(#\d+\)\s*$/u, '').trim();
  if (!raw || /^(?:design: fold |restore: |automatic core bump)/iu.test(raw)) return undefined;
  /* The app's own PR that made the game. */
  if (new RegExp(`^(?:Add game|Fork \\S+ into) ${slug}$`, 'u').test(raw)) return undefined;
  const breaking =
    /^(?:feat|fix)(?:\([^)]*\))?!:/iu.test(raw) || /\b(?:breaking|incompatible save|new (?:game )?mode)\b/iu.test(raw);
  const feature = /^feat(?:\([^)]*\))?!?:/iu.test(raw) || /^(?:add|introduce|new|create)\b/iu.test(raw);
  const fix = /^fix(?:\([^)]*\))?!?:/iu.test(raw) || /^(?:fix|repair|correct|resolve)\b/iu.test(raw);
  const text = raw
    .replace(/^(?:feat|fix|chore|refactor|perf|docs)(?:\([^)]*\))?!?:\s*/iu, '')
    .trim()
    .slice(0, 240)
    .trimEnd();
  if (!text) return undefined;
  return {
    source: number ? `pr:${number}` : `commit:${sha}`,
    impact: breaking ? 'major' : feature ? 'minor' : 'patch',
    kind: feature ? 'add' : fix ? 'fix' : 'change',
    text,
  };
}

/** Read notes from the exact merged range; classified ticket files win over a PR title. */
export function collectReleaseNotes(input: {
  git: ReleaseGit;
  base: string | null;
  head: string;
  repoPath: string;
  metadataPath?: string;
  publicRepo?: boolean;
  ticket?: string;
  requireClassified?: boolean;
}): ChangeNote[] {
  const { git, base, head, repoPath } = input;
  const paths = releasePaths(repoPath);
  const boundary = base ? releaseBoundary(git, base, head, paths) : firstGameBoundary(git, head, repoPath);
  const commits = git([
    'log',
    '--first-parent',
    '--reverse',
    '--format=%H%x09%cn%x09%s',
    boundary ? `${boundary}..${head}` : head,
    '--',
    ...paths,
  ]);
  if (!commits.ok) throw new CommandError('Could not read the merged commits for the release changelog.');
  const notes: ChangeNote[] = [];
  const direct: ChangeNote[] = [];
  const unclassified: ChangeNote[] = [];
  const covered = new Set<string>();
  const fork = input.ticket ? git(['merge-base', head, 'refs/remotes/origin/main']) : null;
  const worker = fork?.ok ? git(['log', '--first-parent', '--format=%H', `${fork.out.trim()}..${head}`]) : null;
  if (input.ticket && (!fork?.ok || !worker?.ok))
    throw new CommandError('Cannot determine this ticket’s commits; fetch origin/main before publishing.');
  const workerCommits = new Set(worker?.ok ? worker.out.split('\n').filter(Boolean) : []);
  const positions = new Map<string, number>();
  const metadataPath = input.metadataPath ?? repoPath;
  const prefix = `${metadataPath ? `${metadataPath}/` : ''}release-notes/`;
  let hasUnreleasedWorkerChanges = false;
  for (const line of commits.out.split('\n').filter(Boolean)) {
    const [sha, committer = '', subject = ''] = line.split('\t', 3);
    if (!sha || !/^[a-f0-9]{40}$/u.test(sha)) throw new CommandError('Invalid commit in release history.');
    const changes = changedFiles(git, sha);
    const files = relevantFiles(git, sha, subject, repoPath, paths, changes);
    if (files.every(({ path }) => isInternalReleasePath(path, repoPath) || isInternalReleasePath(path, metadataPath)))
      continue;
    hasUnreleasedWorkerChanges ||= workerCommits.has(sha);
    const noteFiles = files
      .filter(
        ({ status, path }) => (status === 'A' || status === 'M') && path.startsWith(prefix) && path.endsWith('.json'),
      )
      .map(({ path }) => path);
    for (const file of noteFiles) {
      const content = git(['show', `${sha}:${file}`]);
      const result = readReleaseNoteFile(content.out);
      if ('problem' in result) {
        /* A later commit in this range that corrects or deletes the note supersedes this revision; only a note still invalid at head stops the release. */
        if (correctedAtHead(git, head, file)) continue;
        throw new CommandError(`Invalid release note: ${file}: ${result.problem}`);
      }
      const parsed = result.note;
      if (!content.ok) throw new CommandError(`Cannot read release note: ${file}`);
      for (const source of parsed.covers ?? []) covered.add(source);
      const note: ChangeNote = {
        source: `note:${createHash('sha256').update(file).digest('hex')}`,
        revision: createHash('sha256').update(content.out).digest('hex'),
        impact: parsed.impact,
        kind: parsed.kind ?? (parsed.impact === 'patch' ? 'change' : 'add'),
        ...(input.publicRepo && parsed.url ? { url: parsed.url } : {}),
        text: parsed.text,
      };
      const position = positions.get(file);
      if (position === undefined) {
        positions.set(file, notes.length);
        notes.push(note);
      } else notes[position] = note;
    }
    /* GitHub commits a merged PR. What the app commits itself, such as its asset locks, is only bookkeeping. */
    if (!noteFiles.length && !committer.endsWith('[bot]')) {
      const elsewhere = isAboutOtherGame(
        changes.map(({ path }) => path),
        repoPath,
      );
      const note = elsewhere ? undefined : fromTitle(mergedTitle(git, sha, subject), sha, repoPath.split('/').at(-1)!);
      if (note) {
        if (input.ticket && workerCommits.has(sha)) direct.push(note);
        else if (input.requireClassified) unclassified.push(note);
        else notes.push(note);
      }
    }
  }
  const hasTicketNote = [...positions.keys()].some((file) => isTicketNoteName(file.slice(prefix.length), input.ticket));
  if (input.ticket && hasUnreleasedWorkerChanges && !hasTicketNote)
    throw new CommandError(`Ticket ${input.ticket} needs a classified release note before publishing.`);
  if (!input.ticket || !hasTicketNote) notes.push(...direct);
  // The merge gate (release-note-guard) asks for classified notes; a change that reached main without one still ships,
  // described by its PR title, so one missing note can never hold back every later fix to the game.
  notes.push(...unclassified.filter((note) => !note.source || !covered.has(note.source)));
  if (notes.length > 500) throw new CommandError('The release has more than 500 changelog entries.');
  return notes;
}
