import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useOpenMap } from '../map/open-map';
import { AssetCards } from '../place/AssetCards';
import { PlaceLayer } from '../place/PlaceLayer';
import { button, CRATE, FLOOR, openScene, present, press, stubMap } from '../place/scene.testing';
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
const at = (asset: string, x: number, y: number) => ({ asset, layer: 'objects', pose: { x, y }, rotation: 0 });

it('names a piece of a map, and groups one with the floor it stands on', async () => {
  stubMap({
    layers: { objects: { kind: 'objects', order: 0 } },
    objects: { crate: at(CRATE, 0, 3), other: at(CRATE, 3, 3), floor: at(FLOOR, 2, 1) },
  });
  await openScene({ slots });
  const own = () => Object.fromEntries(Object.entries(present().objects).map(([id, { props }]) => [id, props?.thing]));
  const selected = () =>
    useOpenMap
      .getState()
      .selection.map(({ objectId }) => objectId)
      .sort();
  fireEvent.click(document.querySelector('[data-editor-tool="edit"]')!);
  await press([0, 3]);
  fireEvent.click(screen.getByRole('button', { name: /^Name: / }));
  const field = screen.getByRole('textbox', { name: 'Name' });
  fireEvent.change(field, { target: { value: 'Mimic' } });
  fireEvent.submit(field.closest('form')!);
  expect(own()).toEqual({ crate: { name: 'Mimic' }, other: undefined, floor: undefined });
  expect(button('Name: Mimic')).toBeInTheDocument();
  fireEvent.click(button('Done'));

  const select = document.querySelector('[data-editor-tool="select"]')!;
  fireEvent.click(select);
  fireEvent.click(select);
  /* The crate is still selected. */
  await press([2, 1]);
  fireEvent.click(button('Group'));
  const { crate, floor } = own() as Record<string, { group?: string }>;
  expect(floor?.group).toBeTruthy();
  expect(crate).toEqual({ name: 'Mimic', group: floor!.group });
  fireEvent.click(select);
  await press([3, 3]);
  expect(selected()).toEqual(['other']);
  await press([2, 1]);
  expect(selected()).toEqual(['crate', 'floor']);
  await press([2, 1]);
  expect(selected()).toEqual(['floor']);
});
