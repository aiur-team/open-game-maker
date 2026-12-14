import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { MapPreview } from './MapPreview';

it('zooms the source image up to three times and back down', () => {
  render(<MapPreview source="/map.png" title="Town hall" pack="Cities" license="Reference" />);
  const image = screen.getByRole('img', { name: 'Town hall' });
  const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
  for (let i = 0; i < 6; i++) fireEvent.click(zoomIn);
  expect(image).toHaveStyle({ transform: 'scale(3)' });
  expect(screen.getByText('300%')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
  expect(image).toHaveStyle({ transform: 'scale(2.5)' });
});

it('pinches the map using two pointers', () => {
  const { container } = render(<MapPreview source="/map.png" title="Town hall" pack="Cities" license="Reference" />);
  const surface = container.firstElementChild as HTMLDivElement;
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

it('pans a zoomed map and keeps it within its edges', () => {
  const { container } = render(<MapPreview source="/map.png" title="Town hall" pack="Cities" license="Reference" />);
  const surface = container.firstElementChild as HTMLDivElement;
  Object.defineProperties(surface, { clientWidth: { value: 200 }, clientHeight: { value: 100 } });
  surface.setPointerCapture = () => {};
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(surface, event);
  };
  pointer('pointerdown', 0);
  pointer('pointermove', 200);
  expect(screen.getByRole('img', { name: 'Town hall' })).toHaveStyle({ transform: 'translate(50px, 0px) scale(1.5)' });
  const marker = surface.querySelector<HTMLSpanElement>('.ogm-map-mini span')!;
  expect(Number.parseFloat(marker.style.width)).toBeCloseTo(100 / 1.5);
  expect(Number.parseFloat(marker.style.left)).toBeCloseTo(0);
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
  expect(screen.getByRole('img', { name: 'Town hall' })).toHaveStyle({ transform: 'scale(1)' });
});
