import { createHash } from 'node:crypto';
import { ChangeNoteSchema, type ChangeNote } from '@ogm/contracts';
import { z } from 'zod';
import { CommandError } from './command.js';
import { firstGameBoundary, releaseBoundary, releasePaths, type ReleaseGit } from './publish-history.js';
export { resolveReleaseSource } from './publish-history.js';
const Note = z
  .object({
    impact: z.enum(['major', 'minor', 'patch']),
    kind: z.enum(['fix', 'add', 'change', 'remove']).optional(),
    url: ChangeNoteSchema.shape.url,
    covers: z
      .array(z.string().regex(/^(?:pr:[1-9][0-9]*|commit:[a-f0-9]{40})$/u))
      .max(100)
      .optional(),
    text: z.string().trim().min(1).max(240),
  })
  .strict();

function fromTitle(title: string, sha: string): ChangeNote | undefined {
  const number = /\s*\(#(\d+)\)\s*$/u.exec(title)?.[1];
  const raw = title.replace(/\s*\(#\d+\)\s*$/u, '').trim();
  if (!raw || /^(?:design: fold |restore: |automatic core bump)/iu.test(raw)) return undefined;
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
    '--format=%H%x09%s',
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
  const prefix = `${repoPath ? `${repoPath}/` : ''}release-notes/`;
  for (const line of commits.out.split('\n').filter(Boolean)) {
    const [sha, subject = ''] = line.split('\t', 2);
    if (!sha || !/^[a-f0-9]{40}$/u.test(sha)) throw new CommandError('Invalid commit in release history.');
    let files = git(['diff', '--name-only', '--diff-filter=AM', '-z', `${sha}^`, sha, '--', ...paths]);
    if (!files.ok) {
      const shallow = git(['rev-parse', '--is-shallow-repository']);
      const parents = git(['rev-list', '--parents', '-n', '1', sha]);
      if (!shallow.ok || shallow.out.trim() !== 'false' || !parents.ok || parents.out.trim() !== sha)
        throw new CommandError('Release history is incomplete; fetch the missing commits before publishing.');
      files = git(['ls-tree', '-r', '--name-only', '-z', sha, '--', ...paths]);
    }
    if (!files.ok) throw new CommandError('Could not inspect a commit for release notes.');
    const noteFiles = files.out.split('\0').filter((name) => name.startsWith(prefix) && name.endsWith('.json'));
    for (const file of noteFiles) {
      const content = git(['show', `${sha}:${file}`]);
      let parsed: z.infer<typeof Note>;
      try {
        parsed = Note.parse(JSON.parse(content.out));
      } catch {
        throw new CommandError(`Invalid release note: ${file}`);
      }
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
    if (!noteFiles.length) {
      let title = subject;
      const merge = /^Merge pull request #(\d+) /u.exec(subject);
      if (merge) {
        const body = git(['show', '-s', '--format=%b', sha]);
        title = `${body.out.split('\n').find((part) => part.trim()) ?? ''} (#${merge[1]})`;
      }
      const note = fromTitle(title, sha);
      if (note) {
        if (input.ticket && workerCommits.has(sha)) direct.push(note);
        else if (input.requireClassified) unclassified.push(note);
        else notes.push(note);
      }
    }
  }
  const hasUnreleasedWorkerCommits = commits.out.split('\n').some((line) => workerCommits.has(line.split('\t', 1)[0]!));
  if (input.ticket && hasUnreleasedWorkerCommits && !positions.has(`${prefix}${input.ticket}.json`))
    throw new CommandError(`Ticket ${input.ticket} needs a classified release note before publishing.`);
  if (!input.ticket || !positions.has(`${prefix}${input.ticket}.json`)) notes.push(...direct);
  const missing = unclassified.filter((note) => !note.source || !covered.has(note.source));
  if (missing.length)
    throw new CommandError(
      `Unclassified changes: ${missing.map((note) => note.source).join(', ')}. Add release notes with gm-release-version before publishing.`,
    );
  if (notes.length > 500) throw new CommandError('The release has more than 500 changelog entries.');
  return notes;
}
