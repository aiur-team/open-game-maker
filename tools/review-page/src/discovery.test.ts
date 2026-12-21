import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { discoverReviewCards, type DiscoveryConfig } from './discovery.ts';
import type { Run } from './sources.ts';

let root: string;
let config: DiscoveryConfig;
let currentEvent: number;
let issueUpdate: string;
let prUpdate: string;
let prBody: string;
let prState: string;
let previousExit: string | undefined;
let labels: string[];

const run: Run = (_program, args) => {
  if (args[0] === 'issue' && args[1] === 'list')
    return JSON.stringify([
      {
        number: 12,
        title: 'Jump change',
        body: '',
        labels: labels.map((name) => ({ name })),
        updatedAt: issueUpdate,
        author: { login: 'worker' },
      },
    ]);
  if (args[0] === 'issue') return JSON.stringify({ comments: [] });
  if (args[0] === 'pr')
    return JSON.stringify([
      {
        number: 1,
        state: 'MERGED',
        mergedAt: '2026-12-10T00:00:00Z',
        body: 'Refs #12\n![old](https://github.com/old.png)',
        author: { login: 'worker' },
      },
      {
        number: 2,
        state: prState,
        ...(prState === 'MERGED' ? { mergedAt: prUpdate } : { updatedAt: prUpdate }),
        body: prBody,
        author: { login: 'worker' },
      },
    ]);
  if (args[0] === 'api')
    return JSON.stringify([
      [
        ...(previousExit
          ? [
              {
                id: currentEvent - 1,
                event: 'unlabeled',
                label: { name: 'agent:human-review' },
                created_at: previousExit,
              },
            ]
          : []),
        {
          id: currentEvent,
          event: 'labeled',
          label: { name: 'agent:human-review' },
          created_at: '2026-12-20T00:00:00Z',
        },
      ],
    ]);
  throw new Error('No external session available');
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'host-review-discovery-'));
  config = {
    sources: [
      {
        key: 'games',
        repository: 'example/games',
        checkout: root,
        trustedAuthors: ['worker'],
      },
    ],
    mediaRoots: [root],
    cardsDir: join(root, 'cards'),
    playLinks: { 'ticket-games-12': { round: '100', url: 'https://example.test/g/demo/play?scenario=start' } },
  };
  currentEvent = 100;
  prState = 'MERGED';
  previousExit = undefined;
  issueUpdate = '2026-12-20T00:01:00Z';
  prUpdate = '2026-12-19T00:00:00Z';
  prBody =
    'Refs #12\nPlay: https://example.test/g/demo/play?scenario=start\n![latest](https://github.com/user-attachments/assets/still)';
  labels = ['role:gameplay'];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('discovers a Kevin-facing fallback without a session, writes the latest PR image, and stays idempotent after comments', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => {
    // The app scanner accepts only this folder pattern. A partial atomic staging directory must be invisible to it.
    expect(readdirSync(config.cardsDir).filter((name) => /^[A-Za-z0-9_.-]+$/u.test(name))).toEqual([]);
    return new Response('image bytes', { headers: { 'content-type': 'image/png' } });
  });
  const rounds = await discoverReviewCards(config, run, { fetch });
  const [folder] = readdirSync(config.cardsDir);
  const file = join(config.cardsDir, folder!, 'card.json');
  const bytes = readFileSync(file);
  expect(JSON.parse(bytes.toString())).toMatchObject({
    repo: 'example/games',
    ticket: 12,
    title: 'Jump change',
    pr: 2,
    notes: 'Review the current build.',
    play: config.playLinks!['ticket-games-12']!.url,
    media: [{ file: 'media-0.png' }],
  });
  expect(readFileSync(join(config.cardsDir, folder!, 'media-0.png'), 'utf8')).toBe('image bytes');
  const id = `dec_${createHash('sha256').update('ogm-card\0').update(folder!).update('\0').update(bytes).digest('hex').slice(0, 16)}`;
  expect(rounds).toEqual([
    {
      repo: 'example/games',
      ticket: 12,
      cardIds: [id],
      expectations: { [id]: { play: config.playLinks!['ticket-games-12']!.url, mediaCount: 1 } },
    },
  ]);
  const mtime = statSync(file).mtimeMs;
  issueUpdate = '2026-12-21T00:01:00Z';
  expect(await discoverReviewCards(config, run, { fetch })).toEqual(rounds);
  expect(statSync(file).mtimeMs).toBe(mtime);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('keeps all current manual cards and does not generate a duplicate', async () => {
  for (const folder of ['question-a', 'question-b']) {
    mkdirSync(join(config.cardsDir, folder), { recursive: true });
    writeFileSync(
      join(config.cardsDir, folder, 'card.json'),
      JSON.stringify({ repo: 'example/games', ticket: 12, title: folder, kind: 'question', options: ['A', 'B'] }),
    );
  }
  const result = await discoverReviewCards(config, run);
  expect(result[0]?.cardIds).toHaveLength(2);
  expect(readdirSync(config.cardsDir)).toEqual(['question-a', 'question-b']);
});

it.each([['role:qa'], ['qa-only', 'role:gameplay'], ['lane:ops']])(
  'excludes non-creator rounds with labels %j',
  async (...excluded) => {
    labels = excluded;
    expect(await discoverReviewCards(config, run)).toEqual([]);
    expect(readdirSync(config.cardsDir)).toEqual([]);
  },
);

it('does not create a fallback for an explicitly waived code-only PR', async () => {
  prBody = 'Refs #12\nPrototype review: none (code only)';
  expect(await discoverReviewCards(config, run)).toEqual([]);
});

it('uses the written prototype review and only a verified matching Play URL', async () => {
  labels = ['role:visual'];
  prBody =
    'Refs #12\n## Prototype review\n**Works now:** Jumping\nPlay: https://example.test/g/demo/play?scenario=jump\n![still](https://github.com/user-attachments/assets/still)';
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(new Response('image bytes', { headers: { 'content-type': 'image/png' } }));
  await discoverReviewCards(config, run, { fetch });
  const bytes = readFileSync(join(config.cardsDir, readdirSync(config.cardsDir)[0]!, 'card.json'), 'utf8');
  expect(JSON.parse(bytes)).toMatchObject({ notes: expect.stringContaining('Works now: Jumping') });
  expect(JSON.parse(bytes)).not.toHaveProperty('play');
});

it('never follows a GitHub attachment redirect to a non-GitHub host', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/private.png' } }));
  expect(await discoverReviewCards(config, run, { fetch })).toEqual([
    { repo: 'example/games', ticket: 12, cardIds: [] },
  ]);
  expect(readdirSync(config.cardsDir)).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('does not reopen a prior round using its verified Play receipt', async () => {
  currentEvent = 101;
  const fetch = vi.fn<typeof globalThis.fetch>();
  expect(await discoverReviewCards(config, run, { fetch })).toEqual([
    { repo: 'example/games', ticket: 12, cardIds: [] },
  ]);
  expect(readdirSync(config.cardsDir)).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it('does not infer a creator round from an old PR when a ticket reenters human review', async () => {
  previousExit = '2026-12-19T12:00:00Z';
  labels = [];
  expect(await discoverReviewCards(config, run)).toEqual([]);
});

it('checks a declared current live Play URL before posting a gameplay card', async () => {
  prBody = 'Refs #12\nPlay: https://example.test/live/demo/12?scenario=start';
  prState = 'OPEN';
  const pinned = 'https://example.test/live/demo/12?scenario=start&generation=00000000-0000-0000-0000-000000000000';
  const verifyPlay = vi.fn().mockResolvedValue(pinned);
  const rounds = await discoverReviewCards(config, run, { verifyPlay });
  expect(rounds[0]?.cardIds).toHaveLength(1);
  expect(verifyPlay).toHaveBeenCalledWith({
    repo: 'example/games',
    ticket: 12,
    round: '100',
    url: 'https://example.test/live/demo/12?scenario=start',
  });
  const bytes = readFileSync(join(config.cardsDir, readdirSync(config.cardsDir)[0]!, 'card.json'), 'utf8');
  expect(JSON.parse(bytes)).toMatchObject({ play: pinned });
});

it('copies an allowed local image into the complete card folder', async () => {
  labels = ['role:visual'];
  const still = join(root, 'latest.png');
  writeFileSync(still, 'fixture-image');
  prBody = `Refs #12\n${still}`;
  expect((await discoverReviewCards(config, run))[0]?.cardIds).toHaveLength(1);
  expect(readFileSync(join(config.cardsDir, readdirSync(config.cardsDir)[0]!, 'media-0.png'), 'utf8')).toBe(
    'fixture-image',
  );
});

it('rejects live Play receipts without a generation or with a changed scenario', async () => {
  prBody = 'Refs #12\nPlay: https://example.test/live/demo/12?scenario=start';
  prState = 'OPEN';
  const key = 'ticket-games-12';
  config.playLinks![key] = { round: '100', url: 'https://example.test/live/demo/12?scenario=start' };
  const badPinned =
    'https://example.test/live/demo/12?scenario=different&generation=00000000-0000-0000-0000-000000000000';
  expect((await discoverReviewCards(config, run, { verifyPlay: async () => badPinned }))[0]?.cardIds).toEqual([]);
  const correctPinned = badPinned.replace('scenario=different', 'scenario=start');
  config.playLinks![key] = { round: '100', url: correctPinned };
  expect((await discoverReviewCards(config, run))[0]?.cardIds).toHaveLength(1);
  const bytes = readFileSync(join(config.cardsDir, readdirSync(config.cardsDir)[0]!, 'card.json'), 'utf8');
  expect(JSON.parse(bytes)).toMatchObject({ play: correctPinned });
});

it('stages surviving rounds when one ticket and another source cannot be read', async () => {
  const partialRun: Run = (program, args, cwd) => {
    if (args.includes('example/broken') || args.includes('13')) throw new Error('GitHub unavailable');
    const response = run(program, args, cwd);
    if (args[0] === 'issue' && args[1] === 'list') {
      const [issue] = JSON.parse(response);
      return JSON.stringify([{ ...issue, number: 13 }, issue]);
    }
    return response;
  };
  config.sources.unshift({ ...config.sources[0]!, repository: 'example/broken' });
  const onIncomplete = vi.fn();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(new Response('image bytes', { headers: { 'content-type': 'image/png' } }));
  const rounds = await discoverReviewCards(config, partialRun, { onIncomplete, fetch });
  expect(onIncomplete).toHaveBeenCalledTimes(2);
  expect(rounds).toEqual([
    expect.objectContaining({ repo: 'example/games', ticket: 12, cardIds: [expect.any(String)] }),
  ]);
  expect(readdirSync(config.cardsDir)).toHaveLength(1);
});

it('does not let an old Executor-only workpad suppress a new creator review round', async () => {
  previousExit = '2026-12-18T00:00:00Z';
  const oldWorkpad: Run = (program, args, cwd) => {
    if (args[0] === 'issue' && args[1] === 'view')
      return JSON.stringify({
        comments: [
          {
            body: '## Agent Workpad\n<!-- gm-audience:executor -->',
            author: { login: 'worker' },
            updatedAt: '2026-12-17T00:00:00Z',
          },
        ],
      });
    return run(program, args, cwd);
  };
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(new Response('image bytes', { headers: { 'content-type': 'image/png' } }));
  expect((await discoverReviewCards(config, oldWorkpad, { fetch }))[0]?.cardIds).toHaveLength(1);
});
