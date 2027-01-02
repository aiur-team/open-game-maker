import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { use, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AssetBrowser } from '../../../components/asset-browser/AssetBrowser';
import { AssetBrowserCarryContext } from '../../../components/glass/asset-browser/carry';
import type { EditorSize } from '../shell/size';
import { Tools } from '../tools/Tools';
import { pointer } from '../tools/tools.testing';
import { AssetCards } from './AssetCards';
import { Catalogue } from './Catalogue';
import { useCatalogueOpen } from './catalogue-open';
import { PlaceLayer } from './PlaceLayer';
import { arenaCategories, asset, openEditor, stubAssets } from './place.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
const ghost = { id: 't1:dungeon/ghost@1', name: 'Ghost' };
const browser = vi.hoisted(() => ({ props: undefined as unknown }));
/* The browser with one asset in it. */
vi.mock('../../../components/asset-browser/AssetBrowser', () => ({
  AssetBrowser: function Browser(props: ComponentProps<typeof AssetBrowser>) {
    browser.props ??= props;
    const carry = use(AssetBrowserCarryContext);
    return (
      <button type="button" onPointerDown={(event) => carry?.press(ghost as never, event)}>
        Ghost
      </button>
    );
  },
}));
/** What the browser started with: it takes its packs then. */
const props = () => browser.props as ComponentProps<typeof AssetBrowser>;

beforeEach(() => {
  localStorage.clear();
  browser.props = undefined;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  stubAssets({ assets: [asset(ghost.id, ghost.name)] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole('button', { name });
/** The button in the left bar. */
const opener = () => document.querySelector<HTMLButtonElement>('.ev .tools .catalogue')!;
/** The browser starts once it is known what the game may use. */
const openCatalogue = async () => {
  fireEvent.click(opener());
  await screen.findByRole('button', { name: 'Ghost' });
};
const sheet = () => document.querySelector<HTMLElement>('.editor-asset-browser');
const open = (size: EditorSize, more: Parameters<typeof openEditor>[0] = {}) =>
  openEditor({ size, slots: { assets: AssetCards, tools: Tools, layers: [PlaceLayer, Catalogue] }, ...more });

describe.each(['portrait', 'landscape', 'desktop'] as const)('the catalogue (%s)', (size) => {
  it('opens from the left bar at the chip’s place, and closes completely', async () => {
    stubAssets({ scope: ['dungeon', 'forest'] });
    open(size, { game: { id: 'game', title: 'Dusk' } });
    fireEvent.click(opener());
    expect(sheet()).toBeVisible();
    await screen.findByRole('button', { name: 'Ghost' });
    expect(props()).toMatchObject({
      ...{ surface: 'picks', use: 'in-game', initialScope: 'all', game: { id: 'game', name: 'Dusk' } },
      ...{ initialPath: ['visual', 'lowpoly', 'kenney', 'monsters'], initialPacks: ['dungeon', 'forest'] },
    });
    fireEvent.click(button(size === 'portrait' ? 'Back to the editor' : 'Close the catalogue'));
    expect(sheet()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Expand the panel' })).toBeNull();
  });

  it('puts a dragged piece where it is let go, and only on an upright phone gives it the whole view', async () => {
    const editor = open(size);
    await openCatalogue();
    const mouse = pointer(button('Ghost'), 'mouse');
    mouse.down(60, 700);
    mouse.move(200, 244);
    expect(document.querySelector('.ev')).toHaveAttribute('data-dragging');
    mouse.up(200, 244);
    await waitFor(() =>
      expect(editor.arena().layout).toMatchObject([{ enemy: 'monsters', asset: ghost.id, position: [2, 0, 3] }]),
    );
    await waitFor(() => expect(sheet() === null).toBe(size === 'portrait'));
  });

  it('closes and folds the cards once its pieces go to the chat', async () => {
    const onAttachAssets = vi.fn();
    open(size, { onAttachAssets });
    await openCatalogue();
    act(() => props().onAttach?.([ghost]));
    expect(onAttachAssets).toHaveBeenCalledWith([ghost]);
    expect(sheet()).toBeNull();
    expect(document.querySelector('.ev :is([data-editor-nav="bottom"], [data-editor-nav="right"])')).toBeNull();
    fireEvent.click(button('Arena'));
    expect(button('Scout')).toBeVisible();
  });
});

/** Carries the Ghost to a free cell with the mouse. */
function carryGhost() {
  const mouse = pointer(button('Ghost'), 'mouse');
  mouse.down(60, 700);
  mouse.move(200, 244);
  mouse.up(200, 244);
}

it('places a piece while the category’s settings are open, and a press alone leaves them open', async () => {
  const editor = open('desktop');
  const gear = () => document.querySelector<HTMLElement>('.ev .rp [aria-label="Settings"]')!;
  fireEvent.click(gear());
  await openCatalogue();
  const mouse = pointer(button('Ghost'), 'mouse');
  mouse.down(60, 700);
  mouse.up(60, 700);
  expect(gear()).toHaveAttribute('aria-pressed', 'true');
  carryGhost();
  await waitFor(() => expect(editor.arena().layout).toMatchObject([{ enemy: 'monsters', asset: ghost.id }]));
});

it('places a piece of a chip that is in a group, from another chip', async () => {
  const [arena] = arenaCategories;
  const [monsters, ...others] = arena!.subcategories;
  const group = { kind: 'group', id: 'all', label: 'All', subcategories: [others[0]!, monsters!] };
  const editor = open('desktop', {
    categories: [{ ...arena!, subcategories: [...others, group] as typeof arena.subcategories }],
  });
  await openCatalogue();
  carryGhost();
  await waitFor(() => expect(editor.arena().layout).toMatchObject([{ enemy: 'monsters', asset: ghost.id }]));
});

it('keeps the sheet still under a finger that carries a piece, from the first time it opens', async () => {
  open('portrait');
  await openCatalogue();
  vi.useFakeTimers();
  const finger = pointer(button('Ghost'), 'touch');
  finger.down(60, 700);
  act(() => vi.advanceTimersByTime(500));
  expect(fireEvent.touchMove(button('Ghost'))).toBe(false);
});

it('leaves the focus on a button of the editor when it closes on an upright phone', async () => {
  open('portrait');
  await openCatalogue();
  fireEvent.click(button('Back to the editor'));
  await waitFor(() =>
    expect(document.querySelector('.ev .tools')).toContainElement(document.activeElement as HTMLElement),
  );
});

it('stays open when the game refuses the spot, on an upright phone too', async () => {
  const editor = open('portrait', { project: vi.fn(async () => null) });
  await openCatalogue();
  const mouse = pointer(button('Ghost'), 'mouse');
  mouse.down(60, 700);
  mouse.move(200, 244);
  mouse.up(200, 244);
  await waitFor(() => expect(document.querySelector('.ev')).not.toHaveAttribute('data-dragging'));
  await act(async () => {});
  expect(editor.arena().layout).toEqual([]);
  expect(sheet()).toBeVisible();
});

it('is the same one for the chat’s plus, and is over when Play starts', () => {
  const editor = open('desktop');
  expect(useCatalogueOpen.getState().ready).toBe(true);
  const onUpload = vi.fn();
  act(() => useCatalogueOpen.getState().show({ onUpload }));
  expect(document.querySelectorAll('.editor-asset-browser')).toHaveLength(1);
  fireEvent.click(button('Attach files'));
  expect(onUpload).toHaveBeenCalledOnce();
  expect(sheet()).toBeNull();
  fireEvent.click(opener());
  expect(opener()).toHaveAttribute('aria-pressed', 'true');
  editor.play(true);
  expect(sheet()).toBeNull();
  expect(useCatalogueOpen.getState()).toMatchObject({ ready: false, open: false });
});

it('has no button where no chip takes pieces of the catalogue', () => {
  const [arena] = arenaCategories;
  open('desktop', { categories: [{ ...arena!, subcategories: arena!.subcategories.slice(1) }] });
  expect(button('Select')).toBeVisible();
  expect(opener()).toBeNull();
});
