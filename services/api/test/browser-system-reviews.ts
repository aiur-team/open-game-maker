import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';

import type { AppDeps } from '../src/app/types.js';
import { createPreview } from '../src/previews/store.js';
import type { ReviewPlayStatus } from '../src/review-rounds/play-gate.js';

const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
const reviewMedia = new URL('../../../packages/gm-cli/qa/review-e2e/', import.meta.url);
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** Give a ticket a workspace with the test build running live in it, the way `gm live-build` leaves one. */
function seedLiveWorkspace(deps: AppDeps, buildDirectory: string | undefined, scratch: string, ticket: string) {
  if (!buildDirectory) throw new Error('start the system with a build before seeding a live workspace');
  const home = realpathSync(mkdtempSync(join(scratch, 'home-')));
  const [workspace, version, repo] = [join(home, 'workspace'), randomUUID(), 'example/game'];
  cpSync(buildDirectory, join(workspace, '.gm/live/versions', version), { recursive: true });
  symlinkSync(`versions/${version}`, join(workspace, '.gm/live/current'));
  const grants = join(home, '.config/ogm/preview-repos', sha256(repo), 'grants');
  mkdirSync(grants, { recursive: true });
  writeFileSync(join(grants, '../secret'), 'local-test-workspace-secret');
  writeFileSync(
    join(grants, `${sha256(workspace)}.json`),
    JSON.stringify({ repo, ticket, game: 'test-game', workspace, grant: randomUUID() }),
  );
  deps.sqlite
    .prepare("UPDATE games SET github_owner = 'example', github_repo = 'game', github_path = '' WHERE id = ?")
    .run(gameId);
  deps.registry.trackerTicket = async (_repo, id) => ({
    ticket: id,
    title: 'Live build',
    labels: ['game:test-game'],
    closedAt: null,
    updatedAt: null,
    outcome: '',
    url: '',
  });
  /* The API looks for workspaces in the home folder. Closing the system puts the real one back. */
  // eslint-disable-next-line no-restricted-properties -- test-only, see browser-system-env.ts
  process.env.HOME = home;
}

/** What a browser test needs to put review cards in front of the signed-in creator. `scratch` goes with the system. */
export function browserSystemReviews(deps: AppDeps, buildDirectory: string | undefined, scratch: string) {
  return {
    /** Upload the test build as a ticket's preview, the way the game's daemon does. */
    async seedPreview(ticket: string) {
      if (!buildDirectory) throw new Error('start the system with a build before seeding a preview');
      deps.sqlite.prepare("UPDATE games SET github_owner = 'example', github_repo = 'game' WHERE id = ?").run(gameId);
      deps.registry.reviewHold = async () => false;
      const files = mkdtempSync(join(scratch, 'preview-'));
      cpSync(buildDirectory, files, { recursive: true });
      writeFileSync(join(files, 'credits.json'), JSON.stringify({ version: 1, packs: [] }));
      const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', files, '.']);
      return createPreview(deps, gameId, ticket, 'a'.repeat(40), archive);
    },
    seedLive: (ticket: string) => seedLiveWorkspace(deps, buildDirectory, scratch, ticket),
    /** Leave the game to its owner and the admins. A listed game's previews are for everyone who may play it. */
    makePrivate() {
      deps.sqlite.prepare("UPDATE games SET visibility = 'private' WHERE id = ?").run(gameId);
    },
    /**
     * Post a ticket's review round with a still and a clip, and return the hashes of both files. The ticket `publish`
     * stands for a published build, which the card can start in a scenario.
     */
    async seedRound(ticket: string, build?: { id: string; scenario?: string }) {
      const still = await deps.blobStore.put(readFileSync(new URL('still.png', reviewMedia)), 'image/png');
      const clip = await deps.blobStore.put(readFileSync(new URL('clip.mp4', reviewMedia)), 'video/mp4');
      const published = ticket === 'publish';
      deps.db
        .insert(schema.reviewRounds)
        .values({
          id: `round-${ticket}`,
          gameId,
          track: published ? 'prototype-publish' : `track-${ticket}`,
          phase: published ? 'build' : 'mock',
          category: build ? 'gameplay' : 'art',
          round: 1,
          ticket,
          sha: 'a'.repeat(40),
          media: JSON.stringify([
            { kind: 'still', ref: still.hash },
            { kind: 'clip', ref: clip.hash },
            ...(build ? [{ kind: 'build', ref: build.id, scenario: build.scenario }] : []),
          ]),
          question: 'Is the lantern ready?',
          postedAt: new Date().toISOString(),
        })
        .run();
      return { still: still.hash, clip: clip.hash };
    },
    /** Stand in for the iPhone check: the real one needs the preview server and Safari's engine on the API host. */
    setPlayCheck(state: ReviewPlayStatus['state']) {
      deps.reviewPlayGate = () => ({ state });
    },
    seedReview() {
      deps.db
        .insert(schema.reviewRounds)
        .values({
          id: 'round-local',
          gameId,
          track: 'art',
          phase: 'mock',
          category: 'art',
          round: 1,
          ticket: '42',
          sha: 'a'.repeat(40),
          media: '[]',
          question: 'Is the lantern ready?',
          postedAt: '2026-11-01T00:00:00.000Z',
        })
        .run();
    },
  };
}
