import { createHash } from 'node:crypto';
import { basename } from 'node:path';

import { gameSourcePath } from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import { mapConcurrent } from '../concurrency.js';
import { GitHubRequestError } from '../github-request.js';
import type { GateInput } from '../gate.js';
import { gameIssueLabel } from '../labels.js';
import { normalizeBranchName, normalizeCommitPath } from '../paths.js';
import { refused } from '../result.js';
import type { CommitResult, GameRepository, GitHubRequest } from '../types.js';
import { harmlessText, pullBody, refsOf } from './change-text.js';
import type { OperationContext } from './context.js';
import { fileIssue } from './file-issue.js';
import { changedPaths, readGameFolder, type FolderEntry } from './game-folder.js';
import { createCommit, createTree, gitBlobSha, type InlineEntry, type TreeEntry } from './git-data.js';
import { isSavedBesideDesign } from './metadata-folder.js';
import type { ExtractCommitOp } from './operation-types.js';

type SubmitChange = ExtractCommitOp<'submit_change'>;
type Write = { path: string; mode: string; bytes: Buffer; sha: string; status: 'added' | 'modified' };
type Removal = { path: string; status: 'removed'; sha: string };
type Edit = Write | Removal;
type Pull = {
  number: number;
  state: string;
  merged?: boolean;
  title: string;
  body: string | null;
  head: { ref: string; sha: string; repo: { id: number } | null };
  base: { repo: { id: number } };
};
type Target = { request: GitHubRequest; repository: GameRepository };

const LINK = '120000';
/** Text goes into the tree request itself up to this size in total; the rest is stored file by file first. */
const MAX_INLINE_BYTES = 4 * 1024 * 1024;

export const changeBranchPrefix = (gameId: string): string => `change/${gameId}/`;

const missing = (error: unknown): boolean =>
  error instanceof GitHubRequestError && (error.status === 404 || error.status === 422);

/** The open pull request of an earlier change of this game. Anyone can name a branch of a fork like one of ours. */
export async function changePull(
  { request, repository }: Target,
  gameId: string,
  number: number,
): Promise<Pull | null> {
  const pull = await request<Pull>('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
    ...repository,
    repo: repository.name,
    pull_number: number,
  }).catch((error: unknown) => {
    if (missing(error)) return null;
    throw error;
  });
  if (!pull?.data.head.ref.startsWith(changeBranchPrefix(gameId))) return null;
  return pull.data.head.repo?.id === pull.data.base.repo.id ? pull.data : null;
}

/** What the files of a change do to the game's folder, or why they cannot be applied to it. */
function editsOf(files: SubmitChange['files'], folder: FolderEntry[]): Edit[] | CommitResult {
  const current = new Map(folder.map((entry) => [entry.path, entry]));
  const after = new Set(current.keys());
  const seen = new Set<string>();
  const edits: Edit[] = [];
  for (const file of files) {
    const { path } = file;
    let plain: string | undefined;
    try {
      plain = normalizeCommitPath(path);
    } catch {
      /* Refused below. */
    }
    if (plain !== path || path.endsWith('/') || /\p{Cc}/u.test(path))
      return refused('path', 'not a plain path inside the game', path);
    if (path === '.github' || path.startsWith('.github/'))
      return refused('path', 'a change from outside cannot touch .github', path);
    if (seen.has(path)) return refused('path', 'the change names this path twice', path);
    seen.add(path);
    const entry = current.get(path);
    if (entry?.type === 'commit') return refused('path', 'a submodule cannot be changed from outside', path);
    if ('removed' in file) {
      if (!entry) return refused('path', 'there is no such file to remove', path);
      after.delete(path);
      edits.push({ path, status: 'removed', sha: entry.sha });
      continue;
    }
    if (entry?.mode === LINK) return refused('path', 'a symbolic link can be removed but not rewritten', path);
    const bytes = Buffer.from(file.content, 'base64');
    const mode = file.mode ?? entry?.mode ?? '100644';
    const sha = gitBlobSha(bytes);
    after.add(path);
    if (entry?.sha !== sha || entry.mode !== mode)
      edits.push({ path, mode, bytes, sha, status: entry ? 'modified' : 'added' });
  }
  for (const path of after)
    for (let at = path.indexOf('/'); at !== -1; at = path.indexOf('/', at + 1))
      if (after.has(path.slice(0, at)))
        return refused('path', 'the change makes this both a file and a folder', path.slice(0, at));
  return edits.length > 0 ? edits : refused('path', 'the change changes nothing');
}

/** The change on top of `parent`, as a commit that no branch holds yet. */
async function commitEdits(
  { request, repository }: Target,
  context: OperationContext,
  edits: Edit[],
  parent: string,
  message: string,
): Promise<string> {
  let inlineBytes = 0;
  const planned = edits.map((edit): { edit: Edit; text?: string } => {
    if (edit.status === 'removed') return { edit };
    const text = edit.bytes.toString('utf8');
    const inline =
      !edit.bytes.includes(0) &&
      inlineBytes + edit.bytes.length <= MAX_INLINE_BYTES &&
      Buffer.from(text).equals(edit.bytes);
    if (inline) inlineBytes += edit.bytes.length;
    return { edit, ...(inline ? { text } : {}) };
  });
  const entries = await mapConcurrent(planned, 4, async ({ edit, text }): Promise<TreeEntry | InlineEntry> => {
    const path = gameSourcePath(repository.path, edit.path);
    if (edit.status === 'removed') return { path, mode: '100644', type: 'blob', sha: null };
    if (text !== undefined) return { path, mode: edit.mode, type: 'blob', content: text };
    const blob = await request<{ sha: string }>('POST /repos/{owner}/{repo}/git/blobs', {
      owner: repository.owner,
      repo: repository.name,
      content: edit.bytes.toString('base64'),
      encoding: 'base64',
    });
    return { path, mode: edit.mode, type: 'blob', sha: blob.data.sha };
  });
  const base = await request<{ tree: { sha: string } }>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
    owner: repository.owner,
    repo: repository.name,
    commit_sha: parent,
  });
  const tree = await createTree(request, repository, entries, base.data.tree.sha);
  return createCommit(request, repository, message, tree, await context.app.identity(), [parent]);
}

async function isTicketOf({ request, repository }: Target, number: number): Promise<boolean> {
  const issue = await request<{ labels: ({ name?: string } | string)[]; pull_request?: unknown }>(
    'GET /repos/{owner}/{repo}/issues/{issue_number}',
    { owner: repository.owner, repo: repository.name, issue_number: number },
  ).catch((error: unknown) => {
    /* 410 is a deleted issue. */
    if (missing(error) || (error instanceof GitHubRequestError && error.status === 410)) return null;
    throw error;
  });
  if (!issue || issue.data.pull_request) return false;
  /* A renamed game keeps its folder, and its older tickets the label of its first name. */
  const own = new Set([repository.slug, basename(repository.path)].map(gameIssueLabel));
  return issue.data.labels.some((label) => own.has(typeof label === 'string' ? label : (label.name ?? '')));
}

/** Points the branch at the commit. True when the branch was there already, left by an attempt that did not finish. */
async function placeBranch({ request, repository }: Target, branch: string, sha: string): Promise<boolean> {
  const at = { owner: repository.owner, repo: repository.name, sha };
  try {
    await request('POST /repos/{owner}/{repo}/git/refs', { ...at, ref: `refs/heads/${branch}` });
    return false;
  } catch (error) {
    if (!(error instanceof GitHubRequestError) || error.status !== 422) throw error;
    await moveBranch({ request, repository }, branch, sha);
    return true;
  }
}

async function moveBranch({ request, repository }: Target, branch: string, sha: string): Promise<void> {
  await request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
    owner: repository.owner,
    repo: repository.name,
    ref: `heads/${branch}`,
    sha,
    force: true,
  });
}

/** The same change on the same base has the same branch, so handing it in again finds its pull request. */
function changeKey(op: SubmitChange): string {
  const { base, title, description, ticket, files } = op;
  return createHash('sha256')
    .update(JSON.stringify([base, title, description, ticket ?? null, files]))
    .digest('hex')
    .slice(0, 24);
}

async function openPullOf({ request, repository }: Target, branch: string): Promise<Pull | undefined> {
  const pulls = await request<Pull[]>('GET /repos/{owner}/{repo}/pulls', {
    owner: repository.owner,
    repo: repository.name,
    head: `${repository.owner}:${branch}`,
    state: 'open',
  });
  return pulls.data[0];
}

/** The ticket that a new change goes on: the one it names, or one of its own. */
async function ticketFor(op: SubmitChange, context: OperationContext, key: string, again: boolean) {
  if (op.ticket !== undefined) return op.ticket;
  const filed = await fileIssue(
    {
      kind: 'file_issue',
      gameId: op.gameId,
      title: harmlessText(op.title),
      body: harmlessText(op.description),
      labels: [],
      idempotencyKey: `change-${key}`,
      reconcile: again,
    },
    context,
  );
  return filed.ok ? Number(filed.sha.slice('issue:'.length)) : filed;
}

const namesNoTicket = ({ number }: Pull) =>
  refused('path', `#${number} no longer names its ticket; hand the change in as change ${number} with a ticket`);

/**
 * Takes a change made outside the studio on the game's source at `base` (#4695). It becomes a pull request of the game
 * like the work of our own agents, after the same boundary check and with the same required checks to pass. The caller
 * needs nothing of GitHub: every path is the game's own, and no address or credential is in the answer.
 */
export async function submitChange(op: SubmitChange, context: OperationContext): Promise<CommitResult> {
  const repository = await context.repos.resolve(op.gameId);
  const { request } = await context.app.forOwner(repository.owner);
  const target: Target = { request, repository };

  const head = await mainHead(request, repository);
  const folderAt = (sha: string) => readGameFolder({ request, repository, sha, gamePath: repository.path });
  const main = await folderAt(head);
  const base =
    op.base === head
      ? main
      : await folderAt(op.base).catch((error: unknown) => {
          if (missing(error)) return null;
          throw error;
        });
  if (base === null) return refused('path', 'the base is not a commit of this game; open the source again');
  if (main.truncated || base.truncated) return refused('size', 'the repository is too large to take a change');
  const own = new Set(op.files.map(({ path }) => path));
  const changed = changedPaths(base.entries, main.entries).filter(
    (path) => own.has(path) || !isSavedBesideDesign(path),
  );
  if (changed.length > 0) {
    const detail = 'the game on main changed after this source was opened; open it again and put the change on it';
    return { ok: false, verdict: { allowed: false, reasons: [{ code: 'path', detail }] }, moved: { head, changed } };
  }

  const edits = editsOf(op.files, main.entries);
  if (!Array.isArray(edits)) return edits;
  const replaced = op.change === undefined ? undefined : await changePull(target, op.gameId, op.change);
  if (replaced === null || (replaced && replaced.state !== 'open'))
    return refused('path', `#${op.change} is not an open change of this game`);
  if (op.ticket !== undefined && !(await isTicketOf(target, op.ticket)))
    return refused('path', `#${op.ticket} is not a ticket of this game`);

  const key = changeKey(op);
  const branch = normalizeBranchName(`${changeBranchPrefix(op.gameId)}${key}`);
  const handedIn = replaced ? undefined : await openPullOf(target, branch);
  if (handedIn) {
    const ticket = refsOf(handedIn.body);
    if (ticket === undefined) return namesNoTicket(handedIn);
    return { ok: true, sha: handedIn.head.sha, change: handedIn.number, ticket };
  }

  const title = harmlessText(op.title);
  const sha = await commitEdits(target, context, edits, head, title);
  const gateInput: GateInput = {
    kind: op.kind,
    gameId: op.gameId,
    repository,
    gamePath: repository.path,
    sha,
    parentSha: head,
    changed: edits.map(({ path, status, sha }) => ({ filename: gameSourcePath(repository.path, path), status, sha })),
    hostFileGrants: op.hostFileGrants,
  };
  const verdict = await context.gate.evaluate(gateInput);
  if (!verdict.allowed) return { ok: false, verdict };

  const at = { owner: repository.owner, repo: repository.name };
  if (replaced) {
    const ticket = op.ticket ?? refsOf(replaced.body);
    if (ticket === undefined) return namesNoTicket(replaced);
    await moveBranch(target, replaced.head.ref, sha);
    const body = pullBody(ticket, op.description);
    const pull_number = replaced.number;
    await request('PATCH /repos/{owner}/{repo}/pulls/{pull_number}', { ...at, pull_number, title, body });
    return { ok: true, sha, change: replaced.number, ticket };
  }
  const again = await placeBranch(target, branch, sha);
  const ticket = await ticketFor(op, context, key, again);
  if (typeof ticket !== 'number') return ticket;
  const pull = await request<{ number: number }>('POST /repos/{owner}/{repo}/pulls', {
    ...at,
    head: branch,
    base: 'main',
    title,
    body: pullBody(ticket, op.description),
  });
  return { ok: true, sha, change: pull.data.number, ticket };
}
