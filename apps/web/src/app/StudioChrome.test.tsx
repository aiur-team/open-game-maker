import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';
import { StudioLogo } from './StudioChrome';

it('uses the recolored mark in the app chrome', () => {
  render(
    <MemoryRouter>
      <StudioLogo />
    </MemoryRouter>,
  );
  expect(screen.getByRole('link', { name: 'Open Game Maker' }).querySelector('img')).toHaveAttribute(
    'src',
    '/brand/gm.webp',
  );
});
