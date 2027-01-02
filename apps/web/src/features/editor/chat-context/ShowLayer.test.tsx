import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { EditorCategory, OfferedShow } from '@ogm/contracts/browser';

import { useOpenMap } from '../map/open-map';
import { record } from '../map/edit';
import { AssetCards } from '../place/AssetCards';
import { useCatalogueOpen } from '../place/catalogue-open';
import { stubAssets } from '../place/place.testing';
import { CRATE, drawing, mapCategory, openScene, present, stubMap } from '../place/scene.testing';
import { setSceneDrawing } from '../scenes/scene-work';
import Controls from '../slots/controls';
import { ShowLayer } from './ShowLayer';
import { useShower } from './show-request';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

const chatKey = 'chat';
const water: EditorCategory['subcategories'][number] = {
  id: 'water',
  label: 'Water',
  icon: 'map-folded',
  kind: 'controls',
  controls: ['enemy.speed'],
};
const categories: EditorCategory[] = [{ ...mapCategory, subcategories: [...mapCategory.subcategories, water] }];

/** What the chat does with a button: it is off without the thing, and a press shows it. */
let shower: ReturnType<typeof useShower>;
function Chat() {
  shower = useShower(chatKey);
  return null;
}
const open = async (drawn: string[]) => {
  const objects = Object.fromEntries(drawn.map((id, x) => [id, { asset: CRATE, layer: 'props', pose: { x, y: 0 } }]));
  stubMap({ objects: objects as never });
  await openScene({
    ...{ categories, chatKey },
    slots: { assets: AssetCards, controls: Controls, layers: [ShowLayer, Chat] },
  });
};
const crate = (): OfferedShow => ({
  ...{ label: 'Crate', canvas: 'scene', ids: ['object:crate-1'] },
  scene: useOpenMap.getState().map!.scene,
});

beforeEach(() => stubAssets());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// #4461: the button of a deleted thing says so, and one that is off must not stay so.
it('knows when a piece of the open map is gone', async () => {
  await open(['crate-1', 'crate-2']);
  const shown = crate();
  expect(shower!.has(shown)).toBe(true);
  const before = shower;
  const objects = { 'crate-2': present().objects['crate-2']! };
  const history = record(drawing().history, { ...present(), objects });
  act(() => setSceneDrawing('game', (shown as { scene: string }).scene, { ...drawing(), history }));
  expect(shower).not.toBe(before);
  expect(shower!.has(shown)).toBe(false);
});

// With Edit the panel lists what is placed, over the settings.
it('shows a setting on a chip also while Edit lists what is placed', async () => {
  await open(['crate-1']);
  act(() => document.querySelector<HTMLElement>('[data-editor-tool="edit"]')!.click());
  expect(screen.getByRole('textbox', { name: 'Find what is placed' })).toBeVisible();
  act(() => shower!.show({ control: 'enemy.speed', label: 'Speed' }));
  const row = screen.getByRole('slider').closest('.host');
  expect(row).toHaveAttribute('data-hailed');
});

// The open catalogue hides the settings beside it (#5150).
it('closes the catalogue, or what it shows would be behind it', async () => {
  await open(['crate-1']);
  act(() => useCatalogueOpen.getState().show({}));
  act(() => shower!.show({ control: 'enemy.speed', label: 'Speed' }));
  expect(useCatalogueOpen.getState().open).toBe(false);
  expect(document.querySelector('.ogm-board.ev')).not.toHaveAttribute('data-catalogue');
});

it('rings a piece, and brings one out of view into it', async () => {
  await open(['crate-1']);
  const { map } = useOpenMap.getState();
  act(() => map!.see({ ...map!.view, x: map!.view.x + 5_000 }));
  const { x } = useOpenMap.getState().map!.view;
  act(() => shower!.show(crate()));
  expect(document.querySelector('.selring[data-hailed]')).not.toBeNull();
  expect(useOpenMap.getState().map!.view.x).toBeLessThan(x - 4_000);
});
