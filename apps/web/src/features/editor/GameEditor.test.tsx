import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';

import { GameEditor } from './GameEditor';
import { renderEditor, testCategories, testControls } from './shell/shell.testing';
import { editorSlots, unfilledSlots } from './shell/slots';

const scenes = { id: 'scenes', label: 'Scenes', kind: 'scenes' as const, pool: { label: 'Pool' } };
const words = { id: 'words', label: 'Words', kind: 'controls' as const, controls: ['hero.name'] };
const look = { id: 'look', label: 'Look', kind: 'look' as const, controls: [] };

/** The editor as the page opens it, with what is known so far of a game. */
function open(known: 'nothing' | 'the game', editorCategories?: unknown) {
  const { shell, unmount } = renderEditor();
  unmount();
  const { manifest, session, sessionStore, ...given } = { ...shell, slots: undefined };
  const tree = (now: typeof known) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { queryFn: () => ({}) } } })}>
      <MemoryRouter>
        <GameEditor
          {...given}
          manifest={now === 'nothing' ? undefined : ({ ...manifest, editorCategories } as typeof manifest)}
          session={now === 'nothing' ? undefined : session}
          sessionStore={now === 'nothing' ? undefined : sessionStore}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(tree(known));
  return { start: () => rerender(tree('the game')) };
}
const navs = () => screen.queryAllByRole('navigation').map((nav) => nav.getAttribute('aria-label'));

it('has a module of its own for every place a game can fill', () => {
  const [first, ...rest] = testCategories;
  const categories = [{ ...first!, subcategories: [...first!.subcategories, scenes, words, look] }, ...rest];
  expect(unfilledSlots(categories, testControls, editorSlots)).toEqual([]);
  expect(unfilledSlots(categories, testControls, {})).toContain('scenes');
});

it.each([
  ['no categories', undefined],
  ['an empty list of them', []],
])('is Play alone for a game with %s', (_, none) => {
  open('the game', none);
  expect(screen.getByRole('button', { name: /^Play$/ })).toBeEnabled();
  expect(navs()).toEqual([]);
});

it('shows no tool until it knows the game, and then starts at its first category', () => {
  const { start } = open('nothing', testCategories);
  expect(screen.getByRole('button', { name: /^Play$/ })).toBeVisible();
  expect(navs()).toEqual([]);
  start();
  const categories = within(screen.getByRole('navigation', { name: 'Categories' }));
  expect(categories.getByRole('button', { name: 'Arena' })).toHaveAttribute('aria-pressed', 'true');
});
