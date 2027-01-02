import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { GlassUsers } from './GlassUsers';

const person = (name: string | undefined, role: 'admin' | 'maker' | 'player', email: string, addedAt = '') => ({
  email,
  name,
  role,
  addedBy: 'owner',
  addedAt,
  lastSignInAt: name ? '2026-01-01' : null,
});

it('opens the People dialog outside the scrolling directory and returns focus on Escape', () => {
  render(
    <MemoryRouter>
      <main>
        <GlassUsers
          users={[
            {
              email: 'ari@example.test',
              name: 'Ari',
              role: 'maker',
              addedBy: 'owner',
              addedAt: '',
              lastSignInAt: '2026-01-01',
            },
          ]}
          currentEmail="owner@example.test"
          busy={false}
          onInvite={vi.fn()}
          onSave={vi.fn()}
          onRemove={vi.fn()}
          onResend={vi.fn()}
        />
      </main>
    </MemoryRouter>,
  );

  const member = screen.getByRole('button', { name: 'Ari Maker' });
  member.focus();
  fireEvent.click(member);
  const dialog = screen.getByRole('dialog', { name: 'Ari' });
  expect(screen.getByRole('main')).not.toContainElement(dialog);
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
  expect(dialog).not.toBeInTheDocument();
  expect(member).toHaveFocus();
});

it('draws the rows of People as its board: arrows, own row and when an invite went out (#4822)', () => {
  render(
    <MemoryRouter>
      <GlassUsers
        users={[
          person('Olive', 'admin', 'owner@example.test'),
          { ...person('Ari', 'maker', 'ari@example.test'), weeklyBudget: { newGames: 1 } },
          { ...person('[Player]', 'player', 'player@example.test'), weeklyBudget: { newGames: 2 } },
          person(undefined, 'player', 'new@example.test', new Date().toISOString()),
          person(undefined, 'maker', 'older@example.test', '2020-03-04T12:00:00Z'),
          person(undefined, 'maker', 'again@example.test', '2020-03-04T12:00:00Z'),
        ]}
        currentEmail="owner@example.test"
        resentEmails={['again@example.test']}
        busy={false}
        onInvite={vi.fn()}
        onSave={vi.fn()}
        onRemove={vi.fn()}
        onResend={vi.fn()}
      />
    </MemoryRouter>,
  );
  const [own, maker, player] = within(screen.getByRole('list', { name: 'Members' })).getAllByRole('listitem');
  expect(within(own!).queryByRole('button')).toBeNull();
  expect(own!.querySelector('.ogm-user-chevron')).toBeNull();
  expect(maker!.querySelector('.ogm-user-chevron')).not.toBeNull();
  expect(player!.querySelector('.ogm-user-chevron')).not.toBeNull();
  expect(player!.querySelector('.ogm-user-avatar')).toHaveTextContent('P');
  const [today, older, again] = within(screen.getByRole('list', { name: 'Invited to the app' })).getAllByRole(
    'listitem',
  );
  expect(today).toHaveTextContent('Player · sent today');
  expect(older).toHaveTextContent(/Maker · sent .*4/);
  expect(older).not.toHaveTextContent('today');
  expect(again).toHaveTextContent('Maker · sent today');
  // An admin has no limit until one is set, and a player starts no games.
  expect(own).toHaveTextContent('Admin · you');
  expect(maker).toHaveTextContent('Maker · 1 game a week');
  expect(player).not.toHaveTextContent('week');
});
