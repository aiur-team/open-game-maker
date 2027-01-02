import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ControlDecl, DesignDoc, EditorCategory, EditorCommand } from '@ogm/contracts/browser';

import { createIntentFrom } from '../transactions';
import Properties from '../slots/properties';
import { declare, open as openList } from '../settings/settings.testing';
import { categories, cleanUp, openTools, settle, type OpenEditor } from '../tools/tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../components/asset-browser/use-allowlist', () => ({ useAllowlist: () => ({ data: undefined }) }));

afterEach(cleanUp);

const [RED, BLUE] = ['#d03030', '#2f6bff'];
const kinds = [
  { id: 'brute', label: 'Brute', group: 'enemy' },
  { id: 'scout', label: 'Scout', group: 'enemy' },
  { id: 'hero', label: 'Hero', group: 'player', assets: ['t3:game/knight'] },
];
const looks = declare('look.things', 'Colours', { kind: 'looks', kinds }, {});

const colours = () => screen.queryByRole('group', { name: 'Colour' });
const pressed = (row: HTMLElement) =>
  within(row)
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.getAttribute('aria-label'));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('the colour of a kind of figure', () => {
  /** Brutes in the arena of a game with these settings, and the first of them selected. */
  async function arena(count: number, controls: ControlDecl[] = [looks]) {
    const places = [0.3, 0.5, 0.7].slice(0, count).map((x, index) => [`b${index}`, [x, 0.5]] as const);
    const onCommands = (make: (doc: DesignDoc) => readonly EditorCommand[], label: string) => {
      const { doc, submit } = editor.session();
      void submit(createIntentFrom(doc, make, label));
    };
    const editor: OpenEditor = await openTools({
      ...{ size: 'desktop', placed: Object.fromEntries(places), properties: Properties, onCommands },
      manifest: { controls } as never,
    });
    await act(async () => editor.session().setSelection(['b0']));
    return { ...editor, look: () => editor.session().doc.globals['look.things'] };
  }

  it('is for all of them, and one step for Undo', async () => {
    const editor = await arena(3);
    expect(colours(), 'one of three has no colour of its own here').toBeNull();
    press('All 3');
    expect(pressed(colours()!)).toEqual([]);
    /* As the API answers the first colour: back is the game's own value. */
    const back = { op: 'reset', control: 'look.things', targets: 'global' };
    editor.posted.mockImplementation(
      async ({ baseRev }) => ({ ok: true, rev: baseRev + 1, inverseCommands: [back] }) as never,
    );
    press('Blue');
    await settle();
    expect(editor.look()).toEqual({ 'kind:brute': { tint: BLUE } });
    expect(pressed(colours()!)).toEqual(['Blue']);
    press('Blue');
    await settle();
    expect(editor.posted, 'the same colour again is no step').toHaveBeenCalledTimes(1);
    await editor.press('Undo');
    await settle();
    expect(editor.look() ?? {}).toEqual({});
    expect(pressed(colours()!)).toEqual([]);
  });

  it('shows what the chat gave it, and takes that off this kind alone', async () => {
    const editor = await arena(1);
    const chat = async (value: object) => {
      const set = { op: 'set', control: 'look.things', targets: 'global', value } as const;
      await act(async () =>
        editor.session().submit(createIntentFrom(editor.session().doc, () => [set], 'Changed Colours')),
      );
    };
    expect(screen.queryByRole('button', { name: 'Reset Colour' })).toBeNull();
    await chat({ 'group:enemy': { tint: '#123456' } });
    expect(pressed(colours()!), 'also one that is not offered here').toEqual(['#123456']);
    press('Reset Colour');
    await settle();
    expect(editor.look()).toEqual({ 'kind:scout': { tint: '#123456' } });
    expect(pressed(colours()!)).toEqual([]);
    expect(within(colours()!).queryByRole('button', { name: '#123456' })).toBeNull();
  });

  it('is found by the asset a thing is drawn from', async () => {
    const editor = await arena(1);
    act(() => void editor.arena().edit((layout) => layout.map((entry) => ({ ...entry, asset: 't3:game/knight' }))));
    press('Gold');
    await settle();
    expect(editor.look()).toEqual({ 'kind:hero': { tint: '#e0b030' } });
  });

  it('has no row where the game declares no colours, or none for this kind', async () => {
    await arena(1, []);
    expect(colours()).toBeNull();
    cleanUp();
    await arena(1, [{ ...looks, widget: { kind: 'looks', kinds: kinds.slice(1) } } as ControlDecl]);
    expect(colours()).toBeNull();
  });
});

describe('the colours in the gear of a category', () => {
  const canvas = (value: object, more: Partial<EditorCategory> = { canvas: 'level' }) => {
    const editor = openList(
      [looks],
      { 'look.things': value },
      {
        categories: [{ ...categories[1]!, settings: { controls: [] }, ...more }],
      },
    );
    return { ...editor, look: () => editor.sessionStore.getState().doc.globals['look.things'] };
  };
  const rows = () => screen.queryAllByRole('button', { name: /^Reset / }).map((row) => row.getAttribute('aria-label'));

  it('are those that were changed, a whole group in one row, each with its reset', () => {
    const { look } = canvas({ 'group:enemy': { tint: BLUE }, 'kind:hero': { tint: RED } });
    expect(rows()).toEqual(['Reset All enemies', 'Reset Hero']);
    expect(pressed(screen.getByRole('group', { name: 'Hero' }))).toEqual(['Red']);
    press('Reset All enemies');
    expect(rows()).toEqual(['Reset Hero']);
    press('Reset Hero');
    expect(rows()).toEqual([]);
    expect(look()).toEqual({});
  });

  it('are one row for each kind where a group has several', () => {
    canvas({ 'group:enemy': { tint: BLUE }, 'kind:brute': { tint: RED } });
    expect(rows()).toEqual(['Reset Brute', 'Reset Scout']);
  });

  it('go back to what players have with Revert', () => {
    const onPanelRevert = vi.fn();
    openList(
      [looks],
      { 'look.things': { 'kind:hero': { tint: RED } } },
      {
        categories: [{ ...categories[1]!, settings: { controls: [] } }],
        onPanelRevert,
      },
    );
    press('Revert');
    expect(onPanelRevert.mock.lastCall![0]).toMatchObject([{ context: { control: { id: 'look.things' } } }]);
  });

  it('are not with the sound', () => {
    canvas({ 'kind:hero': { tint: RED } }, { canvas: undefined });
    expect(rows()).toEqual([]);
  });
});
