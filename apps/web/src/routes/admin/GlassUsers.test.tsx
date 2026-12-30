import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GlassUsers } from './GlassUsers';

afterEach(() => vi.unstubAllGlobals());

it('invites a Maker and changes an existing user type', async () => {
  const onInvite = vi.fn().mockResolvedValue(undefined);
  const onChange = vi.fn().mockResolvedValue(undefined);
  render(
    <MemoryRouter>
      <GlassUsers
        users={[
          {
            email: 'alexis@example.test',
            name: 'Alexis',
            role: 'maker',
            addedBy: 'owner',
            addedAt: '',
            lastSignInAt: '2026-01-01',
          },
        ]}
        currentEmail="owner@example.test"
        busy={false}
        onInvite={onInvite}
        onChange={onChange}
        onRemove={vi.fn()}
        onResend={vi.fn()}
      />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Invite user' }));
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.test' } });
  fireEvent.click(within(screen.getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Maker' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
  await waitFor(() => expect(onInvite).toHaveBeenCalledWith('new@example.test', 'maker'));
  fireEvent.click(await screen.findByRole('button', { name: /Alexis/ }));
  const dialog = screen.getByRole('dialog', { name: 'Alexis' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Player' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
  await waitFor(() =>
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ email: 'alexis@example.test' }), 'player'),
  );
});

it('keeps the landscape invite type independent and does not close a replacement user after a delayed save', async () => {
  const viewport = new EventTarget();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('orientation: landscape'),
    addEventListener: viewport.addEventListener.bind(viewport),
    removeEventListener: viewport.removeEventListener.bind(viewport),
  }));
  let finish!: () => void;
  const onChange = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const users = ['Alexis', 'Sam'].map((name) => ({
    email: `${name.toLowerCase()}@example.test`,
    name,
    role: 'player' as const,
    addedBy: 'owner',
    addedAt: '',
    lastSignInAt: '2026-01-01',
  }));
  render(
    <MemoryRouter>
      <GlassUsers
        users={users}
        currentEmail="owner@example.test"
        busy={false}
        onInvite={vi.fn()}
        onChange={onChange}
        onRemove={vi.fn()}
        onResend={vi.fn()}
      />
    </MemoryRouter>,
  );
  const invite = screen.getByRole('textbox', { name: 'Email' }).closest('form')!;
  const inviteMaker = within(invite).getByRole('button', { name: 'Maker' });
  expect(inviteMaker).toBeVisible();
  fireEvent.click(inviteMaker);
  fireEvent.click(screen.getByRole('button', { name: /Alexis/ }));
  const original = screen.getByRole('dialog', { name: 'Alexis' });
  fireEvent.click(within(original).getByRole('button', { name: 'Maker' }));
  fireEvent.click(within(original).getByRole('button', { name: 'Done' }));
  expect(onChange).toHaveBeenCalledWith(users[0], 'maker');
  fireEvent.keyDown(original, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: /Sam/ }));
  await act(async () => finish());
  expect(screen.getByRole('dialog', { name: 'Sam' })).toBeInTheDocument();
  expect(inviteMaker).toHaveAttribute('aria-pressed', 'true');
});

it.each(['email', 'role'])('keeps the invite visible in portrait when its %s was entered in landscape', (field) => {
  const viewport = new EventTarget();
  let landscape = true;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('orientation: landscape') && landscape,
    addEventListener: viewport.addEventListener.bind(viewport),
    removeEventListener: viewport.removeEventListener.bind(viewport),
  }));
  render(
    <MemoryRouter>
      <GlassUsers
        users={[]}
        currentEmail="owner@example.test"
        busy={false}
        onInvite={vi.fn()}
        onChange={vi.fn()}
        onRemove={vi.fn()}
        onResend={vi.fn()}
      />
    </MemoryRouter>,
  );
  const email = screen.getByRole('textbox', { name: 'Email' });
  const maker = screen.getByRole('button', { name: 'Maker' });
  if (field === 'email') fireEvent.change(email, { target: { value: 'new@example.test' } });
  else fireEvent.click(maker);

  act(() => {
    landscape = false;
    viewport.dispatchEvent(new Event('change'));
  });

  expect(screen.getByRole('heading', { name: 'Invite' })).toBeVisible();
  if (field === 'email') expect(email).toHaveValue('new@example.test');
  else expect(maker).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.queryByRole('textbox', { name: 'Email' })).not.toBeInTheDocument();
});

it('places members and invited users in distinct shared glass lists', () => {
  render(
    <MemoryRouter>
      <GlassUsers
        users={[
          {
            email: 'active@example.test',
            name: 'Active',
            role: 'maker',
            addedBy: 'owner',
            addedAt: '',
            lastSignInAt: '2026-01-01',
          },
          {
            email: 'invited@example.test',
            role: 'player',
            addedBy: 'owner',
            addedAt: '',
            lastSignInAt: null,
          },
        ]}
        currentEmail="owner@example.test"
        busy={false}
        onInvite={vi.fn()}
        onChange={vi.fn()}
        onRemove={vi.fn()}
        onResend={vi.fn()}
      />
    </MemoryRouter>,
  );
  const users = screen.getByRole('list', { name: 'Users' });
  const invited = screen.getByRole('list', { name: 'Invited' });
  expect(within(users).getByRole('button', { name: 'Active Maker' })).toBeVisible();
  expect(within(users).queryByText('invited@example.test')).not.toBeInTheDocument();
  expect(within(invited).getByText('invited@example.test')).toBeVisible();
});

it('opens the embedded People dialog outside the scrolling directory and returns focus on Escape', () => {
  render(
    <MemoryRouter>
      <main>
        <GlassUsers
          people
          embedded
          users={[
            {
              email: 'alexis@example.test',
              name: 'Alexis',
              role: 'maker',
              addedBy: 'owner',
              addedAt: '',
              lastSignInAt: '2026-01-01',
            },
          ]}
          currentEmail="owner@example.test"
          busy={false}
          onInvite={vi.fn()}
          onChange={vi.fn()}
          onRemove={vi.fn()}
          onResend={vi.fn()}
        />
      </main>
    </MemoryRouter>,
  );

  const member = screen.getByRole('button', { name: 'Alexis Maker' });
  member.focus();
  fireEvent.click(member);
  const dialog = screen.getByRole('dialog', { name: 'Alexis' });
  expect(screen.getByRole('main')).not.toContainElement(dialog);
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
  expect(dialog).not.toBeInTheDocument();
  expect(member).toHaveFocus();
});

it('builds the users page from the UI library (core #2423)', () => {
  render(
    <MemoryRouter>
      <GlassUsers
        users={[
          {
            email: 'alexis@example.test',
            name: 'Alexis',
            role: 'maker',
            addedBy: 'owner',
            addedAt: '',
            lastSignInAt: '2026-01-01',
          },
        ]}
        currentEmail="owner@example.test"
        busy={false}
        onInvite={vi.fn()}
        onChange={vi.fn()}
        onRemove={vi.fn()}
        onResend={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('ogm-glass-orb');
  expect(screen.getByRole('button', { name: 'Invite user' })).toHaveClass('ogm-glass-orb');
  expect(screen.getByRole('group', { name: 'Admin sections' })).toHaveClass('ogm-glass-segmented');
  fireEvent.click(screen.getByRole('button', { name: /Alexis/ }));
  const dialog = screen.getByRole('dialog', { name: 'Alexis' });
  expect(dialog).toHaveClass('ogm-glass-sheet');
  expect(within(dialog).getByRole('group', { name: 'Type' })).toHaveClass('ogm-glass-segmented');
  expect(within(dialog).getByRole('button', { name: 'Done' })).toHaveClass('ogm-glass-button', 'ogm-tone-info');
  expect(within(dialog).getByRole('button', { name: 'Remove user' })).toHaveClass(
    'ogm-glass-button',
    'ogm-tone-danger',
  );
});

const person = (name: string | undefined, role: 'admin' | 'maker' | 'player', email: string, addedAt = '') => ({
  email,
  name,
  role,
  addedBy: 'owner',
  addedAt,
  lastSignInAt: name ? '2026-01-01' : null,
});

it('draws the rows of People as its board: arrows, own row and when an invite went out (#4822)', () => {
  render(
    <MemoryRouter>
      <GlassUsers
        people
        users={[
          person('Olive', 'admin', 'owner@example.test'),
          person('Alexis', 'maker', 'alexis@example.test'),
          person('[Player]', 'player', 'player@example.test'),
          person(undefined, 'player', 'new@example.test', new Date().toISOString()),
          person(undefined, 'maker', 'older@example.test', '2020-03-04T12:00:00Z'),
          person(undefined, 'maker', 'again@example.test', '2020-03-04T12:00:00Z'),
        ]}
        currentEmail="owner@example.test"
        resentEmails={['again@example.test']}
        busy={false}
        onInvite={vi.fn()}
        onChange={vi.fn()}
        onRemove={vi.fn()}
        onResend={vi.fn()}
      />
    </MemoryRouter>,
  );
  const [own, maker, player] = within(screen.getByRole('list', { name: 'Members' })).getAllByRole('listitem');
  expect(within(own!).queryByRole('button')).toBeNull();
  expect(own!.querySelector('.ogm-user-chevron')).toBeNull();
  expect(maker!.querySelector('.ogm-user-chevron')).not.toBeNull();
  expect(player!.querySelector('.ogm-user-chevron')).toBeNull();
  expect(player!.querySelector('.ogm-user-avatar')).toHaveTextContent('P');
  const [today, older, again] = within(screen.getByRole('list', { name: 'Invited' })).getAllByRole('listitem');
  expect(today).toHaveTextContent('Sent today · Player');
  expect(older).toHaveTextContent(/Sent .*4.* · Maker/);
  expect(older).not.toHaveTextContent('today');
  expect(again).toHaveTextContent('Sent today · Maker');
  // The sheet covers the whole page, its Menu button included.
  fireEvent.click(within(player!).getByRole('button'));
  expect(screen.getByRole('dialog', { name: '[Player]' }).closest('.game-access')).toBeNull();
});

it('has no invite button sideways, where the form is on the page', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('orientation: landscape'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  render(
    <MemoryRouter>
      <GlassUsers
        users={[person('Alexis', 'maker', 'alexis@example.test')]}
        currentEmail="owner@example.test"
        busy={false}
        onInvite={vi.fn()}
        onChange={vi.fn()}
        onRemove={vi.fn()}
        onResend={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect(screen.queryByRole('button', { name: 'Invite user' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Send invite' })).toBeVisible();
});
