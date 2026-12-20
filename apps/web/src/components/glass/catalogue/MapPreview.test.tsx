import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MapPreview } from './MapPreview';

// A phone stage (CatMap is 390x844) and the board's 520x600 town hall image.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(844);
});
afterEach(() => vi.restoreAllMocks());

function renderLoaded(natural = { width: 520, height: 600 }) {
  const view = render(<MapPreview source="/map.png" title="Town hall" pack="Cities" license="Reference" />);
  const image = screen.getByRole('img', { name: 'Town hall' });
  Object.defineProperties(image, { naturalWidth: { value: natural.width }, naturalHeight: { value: natural.height } });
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
  // The 96x110 thumbnail covers its box, so a 520x600 map overflows it by a fraction of a pixel vertically.
  const drawn = 600 * (96 / 520);
  expect(px(marker.style.height)).toBeCloseTo((drawn / 1.5 / 110) * 100);
  // Back at 100% the pan is re-bounded: the left edge still meets the stage instead of opening a gap.
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
  expect(px(image.style.left)).toBeCloseTo(0);
});

it('frames the shown part inside the minimap thumbnail, which crops a wide map to its 96x110 box', () => {
  const { surface } = renderLoaded({ width: 1200, height: 400 });
  const marker = surface.querySelector<HTMLSpanElement>('.ogm-map-mini span')!;
  // The stage shows the middle 390 px of a 2532 px wide cover; the thumbnail draws the map 330 px wide, centred.
  const visible = 390 / ((1200 * 844) / 400);
  const drawn = 1200 * (110 / 400);
  const left = (96 - drawn) / 2 + ((1 - visible) / 2) * drawn;
  expect(px(marker.style.left)).toBeCloseTo((left / 96) * 100);
  expect(px(marker.style.width)).toBeCloseTo(((visible * drawn) / 96) * 100);
});

it('keeps the map covering the stage when the screen rotates after panning', () => {
  let resize = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const { image, surface } = renderLoaded();
  surface.setPointerCapture = () => {};
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(surface, event);
  };
  pointer('pointerdown', 0);
  pointer('pointermove', 5000);
  expect(px(image.style.left)).toBeCloseTo(0);
  // Landscape: the image is now scaled to the 844 px width, so the old offset would leave a gap at the left.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(844);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(390);
  act(() => resize());
  expect(px(image.style.left)).toBeLessThanOrEqual(0);
  expect(px(image.style.left) + px(image.style.width)).toBeGreaterThanOrEqual(844);
  vi.unstubAllGlobals();
});
