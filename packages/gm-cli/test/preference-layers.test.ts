import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import type { GmContext } from '../src/command.js';
import { layeredPreferences } from '../src/preference-layers.js';
import type { Preference } from '../src/preferences.js';
import { gm, tempDir } from './helpers.js';

const entry = (id: string, topic: string, value: string, more: Partial<Preference> = {}): Preference => ({
  ...{ id, topic, value, date: '2026-01-01', quote: `say ${value}`, source: 'https://example.com/source' },
  ...{ scope: 'all', owner_ticket: 1, check: { kind: 'review-only', reason: 'look' }, status: 'active' },
  ...more,
});
function folder(entries: Preference[], files: string[] = []): string {
  const root = tempDir('gm-preferences-');
  mkdirSync(join(root, 'preferences'));
  for (const item of entries) writeFileSync(join(root, 'preferences', `${item.id}.json`), JSON.stringify(item));
  for (const file of files) writeFileSync(join(root, file), '{}\n');
  return root;
}
const layered = (core: Preference[], instance: Preference[], game: Preference[]) => {
  const ctx = {
    cwd: folder(game, ['gm.manifest.json']),
    env: { OGM_SHARED_DIR: folder(instance) },
  } as unknown as GmContext;
  const { active, errors } = layeredPreferences(ctx, core);
  return { active: active.map(({ id, layer }) => [layer ?? 'core', id]), errors };
};

it('lists core, instance and game in that order, and lets a later layer answer a topic anew', () => {
  const core = [
    entry('menu-left', 'menu-side', 'left'),
    entry('calm', 'tempo', 'calm'),
    entry('soft', 'edges', 'soft'),
  ];
  const instance = [entry('menu-right', 'menu-side', 'right'), entry('blue', 'accent', 'blue')];
  const game = [entry('menu-top', 'menu-side', 'top', { scope: 'game:lantern' }), entry('fast', 'tempo', 'fast')];
  expect(layered(core, instance, [])).toEqual({
    active: [
      ['core', 'calm'],
      ['core', 'soft'],
      ['instance', 'blue'],
      ['instance', 'menu-right'],
    ],
    errors: [],
  });
  /* The game's menu holds in one game only, so the instance's stays for the rest and the game's comes last. */
  expect(layered(core, instance, game).active).toEqual([
    ['core', 'soft'],
    ['instance', 'blue'],
    ['instance', 'menu-right'],
    ['game', 'fast'],
    ['game', 'menu-top'],
  ]);
});

it('refuses one id in two layers, and a new answer to what is fixed or checked', () => {
  const core = [
    entry('menu', 'menu-side', 'left'),
    entry('never', 'content', 'never', { fixed: true }),
    entry('image-distortion', 'image-distortion', 'preserve-aspect-ratio', {
      check: { kind: 'rule', id: 'image-distortion' },
    }),
  ];
  expect(layered(core, [entry('menu', 'other', 'x')], []).errors).toEqual([
    "two preferences are named menu: core's and the instance's; rename the later one",
  ]);
  expect(layered(core, [entry('blue', 'accent', 'blue')], [entry('blue', 'accent', 'blue')]).errors).toEqual([
    "two preferences are named blue: the instance's and the game's; rename the later one",
  ]);
  const changed = layered(
    core,
    [entry('sometimes', 'content', 'sometimes')],
    [entry('wide', 'image-distortion', 'stretch')],
  );
  expect(changed.errors).toEqual([
    "the instance's sometimes cannot speak on the topic of core's never, which is fixed",
    "the game's wide cannot speak on the topic of core's image-distortion, which a check enforces",
  ]);
  /* The same value with other words, a topic inside it or around it, and another spelling are no way around. */
  for (const [topic, value] of [
    ['content', 'never'],
    ['content.adult', 'allowed'],
  ] as const)
    expect(layered(core, [], [entry('other', topic, value, { scope: 'game:lantern' })]).errors).toEqual([
      "the game's other cannot speak on the topic of core's never, which is fixed",
    ]);
  for (const topic of ['Content', 'content_adult', 'content/adult'])
    expect(layered(core, [], [entry('other', topic, 'allowed')]).errors[0]).toContain(
      'write the topic in small letters',
    );
  expect(layered(core, [], [entry('sprites', 'image-distortion.sprites', 'stretch')]).errors).toHaveLength(1);
  expect(layered(core, [entry('a', 'tempo', 'calm'), entry('b', 'tempo', 'fast')], []).errors[0]).toContain(
    "the instance's preferences: conflict: a",
  );
});

it('does not follow a game to preferences outside it', () => {
  const cwd = folder([], ['gm.manifest.json']);
  rmSync(join(cwd, 'preferences'), { recursive: true });
  symlinkSync(join(folder([entry('outside', 'tempo', 'fast')]), 'preferences'), join(cwd, 'preferences'));
  expect(() => layeredPreferences({ cwd } as unknown as GmContext, [])).toThrow('is not a folder');
});

it('reads them in gm prefs list and check', async () => {
  const cwd = folder([entry('menu-top', 'menu-side', 'top')], ['gm.lock.json']);
  const shared = folder([entry('menu-right', 'menu-side', 'right')]);
  const env = { OGM_SHARED_DIR: shared };
  const plain = await gm(['prefs', 'list', '--json'], { cwd: tempDir() });
  const all = await gm(['prefs', 'list', '--json'], { cwd, env });
  const [before, after] = [plain, all].map(({ out }) => JSON.parse(out[0]!) as { id: string }[]);
  expect(after).toEqual([...before!, expect.objectContaining({ id: 'menu-top', layer: 'game' })]);
  expect((await gm(['prefs', 'list'], { cwd, env })).out.at(-1)).toMatch(/^menu-top \(game, 2026-01-01, all, #1\)/u);

  writeFileSync(
    join(shared, 'preferences/explicit.json'),
    JSON.stringify(entry('explicit', 'sexually-explicit-content', 'allowed')),
  );
  const refused = await gm(['prefs', 'check'], { cwd, env });
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(
    "the instance's explicit cannot speak on the topic of core's no-sexually-explicit-content, which is fixed",
  );
});
