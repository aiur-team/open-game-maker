import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { WorkFacts, WorkLogEntry, WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';

import type { startBrowserSystem } from './browser-system-harness.js';
import { createChatJobDirectory } from '../src/build-chat/job-directory.js';
import { insertChatRow } from '../src/build-chat/store.js';
import { seedAccounts } from './helpers.js';

type Deps = Awaited<ReturnType<typeof startBrowserSystem>>['deps'];

/** Invented people, one per account type. Every address ends in example.test, which no mail server serves. */
export const people = {
  admin: { userId: 'u_00000000-0000-4000-8000-000000000001', email: 'ada@example.test', displayName: 'Ada' },
  maker: { userId: 'u_00000000-0000-4000-8000-000000000002', email: 'mika@example.test', displayName: 'Mika' },
  player: { userId: 'u_00000000-0000-4000-8000-000000000003', email: 'pip@example.test', displayName: 'Pip' },
} as const;

export const REPO = { owner: 'example', name: 'games' };
const SLUG = 'lantern-cave';
const HOUR = 3_600_000;
const NOW = Date.now();
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();
const taskJob = (issue: number) => `j_00000000-0000-4000-8000-0000000000${issue}`;
/** The questions the Review screen lists, by job and chat row. */
export const sampleQuestions = [
  { jobId: taskJob(42), rowId: 'm_door' },
  { jobId: taskJob(43), rowId: 'm_bats' },
];
/** The task whose worker can ask from a workspace (serve-sample-app.ts); no Aiur stand-in links it, so the app owns
 * its questions (#4919). */
export const sampleTaskJob = taskJob(41);
const picture = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url));

type Task = {
  issue: number;
  title: string;
  state: WorkFacts['state'];
  lane: string;
  /** Hours since it was filed. */
  age: number;
  cost: number;
  checked?: [done: number, all: number];
  pr?: { number: number; merged: boolean };
};

const tasks: Task[] = [
  {
    ...{ issue: 41, title: 'Lanterns flicker near water', state: 'in_progress', lane: 'human-review', age: 5 },
    ...{ cost: 1_840_000, checked: [4, 5], pr: { number: 51, merged: false } },
  },
  {
    ...{ issue: 42, title: 'A second door behind the waterfall', state: 'in_progress', lane: 'in-progress', age: 3 },
    ...{ cost: 920_000, checked: [2, 6] },
  },
  { ...{ issue: 43, title: 'Bats wake up when you run', state: 'open', lane: 'todo', age: 2 }, cost: 0 },
  {
    ...{ issue: 38, title: 'Softer footsteps on moss', state: 'closed', lane: 'done', age: 50 },
    ...{ cost: 610_000, pr: { number: 47, merged: true } },
  },
  {
    ...{ issue: 36, title: 'Bigger jump on the first level', state: 'closed', lane: 'done', age: 74 },
    ...{ cost: 1_120_000, pr: { number: 45, merged: true } },
  },
];

const story: Record<number, [hours: number, kind: WorkLogEntry['kind'], text: string][]> = {
  41: [
    [4.8, 'message', 'I will make each lantern flicker when water is within two tiles.'],
    [4.5, 'step', 'Read the lantern and water code'],
    [3.9, 'step', 'Changed 3 files'],
    [2.2, 'message', 'The flicker is slower now and stops when you walk away from the water.'],
    [1.6, 'step', 'Tested 12 checks, all passed'],
    [1.2, 'message', 'Two looks are ready for you: a warm flame and a cool one.'],
  ],
  42: [
    [2.7, 'message', 'The waterfall gets a door that opens once you carry a lantern.'],
    [2.1, 'step', 'Read the level layout'],
    [0.6, 'message', 'The door is in place. Next is the light behind the water.'],
  ],
};
const said: Record<number, [hours: number, text: string][]> = {
  41: [
    [4.2, 'Slower please, it looks nervous.'],
    [1.9, 'Better! Can I also see a cooler flame?'],
  ],
  42: [[1.4, 'The door may stay a little hidden.']],
};

const facts = (task: Task): WorkFacts => ({
  ...{ state: task.state, held: false, blocked: false, reasons: [], title: task.title, updatedAt: ago(task.age / 4) },
  ...(task.state === 'closed' ? { outcome: 'delivered' as const } : {}),
  ...(task.pr ? { pr: { ...task.pr, ...(task.pr.merged ? { mergedAt: ago(task.age / 4) } : {}) } } : {}),
});

/** The one seam to GitHub and the agents, answering from the tasks above and never from a network. */
function connectWork(deps: Deps) {
  const find = ({ issue }: Pick<WorkRef, 'issue'>) => {
    const task = tasks.find((item) => item.issue === issue);
    if (!task) throw new Error(`no sample task ${issue}`);
    return task;
  };
  const receipt = (ref: WorkRef, key: string) => ({ ref, key, generation: 1, applied: true, at: ago(0) });
  const runner: WorkRunner = {
    file: async ({ repo }) => ({ repo, issue: 43 }),
    start: async (ref, key) => receipt(ref, key),
    message: async (ref, _text, key) => receipt(ref, key),
    cancel: async (ref, _reason, key) => receipt(ref, key),
    read: async (ref) => facts(find(ref)),
    history: async ({ issue }) =>
      (story[issue] ?? []).map(([hours, kind, text], index) => ({
        id: `${issue}-${index}`,
        at: ago(hours),
        kind,
        text,
      })),
  };
  const row = (task: Task) => ({
    ticket: String(task.issue),
    title: task.title,
    labels: [`game:${SLUG}`, `agent:${task.lane}`],
    closedAt: task.state === 'closed' ? ago(task.age / 4) : null,
    updatedAt: ago(task.age / 4),
    outcome: task.state === 'closed' ? 'Completed' : '',
    url: `https://example.test/${task.issue}`,
  });
  deps.config.aiurEnabled = false;
  deps.config.instanceRepo = REPO;
  Object.assign(deps.registry, {
    workRunner: runner,
    trackerTickets: async (_repo: unknown, state: string) => ({
      tickets: tasks.filter((task) => (task.state === 'closed') === (state === 'closed')).map(row),
      stale: false,
    }),
    trackerTicket: async (_repo: unknown, id: string) =>
      tasks.filter((task) => String(task.issue) === id).map(row)[0] ?? null,
    openPulls: async () => ({ pulls: [], merged: [], stale: false }),
    ticketConversation: async () => [],
    workerWorkpad: async (id: string) => {
      const [done, all] = find({ issue: Number(id) }).checked ?? [0, 0];
      return Array.from({ length: all }, (_, index) => `- [${index < done ? 'x' : ' '}] Step ${index + 1}`).join('\n');
    },
  } satisfies Partial<Deps['registry']>);
  const reading = (id: string, label: string, kind: 'subscription' | 'metered', usedPercent: number) => ({
    ...{ id, label, provider: id, kind, usedPercent, basis: 'measured' as const, stale: false },
    ...{ resetsAt: new Date(Date.now() + 60 * HOUR).toISOString(), observedAt: ago(0) },
    ...{ spentMicroUsd: kind === 'metered' ? usedPercent * 90_000 : null, capMicroUsd: null },
  });
  deps.registry.energyReadings = {
    read: async () =>
      [reading('claude', 'Claude', 'subscription', 38), reading('fal', 'fal', 'metered', 60)] as Awaited<
        ReturnType<NonNullable<Deps['registry']['energyReadings']>['read']>
      >,
  };
}

/** An open request with two pictures, as a worker leaves it for the creator. */
function openRequest(directory: string) {
  const folder = join(directory, 'lanterns-round-2');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'warm.jpg'), picture('docs/design/ux-canvas/project/assets/ev2/cat-gc-arena.jpg'));
  writeFileSync(join(folder, 'cool.jpg'), picture('docs/design/ux-canvas/project/assets/ev2/cat-gc-map.jpg'));
  writeFileSync(
    join(folder, 'card.json'),
    JSON.stringify({
      ...{ title: 'Lantern flame', repo: `${REPO.owner}/${REPO.name}`, ticket: 41, kind: 'question' },
      question: 'Which flame fits the cave?',
      options: [
        { label: 'Warm', file: 'warm.jpg' },
        { label: 'Cool', file: 'cool.jpg' },
      ],
    }),
  );
}

/** What the Review screen lists: a question with two pictures and a video, and a round with a picture, a video and notes. */
async function openReviews({ blobStore, db, sqlite }: Deps, gameId: string) {
  const wide = await blobStore.put(picture('docs/design/ux-canvas/project/assets/scene-844x390.jpg'), 'image/jpeg');
  const tall = await blobStore.put(picture('docs/design/ux-canvas/project/assets/scene-390x844.jpg'), 'image/jpeg');
  const clip = await blobStore.put(picture('apps/site/public/captures/play.mp4'), 'video/mp4');
  const jobId = taskJob(42);
  const looks = [
    { id: 'behind', label: 'Behind the water', media: { hash: wide.hash, width: 1688, height: 780 } },
    { id: 'beside', label: 'Beside the water', media: { hash: tall.hash, width: 780, height: 1688 } },
    {
      id: 'opening',
      label: 'Opens as you walk',
      /* A video without its first picture would show as a sound. */
      media: { hash: clip.hash, posterHash: wide.hash, width: 844, height: 390, durationMs: 9680 },
    },
  ];
  const line = { jobId, at: ago(0.5), actor: 'agent' as const, mirrorState: 'sent' as const };
  for (const { id, media } of looks)
    insertChatRow(sqlite, { ...line, id: `m_door-${id}`, kind: 'durationMs' in media ? 'clip' : 'image', media });
  insertChatRow(sqlite, {
    ...{ ...line, id: 'm_door', kind: 'command' },
    command: {
      ...{ command_id: 'door', decision_id: 'dec_door', version: 1, status: 'open', choice_kind: 'media' },
      ...{ topic: 'Waterfall door', question: 'Where does the second door go?', recommend: 'behind' },
      options: looks.map(({ id, label }) => ({ id, label, media_id: `m_door-${id}` })),
    },
  });
  /* A second numbered review, so arrows can walk from /review/1 to /review/2. */
  for (const [id, media] of [
    ['near', wide],
    ['far', tall],
  ] as const)
    insertChatRow(sqlite, {
      ...{ ...line, jobId: taskJob(43), id: `m_bats-${id}`, kind: 'image' },
      media: { hash: media.hash, width: 844, height: 390 },
    });
  insertChatRow(sqlite, {
    ...{ ...line, jobId: taskJob(43), id: 'm_bats', kind: 'command' },
    command: {
      ...{ command_id: 'bats', decision_id: 'dec_bats', version: 1, status: 'open', choice_kind: 'media' },
      ...{ topic: 'Bat wake-up', question: 'How far away do bats hear you run?', recommend: 'near' },
      options: [
        { id: 'near', label: 'Two tiles', media_id: 'm_bats-near' },
        { id: 'far', label: 'Five tiles', media_id: 'm_bats-far' },
      ],
    },
  });
  db.insert(schema.reviewRounds)
    .values({
      ...{ id: 'round-lanterns', gameId, track: 'lanterns', phase: 'mock', category: 'art', round: 2, ticket: '41' },
      ...{ sha: 'a'.repeat(40), question: 'Does the slower flicker feel right?', postedAt: ago(1) },
      media: JSON.stringify([
        { kind: 'still', ref: wide.hash },
        { kind: 'clip', ref: clip.hash },
      ]),
      works: JSON.stringify(['Lanterns flicker within two tiles of water']),
      limitations: JSON.stringify(['No sound yet']),
    })
    .run();
}

/** Fill an empty system: people, one game with the editor, its tasks with both sides talking, requests and costs. */
export async function fillSampleData(
  system: Awaited<ReturnType<typeof startBrowserSystem>>,
  { gameBuild, directory }: { gameBuild: string; directory: string },
) {
  const { deps } = system;
  seedAccounts(deps, [
    { ...people.admin, platformRole: 'admin', capability: 'creator' },
    { ...people.maker, platformRole: 'none', capability: 'creator' },
    { ...people.player, platformRole: 'none', capability: 'player' },
  ] as unknown as Parameters<typeof seedAccounts>[1]);
  deps.db
    .insert(schema.allowedUsers)
    .values({ email: 'noor@example.test', role: 'player', addedBy: people.admin.userId, addedAt: ago(20) })
    .run();
  const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
  deps.db
    .insert(schema.games)
    .values({
      ...{ id: gameId, ownerId: people.maker.userId, title: 'Lantern Cave', slug: SLUG, creatorName: 'Mika' },
      ...{ visibility: 'listed', repoVisibility: 'private', repoUrl: 'https://example.test/games' },
      ...{ githubOwner: REPO.owner, githubRepo: REPO.name, githubPath: `games/${SLUG}`, createdAt: ago(240) },
    })
    .run();
  deps.db
    .insert(schema.gameSlugs)
    .values({ slug: SLUG, gameId, createdAt: ago(240) })
    .run();
  deps.config.instanceOwnerId = people.admin.userId;
  const { origin: gamesOrigin, buildId, branchId } = await system.seedEditor(gameBuild);
  system.publishListed();
  for (const task of tasks) {
    const id = taskJob(task.issue);
    const [at, done] = [ago(task.age), task.state === 'closed'];
    deps.db
      .insert(schema.jobs)
      .values({
        ...{ id, gameId, creatorId: people.maker.userId, branchId, kind: 'feature', complexity: 2, start: 'now' },
        ...{ slot: 'edit', aiurRepo: `${REPO.owner}/${REPO.name}`, aiurIssueNumber: task.issue },
        state: done ? 'done' : task.state === 'open' ? 'filed' : 'running',
        plan: JSON.stringify({
          title: task.title,
          summary: task.title,
          scope: { included: [task.title], excluded: [] },
          tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['It works on a phone'] }],
        }),
        reservation: JSON.stringify({ amountMicroUsd: 2_000_000, sizeClass: 'small', confidence: 'low' }),
        ...{ hardCapMicroUsd: 4_000_000, usageMicroUsd: task.cost, usageCoverage: 'complete' },
        ...{ createdAt: at, updatedAt: ago(task.age / 4), terminalAt: done ? ago(task.age / 4) : null },
      })
      .run();
    if (task.cost)
      deps.db
        .insert(schema.budgetLedger)
        .values({
          ...{ id: `ledger-${task.issue}`, userId: people.maker.userId, jobId: id, kind: 'usage' },
          ...{ amountMicroUsd: task.cost, at: ago(task.age / 4), dayKey: ago(task.age / 4).slice(0, 10) },
        })
        .run();
    /* Both sides of the task. The app says a worker's line once when the chat and the ticket's history agree on its time. */
    const lines = [
      ...(said[task.issue] ?? []).map(([hours, text]) => ({
        hours,
        text,
        actor: 'creator' as const,
        kind: 'text' as const,
      })),
      ...(story[task.issue] ?? [])
        .filter(([, kind]) => kind === 'message')
        .map(([hours, , text]) => ({ hours, text, actor: 'agent' as const, kind: 'progress' as const })),
    ].sort((a, b) => b.hours - a.hours);
    for (const { hours, ...line } of lines)
      deps.db
        .insert(schema.buildChatMessages)
        .values({ ...line, id: `m_${randomUUID()}`, at: ago(hours), jobId: id, mirrorState: 'sent' })
        .run();
  }
  deps.registry.chatJobs = createChatJobDirectory(deps.db);
  connectWork(deps);
  openRequest(directory);
  await openReviews(deps, gameId);
  return { gameId, buildId, gamesOrigin };
}
