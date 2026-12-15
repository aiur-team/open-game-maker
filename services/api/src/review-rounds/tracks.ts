import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { lstat, realpath, stat } from 'node:fs/promises';

import { ROOT_GAME_PATH, ReviewTrack, gameSourcePrefix } from '@ogm/contracts';
import { ensureCommit } from '../operator/ensure-commit.js';

// A folder path of plain segments, or `''` for a standalone game whose tracks sit at the repository root.
const validGamePath = (gamePath: string) =>
  gamePath === ROOT_GAME_PATH || /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/u.test(gamePath);

const exec = promisify(execFile);

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

// Registered shared daemons may point directly at a checkout; fleet daemons store ticket checkouts under workspaces/.
export async function reviewCheckout(
  root: string,
  ticket: string,
  repo: string,
  options: { managedFleet?: boolean } = {},
): Promise<string> {
  if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new Error('invalid_ticket');
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(repo) ||
    repo.split('/').some((part) => part === '.' || part === '..')
  )
    throw new Error('invalid_repo');
  try {
    const top = (await exec('git', ['-C', root, 'rev-parse', '--show-toplevel'], { timeout: 15000 })).stdout.trim();
    if ((await realpath(top)) === (await realpath(root))) return root;
  } catch {
    /* fleet directories are not Git checkouts */
  }
  const path = join(root, 'workspaces', ...repo.split('/'), ticket);
  let top: string;
  try {
    top = (await exec('git', ['-C', path, 'rev-parse', '--show-toplevel'], { timeout: 15000 })).stdout.trim();
  } catch (error) {
    // A missing fleet ticket has no competing checkout to inspect. An inaccessible or invalid existing checkout
    // must still fail closed, as must an unavailable root or a shared checkout with a broken Git operation.
    let missing = false;
    try {
      missing =
        options.managedFleet === true &&
        (await stat(root)).isDirectory() &&
        !(await exists(join(root, '.git'))) &&
        !(await exists(path));
    } catch {
      /* Keep the original failure when the filesystem cannot be inspected. */
    }
    if (missing) throw new Error('review_checkout_missing', { cause: error });
    throw error;
  }
  if ((await realpath(top)) !== (await realpath(path))) throw new Error('review_checkout_invalid');
  return path;
}

// Read the committed definition for the submitted SHA, not a mutable checkout file.
export async function readTrack(checkout: string, gamePath: string, sha: string, track: string): Promise<ReviewTrack> {
  if (!/^[a-f0-9]{40}$/u.test(sha) || !/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(track) || !validGamePath(gamePath))
    throw new Error('invalid_track_reference');
  const path = `${gameSourcePrefix(gamePath)}review/tracks/${track}.json`;
  await ensureCommit(checkout, sha);
  const result = await exec('git', ['-C', checkout, 'show', `${sha}:${path}`], { timeout: 15000, maxBuffer: 65536 });
  const definition = ReviewTrack.parse(JSON.parse(result.stdout) as unknown);
  if (definition.id !== track) throw new Error('track_id_mismatch');
  return definition;
}

// Legacy games can have no committed track. Only a verified live workspace uses this fallback.
export async function readLiveTrack(
  checkout: string,
  gamePath: string,
  submission: import('@ogm/contracts').ReviewSubmission,
): Promise<ReviewTrack> {
  try {
    return await readTrack(checkout, gamePath, submission.sha, submission.track);
  } catch (error) {
    if (!validGamePath(gamePath)) throw error;
    await ensureCommit(checkout, submission.sha);
    const path = `${gameSourcePrefix(gamePath)}review/tracks/${submission.track}.json`;
    const files = (
      await exec('git', ['-C', checkout, 'ls-tree', '--name-only', submission.sha, '--', path], { timeout: 15000 })
    ).stdout.trim();
    if (files) throw error;
    const digest = createHash('sha256').update(submission.track).digest('hex').slice(0, 12);
    const suffix = `-${digest}-ticket-${submission.ticket}`;
    const legacyId = `${submission.track.slice(0, 64 - suffix.length)}${suffix}`;
    const reserved = `${gameSourcePrefix(gamePath)}review/tracks/${legacyId}.json`;
    if (
      (
        await exec('git', ['-C', checkout, 'ls-tree', '--name-only', submission.sha, '--', reserved], {
          timeout: 15000,
        })
      ).stdout.trim()
    )
      throw error;
    return ReviewTrack.parse({
      id: legacyId,
      category: submission.category,
      phases: [{ id: submission.phase, ticket: submission.ticket, template: submission.category }],
    });
  }
}

// A commit's tracks never change, and the review loop re-reads them every few seconds. Each git call forks the whole
// API process, so repeat reads of a commit come from memory.
const tracksByCommit = new Map<string, Promise<ReviewTrack[]>>();
const TRACKS_CACHED = 256;

export async function listTracks(checkout: string, gamePath: string, revision = 'HEAD'): Promise<ReviewTrack[]> {
  if (!validGamePath(gamePath)) throw new Error('invalid_track_reference');
  if (revision !== 'HEAD' && !/^[a-f0-9]{40}$/u.test(revision)) throw new Error('invalid_track_reference');
  const head =
    revision !== 'HEAD'
      ? revision
      : (
          await exec('git', ['-C', checkout, 'rev-parse', '--verify', 'HEAD^{commit}'], { timeout: 15000 })
        ).stdout.trim();
  if (!/^[a-f0-9]{40}$/u.test(head)) throw new Error('invalid_track_reference');
  const key = `${checkout}\0${gamePath}\0${head}`;
  let tracks = tracksByCommit.get(key);
  if (!tracks) {
    tracks = readTracks(checkout, gamePath, head);
    tracksByCommit.set(key, tracks);
    const loading = tracks;
    loading.catch(() => {
      if (tracksByCommit.get(key) === loading) tracksByCommit.delete(key);
    });
    if (tracksByCommit.size > TRACKS_CACHED) tracksByCommit.delete(tracksByCommit.keys().next().value!);
  }
  return structuredClone(await tracks);
}

async function readTracks(checkout: string, gamePath: string, head: string): Promise<ReviewTrack[]> {
  await ensureCommit(checkout, head);
  const directory = `${gameSourcePrefix(gamePath)}review/tracks/`;
  const names = (
    await exec('git', ['-C', checkout, 'ls-tree', '-r', '--name-only', head, '--', directory], {
      timeout: 15000,
      maxBuffer: 65536,
    })
  ).stdout
    .split('\n')
    .filter((name) => name.endsWith('.json'));
  return Promise.all(
    names.map((name) => {
      const match = new RegExp(
        `^${directory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([a-z0-9][a-z0-9_-]{0,63})\\.json$`,
        'u',
      ).exec(name);
      if (!match) throw new Error('invalid_track_reference');
      return readTrack(checkout, gamePath, head, match[1]!);
    }),
  );
}
