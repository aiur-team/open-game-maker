import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { EditorCategory } from '@ogm/contracts/browser';

import { AssetCards } from '../place/AssetCards';
import { PlaceLayer } from '../place/PlaceLayer';
import { button, CRATE, mapCategory, openScene, present, press, stubMap } from '../place/scene.testing';
import Properties from '../slots/properties';
import { Canvas } from '../tools/Canvas';
import { Tools } from '../tools/Tools';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
vi.mock('../SceneryThumbnail', () => ({ SceneryThumbnail: () => null }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const slots = { assets: AssetCards, tools: Tools, canvas: Canvas, properties: Properties, layers: [PlaceLayer] };
const crate = (x: number, y: number) => ({ asset: CRATE, layer: 'objects', pose: { x, y }, rotation: 0 });
const props = {
  ...mapCategory,
  subcategories: mapCategory.subcategories.map((chip) =>
    chip.id === 'props' ? { ...chip, size: [0.5, 2], items: [{ id: 'crate', label: 'Crate', asset: CRATE }] } : chip,
  ),
} as EditorCategory;

it('gives every piece of a kind on a map one size, as one step', async () => {
  stubMap({
    layers: { objects: { kind: 'objects', order: 0 } },
    objects: { first: crate(0, 3), second: crate(3, 3) },
  });
  await openScene({ slots, categories: [props] });
  fireEvent.click(document.querySelector('[data-editor-tool="edit"]')!);
  await press([0, 3]);
  fireEvent.click(button('All 2'));
  const size = screen.getByRole('slider', { name: 'Size' });
  fireEvent.change(size, { target: { value: '2' } });
  fireEvent.blur(size);
  const sizes = () => ['first', 'second'].map((id) => present().objects[id]!.props);
  expect(sizes()).toEqual([{ thing: { size: 2 } }, { thing: { size: 2 } }]);
  fireEvent.click(button('Undo'));
  expect(sizes()).toEqual([undefined, undefined]);
  await press([3, 3]);
  expect(button('This one')).toHaveAttribute('aria-pressed', 'true');
});
