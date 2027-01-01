import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { AssetPicture } from './AssetPicture';

it('shows the tile when the original is not handed out', () => {
  render(<AssetPicture src="/original.png" fallback="/tile.webp" title="Sword" />);
  const picture = screen.getByRole('img', { name: 'Sword' });
  fireEvent.error(picture);
  expect(picture).toHaveAttribute('src', '/tile.webp');
});
