import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MapPreview } from './MapPreview';

// A phone stage (CatMap is 390x844) and the board's 520x600 town hall image.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(844);
});
afterEach(() => vi.restoreAllMocks());

function renderLoaded() {
  const view = render(<MapPreview source="/map.png" title="Town hall" pack="Cities" license="Reference" />);
  const image = screen.getByRole('img', { name: 'Town hall' });
  Object.defineProperties(image, { naturalWidth: { value: 520 }, naturalHeight: { value: 600 } });
  fireEvent.load(image);
  return { ...view, image, surface: view.container.firstElementChild as HTMLDivElement };
}

const px = (value: string) => Number.parseFloat(value);

it('fills the whole stage at 100%, as the board does, instead of letterboxing the map', () => {
  const { image } = renderLoaded();
  // Cover: the 600 px tall image scales to the 844 px stage height; the width overflows and is centred.
  expect(px(image.style.height)).toBeCloseTo(844);
  expect(px(image.style.width)).toBeCloseTo((520 * 844) / 600);
  expect(px(image.style.top)).toBeCloseTo(0);
  expect(px(image.style.left)).toBeCloseTo((390 - (520 * 844) / 600) / 2);
  expect(screen.getByText('100%')).toBeVisible();
});

it('zooms the map up to three times and back down', () => {
  const { image } = renderLoaded();
  const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
  for (let i = 0; i < 6; i++) fireEvent.click(zoomIn);
  expect(px(image.style.height)).toBeCloseTo(844 * 3);
  expect(screen.getByText('300%')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
  expect(px(image.style.height)).toBeCloseTo(844 * 2.5);
  expect(screen.getByText('250%')).toBeVisible();
});

it('pinches the map using two pointers', () => {
  const { surface } = renderLoaded();
  surface.setPointerCapture = () => {};
  const pointer = (type: string, id: number, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x });
    Object.defineProperty(event, 'pointerId', { value: id });
    fireEvent(surface, event);
  };
  pointer('pointerdown', 1, 0);
  pointer('pointerdown', 2, 100);
  pointer('pointermove', 2, 200);
  expect(screen.getByText('200%')).toBeVisible();
  pointer('pointerup', 1, 0);
});

it('pans the map no further than its edges and moves the minimap frame with it', () => {
  const { image, surface } = renderLoaded();
  surface.setPointerCapture = () => {};
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(surface, event);
  };
  pointer('pointerdown', 0);
  pointer('pointermove', 5000);
  // Dragged far right: the image's left edge stops at the stage's left edge.
  expect(px(image.style.left)).toBeCloseTo(0);
  const width = ((520 * 844) / 600) * 1.5;
  const marker = surface.querySelector<HTMLSpanElement>('.ogm-map-mini span')!;
  expect(px(marker.style.left)).toBeCloseTo(0);
  expect(px(marker.style.width)).toBeCloseTo((390 / width) * 100);
  expect(px(marker.style.height)).toBeCloseTo(100 / 1.5);
  // Back at 100% the pan is re-bounded: the left edge still meets the stage instead of opening a gap.
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
  expect(px(image.style.left)).toBeCloseTo(0);
});
