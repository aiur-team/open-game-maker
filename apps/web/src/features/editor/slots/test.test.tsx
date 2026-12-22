import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorCategory } from '@ogm/contracts/browser';

import type { ArenaControls } from '../arena';
import { asset, stubAssets } from '../place/place.testing';
import { renderEditor } from '../shell/shell.testing';
import TestPanel from './test';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

beforeEach(() => {
  localStorage.clear();
  stubAssets();
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const duels: EditorCategory = {
  id: 'arena',
  label: 'Arena',
  icon: 'swords-crossed',
  subcategories: [
    {
      id: 'enemies',
      label: 'Enemies',
      kind: 'test',
      items: [
        { id: 'slime', label: 'Slime' },
        { id: 'goblin', label: 'Goblin', asset: 't3:loki/model/goblin', data: { health: 18, song: 'war' } },
      ],
      fields: [
        { id: 'health', label: 'Health', kind: 'slider', min: 1, max: 200, default: 12 },
        { id: 'count', label: 'How many', kind: 'slider', min: 1, max: 5, default: 3 },
      ],
    },
    { id: 'bosses', label: 'Bosses', kind: 'test', items: [{ id: 'king', label: 'King' }] },
  ],
};

type EditorOptions = Omit<NonNullable<Parameters<typeof renderEditor>[0]>, 'arena'>;
function renderPanel({ arena, ...options }: EditorOptions & { arena?: Partial<ArenaControls> } = {}) {
  const controls = { available: true, pending: 0, test: vi.fn(), reset: vi.fn(), close: vi.fn(), ...arena };
  const editor = renderEditor({
    categories: [duels],
    slots: { test: TestPanel },
    arena: controls as never,
    ...options,
  });
  return { ...editor, arena: controls };
}
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const slider = (name: string) => screen.getByRole('slider', { name });
const slide = (name: string, value: number) => fireEvent.change(slider(name), { target: { value: String(value) } });
const placement = (id: string, data: object) => [{ id, enemy: id, position: [0, 0, 0], data }];

describe('testing a card', () => {
  it('sends the picked card with its stats and its other data', () => {
    const { arena } = renderPanel();
    expect(button('Slime')).toHaveAttribute('aria-pressed', 'true');
    press('Goblin');
    expect(button('Slime')).toHaveAttribute('aria-pressed', 'false');
    expect(slider('Health')).toHaveValue('18');
    slide('Health', 40);
    slide('How many', 2);
    press('Test');
    expect(arena.test).toHaveBeenCalledExactlyOnceWith(placement('goblin', { health: 40, count: 2, song: 'war' }));
  });

  it('puts the picked card’s stats back on Reset, and only its own', () => {
    const { arena } = renderPanel();
    slide('Health', 90);
    press('Goblin');
    slide('Health', 40);
    press('Reset');
    expect(slider('Health')).toHaveValue('18');
    expect(arena.reset).not.toHaveBeenCalled();
    press('Test');
    expect(arena.test).toHaveBeenLastCalledWith(placement('goblin', { health: 18, count: 3, song: 'war' }));
    press('Slime');
    expect(slider('Health')).toHaveValue('90');
  });

  it('keeps the pick and its stats while the game runs and behind another chip', () => {
    const { shell, update } = renderPanel();
    press('Goblin');
    slide('Health', 40);
    update({ bar: { ...shell.bar, playing: true } });
    expect(screen.queryByRole('button', { name: 'Goblin' })).toBeNull();
    update();
    expect(button('Goblin')).toHaveAttribute('aria-pressed', 'true');
    expect(slider('Health')).toHaveValue('40');
    press('Bosses');
    expect(button('King')).toHaveAttribute('aria-pressed', 'true');
    press('Enemies');
    expect(slider('Health')).toHaveValue('40');
  });

  it('goes across Reset and Test with Left and Right, past the nearer slider above them', () => {
    renderPanel();
    const across = (from: string, key: string) => {
      button(from).focus();
      return fireEvent.keyDown(button(from), { key });
    };
    /* A handled key is cancelled, so the app's own focus search leaves it alone. */
    expect(across('Test', 'ArrowLeft')).toBe(false);
    expect(button('Reset')).toHaveFocus();
    expect(across('Reset', 'ArrowRight')).toBe(false);
    expect(button('Test')).toHaveFocus();
    expect(across('Test', 'ArrowRight')).toBe(true);
    expect(across('Test', 'ArrowUp')).toBe(true);
    expect(button('Test')).toHaveFocus();
  });

  it('has no Reset for a card without stats', () => {
    const { arena } = renderPanel();
    press('Bosses');
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    press('Test');
    expect(arena.test).toHaveBeenCalledExactlyOnceWith(placement('king', {}));
  });
});

it('gives a card its own catalogue pick back when the creator takes theirs away', async () => {
  const sound = (id: string, title: string) => ({
    id,
    asset: {
      id,
      title,
      kind: 'sfx',
      pack: { title: 'Pack' },
      license: 'CC0',
      previews: { source: `/api/catalog/${id}` },
    },
  });
  /* The picker previews what it lists; there is nothing to hear here. */
  vi.stubGlobal(
    'AudioContext',
    class {
      close = async () => {};
    },
  );
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('/api/catalog/')
      ? new Response(null, { status: 404 })
      : Response.json({ assets: [sound('slash', 'Slash'), sound('roar', 'Roar')] }),
  );
  const attack = { id: 'slash' };
  const category: EditorCategory = {
    ...duels,
    subcategories: [
      {
        id: 'bosses',
        label: 'Bosses',
        kind: 'test',
        items: [{ id: 'king', label: 'King', data: { attack } }],
        fields: [{ id: 'attack', label: 'Attack', kind: 'asset', assetKind: 'sfx' }],
      },
    ],
  };
  const { arena } = renderPanel({ categories: [category] });
  const inPicker = async (opener: string, ...names: (string | RegExp)[]) => {
    fireEvent.click(await screen.findByRole('button', { name: opener }));
    const picker = within(await screen.findByRole('group', { name: 'Attack' }));
    for (const name of names) {
      fireEvent.click(picker.getByRole('button', { name }));
      await act(async () => {});
    }
  };
  await inPicker('Attack: Slash', /Roar/, 'Swap to Roar');
  await inPicker('Attack: Roar', 'Undo');
  expect(button('Attack: Slash')).toBeVisible();
  press('Test');
  expect(arena.test).toHaveBeenCalledExactlyOnceWith(placement('king', { attack }));
});

describe('the running game', () => {
  it.each<[string, Partial<ArenaControls>]>([
    ['in a room', { available: false }],
    ['while it is busy', { pending: 1 }],
    ['while it needs a retry', { recoveryRequired: true }],
  ])('gets no test %s', (_, arena) => {
    renderPanel({ arena });
    expect(button('Test')).toBeDisabled();
    expect(button('Goblin')).toBeEnabled();
  });

  it('gets no test from a read-only editor', () => {
    renderPanel({ session: { readOnly: true } });
    for (const control of [button('Goblin'), slider('Health'), button('Reset'), button('Test')])
      expect(control).toBeDisabled();
  });

  it('is reset too when a test of it is open, which is how a failed reset is tried again', () => {
    const { arena } = renderPanel({ arena: { active: true, error: 'Could not reset the arena. Try again.' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not reset the arena. Try again.');
    press('Reset');
    expect(arena.reset).toHaveBeenCalledOnce();
  });

  it('hands its focus to Test after a reset from the pad', () => {
    const game = document.body.appendChild(document.createElement('iframe'));
    game.focus();
    renderPanel({ arena: { active: true } });
    expect(button('Test')).toHaveFocus();
  });
});

it('draws a card’s picture, and line art where there is none or it does not load', async () => {
  const [mine, original] = ['t3:loki/model/goblin', 't1:pack/goblin@1'];
  stubAssets({ assets: [asset(original, 'goblin')], originals: { [mine]: [original] } });
  renderPanel();
  const picture = () => button('Goblin').querySelector('img');
  await waitFor(() => expect(picture()?.src).toContain('/api/catalog/media/goblin.webp'));
  expect(button('Goblin').querySelector('svg')).toBeNull();
  expect(button('Slime').querySelector('svg')).not.toBeNull();
  fireEvent.error(picture()!);
  expect(button('Goblin').querySelector('svg')).not.toBeNull();
});
