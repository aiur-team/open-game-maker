import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { and, desc, eq, like } from 'drizzle-orm';
import { UI_LIBRARY_LOCK_FILE, UI_LIBRARY_PREVIEW_LOCK_FILE } from '@ogm/contracts';
import { readGit } from '@ogm/config/checkout-git';
import { liveGeneration } from '@ogm/games-host/live-files';
import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { paidApisDuringGameplay } from '../gameplay/policy.js';
import { currentLiveVersion } from '../previews/live.js';
import { liveManifest } from '../previews/live-manifest.js';
import { grantedLiveWorkspace, liveWorkspaceReady } from '../previews/live-workspace.js';
import { createPreview } from '../previews/store.js';
import { createGmRunner, gmBin } from '../releases/rights.js';
import { keepRoundBuild } from '../review-rounds/round-build.js';
import { latestRoundForTicket, postRound } from '../review-rounds/store.js';
import { PREFIX, readRecord, writeRecord } from './creator-edit.js';

export type StillCapture = (dist: string) => Promise<Buffer>;

/** A phone-portrait still of a built generation, through the app shell `gm look` capture. */
export const captureLiveStill: StillCapture = async (dist) => {
  const out = await mkdtemp(join(tmpdir(), 'creator-edit-still-'));
  try {
    const result = await createGmRunner(gmBin)({
      cwd: out,
      args: ['look', 'shell', '--dist', dist, '--out', out, '--timeout', '240'],
    });
    if (result.code !== 0) throw new Error('still_capture_failed');
    return await readFile(join(out, 'play-390x844.png'));
  } finally {
    await rm(out, { recursive: true, force: true });
  }
};

// The workspace commit the generation was built on; the review sync reads tracks at a commit, never a generation id.
async function workspaceHead(workspace: string): Promise<string | null> {
  const head = await readGit(workspace, ['rev-parse', '--verify', 'HEAD^{commit}'], { timeout: 15_000 })
    .then((result) => result.stdout.trim())
    .catch(() => '');
  return /^[a-f0-9]{40}$/u.test(head) ? head : null;
}

/**
 * Each new live generation of a creator-edit ticket raises one review round with the live link and a still, and
 * resolves true when it posted one. The newer round supersedes the open one for the same ticket
 * (`latestRoundForTicket`); a ticket the creator approved or stopped gets no new rounds.
 */
export function createCreatorEditRounds(deps: AppDeps, options: { capture?: StillCapture; home?: string } = {}) {
  const capture = options.capture ?? captureLiveStill;
  const home = options.home ?? homedir();
  let running = false;
  return async (): Promise<boolean> => {
    if (running) return false;
    running = true;
    let posted = false;
    try {
      const rows = deps.db
        .select()
        .from(schema.appMeta)
        .where(like(schema.appMeta.key, `${PREFIX}%`))
        .all();
      for (const row of rows) {
        const turnId = row.key.slice(PREFIX.length);
        try {
          if (await raiseRound(deps, turnId, capture, home)) posted = true;
        } catch (error) {
          deps.log({ event: 'creator_edit_round_error', turnId, error: (error as Error).name });
        }
      }
    } finally {
      running = false;
    }
    return posted;
  };
}

/** A file of the worker's folder, without following a link out of it. */
async function readPlainFile(path: string): Promise<Buffer | undefined> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(
    () => undefined,
  );
  if (!file) return undefined;
  try {
    const info = await file.stat();
    const isPlain = info.isFile() && info.nlink === 1 && info.size <= 16 * 1024 * 1024;
    return isPlain && (await readlink(`/proc/self/fd/${file.fd}`)) === path ? await file.readFile() : undefined;
  } finally {
    await file.close();
  }
}

/** Keeps the generation as a preview build, which stays when the worker's folder goes (#5272). */
async function keepGeneration(
  deps: AppDeps,
  gameId: string,
  ticket: string,
  sha: string,
  live: string,
  version: string,
) {
  const copy = (target: string) =>
    liveManifest(live, version, paidApisDuringGameplay(deps.db), async (path, contents) => {
      await mkdir(dirname(join(target, path)), { recursive: true });
      await writeFile(join(target, path), contents, { flag: 'wx', mode: 0o644 });
      /* The list of its assets' rights, which `gm preview` adds too. */
      if (path !== UI_LIBRARY_LOCK_FILE) return;
      const lock = await readPlainFile(join(dirname(dirname(live)), 'assets.lock.json'));
      if (lock) await writeFile(join(target, UI_LIBRARY_PREVIEW_LOCK_FILE), lock, { flag: 'wx', mode: 0o644 });
    });
  return (await createPreview(deps, gameId, ticket, sha, copy, 'main', true)).buildId;
}

async function raiseRound(deps: AppDeps, turnId: string, capture: StillCapture, home: string): Promise<boolean> {
  const record = readRecord(deps.db, turnId);
  if (record?.state !== 'filed') return false;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, record.gameId)).get();
  if (!game?.slug || !game.githubOwner || !game.githubRepo || game.githubPath == null) return false;
  const decided = latestRoundForTicket(deps.db, game.id, record.ticket)?.verdict;
  if (decided === 'approved' || decided === 'kill') return false;
  // Read the generation from the granted workspace first; only a new one costs a tracker lookup and a capture.
  const workspace = await grantedLiveWorkspace(record.repo.toLowerCase(), record.ticket, game.slug, home);
  if (!workspace || !(await liveWorkspaceReady(workspace, game.githubPath))) return false;
  const live = join(resolve(workspace, game.githubPath), '.gm', 'live');
  const version = await liveGeneration(live);
  if (!version || version === record.version) return false;
  if ((await currentLiveVersion(deps, game, record.ticket, home).catch(() => null)) !== version) return false;
  const sha = (await workspaceHead(workspace)) ?? version;
  let still: string | null = null;
  try {
    still = (await deps.blobStore.put(await capture(join(live, 'versions', version)), 'image/png')).hash;
  } catch (error) {
    // The live link alone still lets the creator play the change; the card goes up without a still.
    deps.log({ event: 'creator_edit_still_error', gameId: game.id, error: (error as Error).name });
  }
  /* Without it the card plays the live link, for as long as the worker's folder is there. */
  const kept = await keepGeneration(deps, game.id, record.ticket, sha, live, version).catch((error: unknown) => {
    deps.log({ event: 'creator_edit_build_error', gameId: game.id, error: (error as Error).message });
  });
  const id = randomUUID();
  const track = `creator-edit-${record.ticket}`;
  const category = 'art';
  return deps.db.transaction((tx) => {
    const current = readRecord(tx, turnId);
    if (current?.state !== 'filed' || current.version === version) return false;
    const previous = tx
      .select({ round: schema.reviewRounds.round })
      .from(schema.reviewRounds)
      .where(
        and(
          eq(schema.reviewRounds.gameId, game.id),
          eq(schema.reviewRounds.track, track),
          eq(schema.reviewRounds.phase, 'mock'),
        ),
      )
      .orderBy(desc(schema.reviewRounds.round))
      .get();
    postRound(tx, {
      id,
      gameId: game.id,
      track,
      phase: 'mock',
      category,
      round: (previous?.round ?? 0) + 1,
      ticket: record.ticket,
      sha,
      media: JSON.stringify([
        { kind: 'build', ref: `live-${id}` },
        ...(still ? [{ kind: 'still', ref: still, viewport: 'phone-portrait' }] : []),
      ]),
      postedAt: new Date().toISOString(),
    });
    if (kept) keepRoundBuild(tx, id, kept);
    // The review sync reads a live round's track from this snapshot when the workspace has none.
    tx.insert(schema.appMeta)
      .values({
        key: `review:track:${id}`,
        value: JSON.stringify({ id: track, category, phases: [{ id: 'mock', template: 'creator-edit' }] }),
      })
      .run();
    writeRecord(tx, turnId, { ...current, version, roundId: id });
    return true;
  });
}
