import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { AgreedScope } from '@ogm/contracts';
import { afterEach, expect, it } from 'vitest';

import { cardLine, FinishedCard } from './FinishedCard';

afterEach(cleanup);

const scope = {
  title: 'Goblin Cellar',
  tagline: 'Fight your way down a cellar full of goblins.',
  summary: 'A lone hero goes down.',
} as AgreedScope;

const show = (art: { logo?: string; background?: string }) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FinishedCard scope={scope} art={art} picks={['Action', 'RPG']} />
    </QueryClientProvider>,
  );

it('uses the start of the summary when the agent wrote no line, so the card is never empty', () => {
  expect(cardLine(scope)).toBe('Fight your way down a cellar full of goblins.');
  expect(cardLine({ summary: 'A lone hero goes down. The boss waits at the bottom.' })).toBe('A lone hero goes down.');
  const long = cardLine({
    summary: 'A lone hero goes down into a dark and very deep cellar, where goblins hoard the stolen village treasure.',
  });
  expect(long).toBe('A lone hero goes down into a dark and very deep cellar…');
  expect(cardLine({ summary: 'x'.repeat(200) })).toBe(`${'x'.repeat(60)}…`);
});

it('shows the picture made in the steps before, the name, the line and the picks', () => {
  show({ logo: '/logo.webp', background: '/background.webp' });
  const card = screen.getByRole('region', { name: 'Goblin Cellar' });
  expect([...card.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([
    expect.stringContaining('/background.webp'),
    expect.stringContaining('/logo.webp'),
  ]);
  expect(within(card).getByRole('heading', { name: 'Goblin Cellar' })).toBeVisible();
  expect(within(card).getByText(scope.tagline!)).toBeVisible();
  expect(within(card).getByRole('group', { name: 'Your picks' })).toHaveTextContent('ActionRPG');
});

it('leaves no empty picture when the logo and background steps were skipped', () => {
  show({});
  expect(screen.getByRole('region', { name: 'Goblin Cellar' }).querySelector('.finished-card-art')).toBeNull();
});
