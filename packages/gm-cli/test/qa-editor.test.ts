import { describe, expect, it } from 'vitest';

import { boardDifferences } from '../src/qa-editor-boards.js';
import { gameArena, gameMode, missingChange, notRestored, type GameMessage } from '../src/qa-editor-game.js';
import { editorWriteGuard } from '../src/qa-editor-guard.js';
import {
  boardFor,
  boardNeedsSlots,
  compareChips,
  countRows,
  declaredChips,
  dragTarget,
  editorManifest,
  editorPlaces,
  editorReport,
  EDITOR_SIZES,
  type EditorRow,
} from '../src/qa-editor-plan.js';
import { dropDraft, landed, NotCovered, picture, plainReason } from '../src/qa-editor-run.js';
import { scenePieces, takesScenes } from '../src/qa-editor-scene.js';
import { operable } from '../src/qa-editor-walk.js';

const track = { kind: 'asset', assetKind: 'music', list: true };
const manifest = {
  title: 'The Goblin Cellar',
  controls: [
    { id: 'music.floors', label: 'Floors', scope: 'global', path: '/music', widget: track, default: [] },
    { id: 'hero.speed', label: 'Speed', scope: 'global', path: '/speed', widget: { kind: 'toggle' }, default: false },
  ],
  editorCategories: [
    {
      id: 'map',
      label: 'Map',
      icon: 'map-folded',
      canvas: 'level',
      subcategories: [
        {
          id: 'dressing',
          label: 'Set dressing',
          kind: 'group',
          subcategories: [{ id: 'cave', label: 'Cave', kind: 'assets', items: [{ id: 'rock', label: 'Rock' }] }],
        },
      ],
    },
    {
      id: 'sound',
      label: 'Sound',
      icon: 'music-note',
      subcategories: [{ id: 'music', label: 'Music', kind: 'controls', controls: ['music.floors'] }],
      settings: { controls: ['hero.speed'], actions: [{ id: 'save.clear', label: 'Clear save' }] },
    },
  ],
};
const { categories, controls, title } = editorManifest(manifest);
const places = editorPlaces(categories, controls);

describe('what the check walks', () => {
  it('finds every chip, group and gear the game declares', () => {
    expect(places.map(({ label, kind, chips, actions }) => [label, kind, chips, actions])).toEqual([
      ['Map > Set dressing > Cave', 'assets', ['Set dressing', 'Cave'], []],
      ['Map > Settings', 'gear', [], []],
      ['Sound > Music', 'sound', ['Music'], []],
      ['Sound > Settings', 'gear', [], ['Clear save']],
    ]);
  });

  it('drags a slider to another value from anywhere on it', () => {
    for (const current of [0, 3, 7, 10]) {
      const at = dragTarget(0, 10, current);
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at).toBeLessThanOrEqual(1);
      expect(Math.abs(at * 10 - current)).toBeGreaterThan(2);
    }
  });

  it('finds the board of a first chip and of a gear by size, and none for other screens', () => {
    const boards = [
      { file: 'sound', title: 'Goblin Cellar · Sound', w: 390, h: 844 },
      { file: 'sound-wide', title: 'Goblin Cellar · Sound, desktop', w: 1440, h: 900 },
      { file: 'gear', title: 'Settings · Map, no scene open', w: 390, h: 844 },
    ];
    const [phone, sideways, , desktop] = EDITOR_SIZES;
    const file = (index: number, size: (typeof EDITOR_SIZES)[number], game = title) =>
      boardFor(boards, game, places[index]!, size)?.file;
    expect(file(2, phone)).toBe('sound');
    expect(file(2, desktop)).toBe('sound-wide');
    expect(file(2, sideways)).toBeUndefined();
    expect(file(2, phone, 'Blobs')).toBeUndefined();
    expect(file(1, phone)).toBe('gear');
    expect(file(3, phone)).toBeUndefined();
  });
});

const set = { op: 'set', control: 'hero.speed', targets: 'global' as const, value: 5 };
const apply = (id: string, speed: number): GameMessage => ({
  way: 'in',
  id,
  t: 'design.apply',
  payload: { doc: { globals: { 'hero.speed': speed } } },
});
const reply = (replyTo: string, t: string, payload: unknown = {}): GameMessage => ({ way: 'out', t, replyTo, payload });

describe('what the running game has', () => {
  it('has a change only once the game itself took it', () => {
    expect(missingChange([], set)).toContain('never received a design');
    expect(missingChange([apply('1', 5)], set)).toContain('never said that it took it');
    expect(missingChange([apply('1', 5), reply('1', 'design.applied')], set)).toBeUndefined();
    expect(missingChange([apply('1', 2), reply('1', 'design.applied')], set)).toBe('the game has [2], not 5');
    const refused = [apply('1', 5), reply('1', 'error', { message: 'too fast' })];
    expect(missingChange(refused, set)).toBe('the game refused the change: too fast');
  });

  it('goes by the design the game took last', () => {
    const log = [apply('1', 5), reply('1', 'design.applied'), apply('2', 2), reply('2', 'design.applied')];
    expect(missingChange(log, set)).toBe('the game has [2], not 5');
    expect(notRestored(log, set, { globals: { 'hero.speed': 2 } }, 1)).toBeUndefined();
    /* Nothing was saved for it before, so the game must be back at the control's default. */
    expect(notRestored(log, set, { globals: {} }, 2)).toBeUndefined();
    expect(notRestored(log, set, { globals: {} }, 1)).toBe('the game still has [2]');
  });

  it('is in the mode it was told last', () => {
    const mode = (name: string): GameMessage => ({ way: 'in', id: name, t: 'mode.set', payload: { mode: name } });
    expect(gameMode([mode('edit'), mode('play')])).toBe('play');
    expect(gameMode([mode('edit'), { way: 'in', id: '9', t: 'mode:play', payload: {} }])).toBeUndefined();
  });

  it('reports a fight the game refused', () => {
    const fight: GameMessage = { way: 'in', id: '1', t: 'editor.arena', payload: { phase: 'play', layout: [] } };
    expect(gameArena([fight]).arena?.phase).toBe('play');
    expect(gameArena([fight, reply('1', 'error', { message: 'no such enemy' })])).toEqual({ refused: 'no such enemy' });
  });
});

describe('what may leave the check', () => {
  const app = 'https://app.test';
  const ask = (guard: ReturnType<typeof editorWriteGuard>, method: string, path: string, body: unknown = {}) =>
    guard.allow(method, new URL(path, app), body);

  it('lets design changes, scenes and ratings of the test game through', () => {
    const guard = editorWriteGuard(app, 'game');
    expect(ask(guard, 'GET', '/api/v1/jobs')).toBe(true);
    expect(ask(guard, 'POST', '/api/v1/games/game/branches/main/transactions')).toBe(true);
    expect(ask(guard, 'POST', '/api/v1/games/game/editor/scenes')).toBe(true);
    expect(ask(guard, 'POST', '/api/v1/games/game/assets/allowlist/dislikes')).toBe(true);
    expect(ask(guard, 'POST', '/api/v1/games/other/branches/main/transactions')).toBe(false);
    expect([...guard.unknown]).toEqual(['POST /api/v1/games/other/branches/main/transactions']);
  });

  it('stops everything that costs or publishes, and names it', () => {
    const guard = editorWriteGuard(app, 'game', 'hello');
    for (const path of ['/api/v1/jobs', '/api/v1/games/game/releases', '/api/v1/games/game/publish'])
      expect(ask(guard, 'POST', path)).toBe(false);
    expect(guard.costly.size).toBe(3);
  });

  it('sends one chat message, only after it was asked to', () => {
    const guard = editorWriteGuard(app, 'game', 'hello');
    const send = (message: string) => ask(guard, 'POST', `${guard.chat.path}?branch=main`, { message });
    expect(send('hello')).toBe(false);
    guard.chat.arm();
    expect(send('make a dragon')).toBe(false);
    expect(send('hello')).toBe(true);
    expect(send('hello')).toBe(false);
  });
});

describe('what the check reports', () => {
  const row = (status: EditorRow['status'], step: string): EditorRow => ({
    size: 'phone',
    place: 'Sound',
    step,
    status,
    ...(status === 'passed' ? {} : { reason: 'why' }),
  });

  it('never counts a step that was not covered as passed', () => {
    const rows = [row('passed', 'open'), row('not covered', 'pick'), row('failed', 'save')];
    expect(countRows(rows)).toEqual({ passed: 1, failed: 1, notCovered: 1 });
    const report = editorReport('Cellar', rows);
    expect(report).toContain('1 passed, 1 failed, 1 not covered.');
    expect(report.indexOf('- phone, Sound: save. why')).toBeLessThan(report.indexOf('- phone, Sound: pick. why'));
  });

  it('measures only parts and edges a board decides', () => {
    const box = { x: 12, y: 200, w: 366, h: 560 };
    expect(boardDifferences({ drawer: box }, { drawer: { ...box, y: 400, h: 360 } })).toEqual({ off: [], absent: [] });
    expect(boardDifferences({ drawer: box }, { drawer: { ...box, x: 40 } }).off).toEqual([
      'drawer: left is +28 px',
      'drawer: right is +28 px',
    ]);
    expect(boardDifferences({ drawer: box, tools: box }, {})).toEqual({
      off: ['drawer is missing'],
      absent: ['tools'],
    });
  });

  it('blames the editor for a chip it hides and the game for one it never declared', () => {
    const board = ['Monsters', 'Items'];
    expect(compareChips(['Monsters'], ['Monsters'], board)).toEqual({
      fault: undefined,
      gap: expect.stringMatching(/Items yet .*open-games#2089/u),
    });
    expect(compareChips(['Monsters'], board, board)).toEqual({
      fault: 'it has Monsters; the game declares Monsters, Items',
      gap: undefined,
    });
  });

  it('knows the chips next to a place, in a group too', () => {
    expect(places.map(declaredChips)).toEqual([['Cave'], ['Set dressing'], ['Music'], ['Music']]);
  });

  it('holds no game without music slots against a Sound board', () => {
    const [music] = places.filter(({ label }) => label === 'Sound > Music');
    expect(boardNeedsSlots(music!)).toBe(false);
    expect(boardNeedsSlots({ ...music!, kind: 'controls' })).toBe(true);
    expect(boardNeedsSlots({ ...places[0]!, kind: 'controls' })).toBe(false);
  });

  it('counts only saves the server kept', () => {
    const save = (status?: number) => ({ status, baseBuildId: 'b', commands: [], patches: [], inverse: [] });
    expect(landed([save(200), save(409), save(0), save(), save(201)], 1)).toHaveLength(1);
  });

  it('asks again for a picture the browser refused, and blames no editor when it never comes', async () => {
    const page = (refusals: number) => ({
      waitForTimeout: async () => undefined,
      screenshot: async () => {
        if ((refusals -= 1) >= 0) throw new Error('Unable to capture screenshot');
        return Buffer.from('png');
      },
    });
    await expect(picture(page(2))).resolves.toBeInstanceOf(Buffer);
    await expect(picture(page(9))).rejects.toBeInstanceOf(NotCovered);
  });

  it('says what a press waited for', () => {
    const error = new Error(
      "locator.click: Timeout 10000ms exceeded.\nCall log:\n  - waiting for getByRole('button')\n",
    );
    expect(plainReason(error)).toBe("could not use getByRole('button'): it did not show up in time");
    const found = new Error(`${error.message}\n    - locator resolved to <button>Play</button>`);
    expect(plainReason(found)).toContain('it is there, but the page did not react in time');
    expect(plainReason(new Error('the save was refused'))).toBe('the save was refused');
  });
});

describe('cards on a map scene', () => {
  it('counts the pieces of a map scene, on its cells and as things', () => {
    const doc = {
      layers: { floor: { tiles: { '1,1': { asset: 'floor' }, '1,2': { asset: 'floor' } } }, objects: {} },
      objects: { a: { asset: 'rock' } },
    };
    expect(scenePieces(doc)).toEqual({ floor: 2, rock: 1 });
    expect(scenePieces(undefined)).toEqual({});
  });

  it('puts cards on a map scene where the category shows one', () => {
    const [cave] = places;
    const on = (canvas: 'arena' | 'level' | 'scene', scenes: boolean) => ({
      ...cave!,
      category: {
        ...cave!.category,
        canvas,
        subcategories: scenes ? [{ id: 's', label: 'Scenes', kind: 'scenes' as const }] : cave!.category.subcategories,
      },
    });
    expect([on('scene', false), on('level', true), on('level', false), on('arena', true)].map(takesScenes)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('deletes its own scene once, and none when it made none', async () => {
    const calls: unknown[] = [];
    const run = {
      draft: { scene: 'scene-4' } as { scene?: string },
      api: { call: async (...a: unknown[]) => calls.push(a) },
    };
    await dropDraft(run as never);
    await dropDraft(run as never);
    expect(calls).toEqual([['PATCH', '/editor/scenes/scene-4', { deleted: true }]]);
  });
});

it('works a basic control before an advanced one, which a long list hides at first', () => {
  const control = (id: string, kind: string, tier?: string) => ({ id, tier, widget: { kind } }) as never;
  const controls = [control('still', 'toggle', 'advanced'), control('speed', 'slider'), control('hue', 'color')];
  expect(operable(controls).map(({ id }) => id)).toEqual(['speed', 'still']);
});
