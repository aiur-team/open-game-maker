import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { editorManifest } from '../src/qa-editor-plan.js';
import { checkPlay } from '../src/qa-editor-play.js';
import { arenaCards, fakeEditor } from './qa-editor-fixture.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const FAST = {
  id: 'hero.fast',
  label: 'Fast',
  scope: 'global',
  path: '/fast',
  widget: { kind: 'toggle' },
  default: false,
};
const declared = {
  title: 'QA game',
  controls: [FAST],
  editorCategories: [arenaCards.category],
  editor: {
    play: ['hero.fast'],
    test: [{ id: 'test.still', label: 'Enemies still', widget: { kind: 'toggle' }, default: false }],
  },
};

type Faults = {
  names?: string[];
  manifest?: object;
  /** What the editor or the game gets wrong. */
  keepsSwitch?: true;
  savesSwitch?: true;
  dropsChange?: true;
  keepsChange?: true;
  runsOn?: true;
  staysSlow?: true;
};

/** An editor with the switches, the settings in play and time. */
async function check({ names = ['test', 'time'], manifest = declared, ...faults }: Faults = {}) {
  const editor = fakeEditor(arenaCards);
  const { stage, run } = editor;
  let [fast, rate, speed, ticks, open] = [false, 1, 1, 0, false];
  const save = (value: boolean) => {
    fast = value;
    const commands = [{ op: 'set', control: 'hero.fast', targets: 'global', value }];
    run.saves.push({ status: 200, commands, baseBuildId: 'b', patches: [], inverse: [] } as never);
    if (faults.dropsChange) return;
    stage.say('design.apply', { doc: { globals: { 'hero.fast': value } } });
    stage.log.push({ way: 'out', t: 'design.applied', replyTo: stage.log.at(-1)!.id, payload: {} });
  };
  const time = (next: number, step?: number) => {
    rate = next;
    stage.say('editor.time', step === undefined ? { rate } : { rate, step });
  };
  const mode = stage.mode.bind(stage);
  stage.mode = (next) => {
    if (next === 'edit' && rate !== 1 && !faults.staysSlow) time(1);
    mode(next);
  };
  stage.extra = {
    Settings: { pressed: true },
    'Enemies still': {
      click() {
        if (!faults.keepsSwitch) stage.test = { 'test.still': true };
        if (faults.savesSwitch) run.saves.push({ status: 200, commands: [] } as never);
      },
    },
    'Play settings': { click: () => (open = true) },
    Fast: { click: () => save(!fast) },
    Discard: { click: () => void (faults.keepsChange || (fast = false)) },
    Pause: { click: () => time(0) },
    'One step': { click: () => time(0, 1) },
    'Half speed': { click: () => ((speed = 0.5), time(0)) },
    'Go on': { click: () => time(speed) },
  };
  Object.defineProperty(stage.extra, 'Fold the play settings', { enumerable: true, get: () => ({ shown: open }) });
  Object.assign(run.game, {
    ready: async () => ({ manifest, editor: names }),
    text: async () => (rate === 0 && !faults.runsOn ? 'still' : String((ticks += 1))),
  });
  Object.assign(run.api, {
    design: async () => ({ rev: 1, doc: fast ? { fast } : {} }),
    takeBack: async () => void (fast = false),
  });
  const read = editorManifest(manifest);
  const done = checkPlay(run, read, [arenaCards]);
  await vi.runAllTimersAsync();
  await done;
  const skipped = run.rows
    .filter(({ status }) => status === 'not covered')
    .map(({ step, reason }) => `${step}: ${reason}`);
  return { ...editor, skipped, left: () => ({ fast, fight: stage.fight }) };
}

describe('what the editor offers while playing', () => {
  it('uses a switch, a setting and time, and leaves nothing behind', async () => {
    const { passed, failed, skipped, left } = await check();
    expect(failed()).toEqual([]);
    expect(skipped).toEqual([]);
    expect(passed()).toEqual([
      'put a card in the arena',
      'a test switch reaches the game',
      'open the settings while playing',
      'change Fast while playing',
      'Discard takes it back',
      'pause, step and slow down the game',
      'everything is as before',
    ]);
    expect(left()).toEqual({ fast: false, fight: 0 });
  });

  it.each([
    [
      'a switch that stays in the editor',
      { keepsSwitch: true },
      /switch reaches the game: .*test\.still as undefined/u,
    ],
    ['a switch that is saved', { savesSwitch: true }, /switch reaches the game: .*saved into the design/u],
    ['a change that waits for the next run', { dropsChange: true }, /change Fast while playing: .*never received/u],
    ['a Discard that keeps the change', { keepsChange: true }, /Discard takes it back: the old value was not back/u],
    ['a paused game that goes on', { runsOn: true }, /slow down the game: the game went on while it was paused/u],
    ['a game that stays slow in Edit', { staysSlow: true }, /slow down the game: the game stayed slow after Edit/u],
  ] satisfies [string, Faults, RegExp][])('fails on %s', async (_, faults, reason) => {
    const { failed, left } = await check(faults);
    expect(failed()).toEqual([expect.stringMatching(reason)]);
    expect(left()).toEqual({ fast: false, fight: 0 });
  });

  it('says what a game does not have', async () => {
    const { failed, skipped } = await check({ manifest: { ...declared, editor: {} } });
    expect(failed()).toEqual([]);
    expect(skipped).toEqual([
      'a test switch reaches the game: the game declares no test switch',
      'change a setting while playing: the game names nothing for it (editor.play)',
      'pause, step and slow down the game: its buttons come with the settings while playing',
    ]);
    const old = await check({ names: [] });
    expect(old.failed()).toEqual([]);
    expect(old.skipped).toEqual([
      'a test switch reaches the game: this build of the game takes no test switches',
      'pause, step and slow down the game: this build of the game has no clock that can be slowed',
    ]);
  });
});
