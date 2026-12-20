import { expect, it } from 'vitest';
import { withLogoBackdrop } from './no-editor';

/* Kevin 2026-12-20 (#3499): a game being created shows its logo over a blurred backdrop like the other coming-soon states. */
it('uses the logo as the blurred backdrop of a game that has no thumbnail yet', () => {
  expect(withLogoBackdrop({ title: 'Moon Garden', logoUrl: '/logo.png' })).toMatchObject({ coverUrl: '/logo.png' });
});

it('keeps a thumbnail, and leaves a game without a logo or with its title in the art alone', () => {
  const thumbnail = { title: 'A', logoUrl: '/logo.png', coverUrl: '/thumb.png' };
  expect(withLogoBackdrop(thumbnail)).toBe(thumbnail);
  const bare = { title: 'B' };
  expect(withLogoBackdrop(bare)).toBe(bare);
  const inArt = { title: 'C', logoUrl: '/logo.png', logoInArt: true };
  expect(withLogoBackdrop(inArt)).toBe(inArt);
});
