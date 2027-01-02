import { TaskItem } from '@ogm/contracts/browser';

import { linkedRoundTask } from './task-fixtures';

export const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e81';

const meta = (kind: string, extra: Record<string, unknown> = {}) => ({
  kind,
  model: 'gpt-image-1',
  cost_usd: 0.04,
  skill: 'gm-image-mock',
  tool: 'route_media',
  created_at: '2026-11-22T09:15:00.000Z',
  ai_generated: true,
  ...extra,
});

const still = (name: string) => ({
  url: `https://media.example.test/${name}.svg`,
  kind: 'image',
  width: 320,
  height: 320,
});

// A game's Command from its NUC games daemon: three looks, liked or disliked one by one.
export const fontCommand = () => ({
  game_id: gameId,
  game_title: 'Moon Vault',
  job_id: null,
  ticket: '211',
  title: 'HUD font',
  summary: 'HUD font',
  command_id: 'dec_0000000000000001',
  decision_id: 'dec_0000000000000001',
  version: 1,
  question: 'Which HUD font reads best on a phone?',
  options: [
    { id: 'serif', label: 'Serif', media: still('serif'), meta: meta('image generation') },
    { id: 'mono', label: 'Mono', media: still('mono'), meta: meta('image generation') },
    {
      id: 'pixel',
      label: 'Pixel',
      media: still('pixel'),
      meta: meta('pack original', { model: undefined, cost_usd: null, ai_generated: false }),
    },
  ],
  recommend: 'mono',
  blocking: false,
  pick: 'many',
  opened_at: '2026-11-22T09:00:00.000Z',
});

// An inventory decision (docs/<slug>/decisions.json): `gm decisions raise` posts it as a creator Command.
export const inventoryCommand = () => ({
  ...fontCommand(),
  ticket: '214',
  title: 'Torch style',
  summary: 'Torch style',
  command_id: 'dec_0000000000000002',
  decision_id: 'dec_0000000000000002',
  question: 'Which torch fits the vault?',
  options: [
    { id: 'iron', label: 'Iron', media: still('iron') },
    { id: 'brass', label: 'Brass', media: still('brass') },
  ],
  recommend: 'iron',
  opened_at: '2026-11-22T09:05:00.000Z',
  // A `phase:mock` ticket: the card carries the phase strip and its Approve button (#1124).
  phase: 'mock',
});

// The NUC core daemon's matrix: each row leads with the original, and the knight's row is a pipeline.
export const matrixCommand = () => ({
  source: 'core',
  job_id: null,
  ticket: '1201',
  title: 'Clone variants',
  summary: 'Clone variants',
  command_id: 'dec_0000000000000003',
  decision_id: 'dec_0000000000000003',
  version: 1,
  question: 'Which clone variants keep the pack look?',
  options: [
    {
      id: 'tower-orig',
      label: 'Tower',
      media: still('tower-orig'),
      meta: meta('pack original', { model: undefined, cost_usd: null, ai_generated: false }),
      layout: { row: 'Tower', stage: 'original' },
    },
    {
      id: 'tower-tall',
      label: 'Tall tower',
      media: still('tower-tall'),
      meta: meta('3D model render', { model: 'blender', cost_usd: null }),
      layout: { row: 'Tower', stage: 'candidate' },
    },
    {
      id: 'tower-short',
      label: 'Short tower',
      media: still('tower-short'),
      meta: meta('3D model render', { model: 'blender', cost_usd: null }),
      layout: { row: 'Tower', stage: 'candidate' },
    },
    {
      id: 'knight-2d',
      label: 'Knight pixel',
      media: still('knight-2d'),
      meta: meta('3D→2D sprite', { model: undefined, cost_usd: null }),
      layout: { row: 'Knight', stage: '2d' },
    },
    {
      id: 'knight-orig',
      label: 'Knight',
      media: still('knight-orig'),
      meta: meta('pack original', { model: undefined, cost_usd: null, ai_generated: false }),
      layout: { row: 'Knight', stage: 'original' },
    },
    {
      id: 'knight-3d',
      label: 'Knight 3D',
      media: still('knight-3d'),
      meta: meta('3D model render', { model: 'trellis' }),
      layout: { row: 'Knight', stage: '3d' },
    },
  ],
  blocking: false,
  pick: 'many',
  opened_at: '2026-11-22T09:10:00.000Z',
});

// The PC core daemon's Command: looping clips and a sound to judge.
export const pcCommand = () => ({
  source: 'core',
  daemon: 'pc',
  job_id: null,
  ticket: '88',
  title: 'Walk cycle',
  summary: 'Walk cycle',
  command_id: 'dec_0000000000000004',
  decision_id: 'dec_0000000000000004',
  version: 1,
  question: 'Which walk loop and footstep?',
  options: [
    {
      id: 'walk-a',
      label: 'Walk A',
      media: { url: 'http://localhost/qa-media/clip.mp4', kind: 'video', width: 100, height: 100 },
      meta: meta('in-game capture', { model: undefined, cost_usd: null, ai_generated: false }),
    },
    {
      id: 'step',
      label: 'Footstep',
      media: { url: 'http://localhost/qa-media/sound.mp3', kind: 'audio', width: 100, height: 100 },
    },
  ],
  recommend: 'walk-a',
  blocking: false,
  pick: 'many',
  opened_at: '2026-11-22T09:12:00.000Z',
});

// A prototype review: the play link, the clip, what works, what doesn't and what to weigh in on.
export const prototypeRound = () => ({
  id: 'r_proto',
  ticket: '215',
  question: 'Moon gate prototype',
  track: 'prototype-publish',
  buildId: 'b_proto',
  playUrl: `https://app.example.test/g/${gameId}?mode=edit&build=b_proto`,
  clipStatus: 'captured',
  works: ['The gate opens at full moon', 'Phone controls'],
  limitations: ['No sound yet'],
  decisionIds: ['gate-colour'],
  questions: [{ question: 'Which colour is the gate?', recommendation: 'Silver' }],
  media: [
    {
      kind: 'clip',
      url: '/qa-media/clip.mp4',
      meta: meta('in-game capture', { model: undefined, cost_usd: null, ai_generated: false }),
    },
  ],
});

type FixtureCommand = { ticket: string; decision_id: string };

export function parityTasks(creator: FixtureCommand[], core: (FixtureCommand & { daemon?: string })[], origin: string) {
  const game = creator.map((command) =>
    TaskItem.parse({
      identity: {
        source: 'game',
        daemon: 'fixture',
        repo: 'fixture/games',
        ticket: command.ticket,
        command_id: command.decision_id,
        game_id: gameId,
      },
      game_title: 'Moon Vault',
      command,
    }),
  );
  const coreTasks = core.map((command) =>
    TaskItem.parse({
      identity: {
        source: 'core',
        daemon: command.daemon === 'pc' ? 'pc' : 'core',
        repo: 'fixture/core',
        ticket: command.ticket,
        command_id: command.decision_id,
      },
      command,
    }),
  );
  const round = linkedRoundTask({
    gameId,
    title: 'Moon Vault',
    commandNumber: 5,
    origin,
    round: { id: 'r_proto', ticket: '215', question: 'Moon gate prototype', postedAt: '2026-11-22T09:15:00.000Z' },
  });
  return { tasks: [round, ...game, ...coreTasks], incomplete: false };
}
