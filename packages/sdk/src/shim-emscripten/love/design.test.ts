import type { HostApi } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createCounterGame } from '../../test/fixtures/counter-game.js';
import { createLoveEditor, luaTable } from './design.js';

it('writes numbers, booleans, lists and records', () => {
  expect(luaTable({ 'a.b': -1.5, on: false, list: [1, ['x']], gone: undefined, none: null, empty: {} })).toBe(
    '{["a.b"]=-1.5,["on"]=false,["list"]={1,{"x"}},["empty"]={}}',
  );
  expect(luaTable(1e21)).toBe('1e+21');
});

it.each([
  ['quotes', 'He said "hi"', '"He said \\"hi\\""'],
  ['backslashes', 'a\\b\\', '"a\\\\b\\\\"'],
  ['new lines', 'a\nb\r', '"a\\nb\\r"'],
  ['a long bracket', ']] os.exit()', '"]] os.exit()"'],
  ['NUL before digits', '\x00123', '"\\000123"'],
  ['a lone surrogate before a quote', '\ud800"', '"\ufffd\\""'],
  ['a whole surrogate pair', '🎮', '"🎮"'],
])('keeps %s as text', (_name, text, written) => {
  expect(luaTable(text)).toBe(written);
  expect(luaTable({ [text]: 1 })).toBe(`{[${written}]=1}`);
});

it.each([NaN, Infinity, -Infinity, [undefined], () => 1, null])('throws on %s', (value) => {
  expect(() => luaTable(value)).toThrow('A LÖVE design cannot hold');
});

const schema = z.object({ globals: z.record(z.string(), z.unknown()).default({}) }).prefault({});
const controls = [
  { id: 'player.speed', path: '/globals/speed', scope: 'global' as const, default: 2 },
  { id: 'title.text', path: '/globals/title', scope: 'global' as const, default: 'Title' },
  { id: 'enemy.color', path: '/color', scope: 'prefab' as const, default: 'red' },
].map((control) => ({ ...control, label: control.id, widget: { kind: 'text' as const, maxLength: 200 } }));

async function mounted() {
  const love = createLoveEditor(createCounterGame().module.manifest, { schema, controls });
  const instance = await love.editor.mount({} as HostApi, { globals: { speed: 3 } });
  const engine = { ogmSend: vi.fn() };
  return { love, instance, engine };
}
const message = (speed: number, changed: string) =>
  `{["design"]={["player.speed"]=${speed},["title.text"]="Title"},["changed"]={${changed}}}`;

it('sends the values it holds when the engine is ready, then each change with its id', async () => {
  const { love, instance, engine } = await mounted();
  expect(instance.applyDesign({ globals: { speed: 4 } }, [])).toBe('live');
  instance.editorAction!('player.jump');
  expect(engine.ogmSend).not.toHaveBeenCalled();
  love.ready(engine);
  expect(engine.ogmSend.mock.calls).toEqual([
    ['design', message(4, '')],
    ['action', 'player.jump'],
  ]);
  engine.ogmSend.mockClear();
  expect(instance.applyDesign({ globals: {} }, [])).toBe('live');
  instance.applyDesign({ globals: {} }, []);
  expect(engine.ogmSend.mock.calls).toEqual([['design', message(2, '"player.speed"')]]);
});

it('does not hold serialize or restore, and sends nothing once disposed', async () => {
  const { love, instance, engine } = await mounted();
  love.ready(engine);
  engine.ogmSend.mockClear();
  expect(instance).not.toHaveProperty('serialize');
  expect(instance).not.toHaveProperty('restore');
  instance.dispose();
  instance.applyDesign({ globals: { speed: 9 } }, []);
  expect(engine.ogmSend).not.toHaveBeenCalled();
});
