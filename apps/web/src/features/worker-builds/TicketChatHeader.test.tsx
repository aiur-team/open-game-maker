import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { TicketChatHeader, TicketChatTabs } from './TicketChatHeader';

// Kevin 2026-12-22: the header says which task the chat is about, by its title over the picture of its work.
it('names the task over the picture of its work', () => {
  const back = vi.fn();
  const { container } = render(
    <TicketChatHeader title="Fix door angles" image="/blobs/sha256/abc" requestsElsewhere={2} onBack={back} />,
  );
  const header = container.querySelector('header.ticket-chat-header') as HTMLElement;
  expect(header).toHaveAttribute('data-image');
  expect(header.style.getPropertyValue('--ticket-image')).toBe('url("/blobs/sha256/abc")');
  expect(within(header).getByRole('heading', { name: 'Fix door angles' })).toBeVisible();
  // The state and percent live in the Task tab, so the header never repeats them.
  expect(within(header).queryByRole('progressbar')).toBeNull();
  expect(within(header).getByRole('link', { name: 'Menu, 2 requests' })).toHaveAttribute('href', '/all?menu=reviews');
  fireEvent.click(within(header).getByRole('button', { name: 'Back' }));
  expect(back).toHaveBeenCalledOnce();
});

// Kevin 2026-12-22: "defaults to game logo+thum to background of nav when no relevant screenshot exists for the convo".
it.each([
  ['with its logo painted in', { image: '/cover.png' }, ['url("/cover.png")', '']],
  ['under its logo', { image: '/cover.png', logo: '/logo.png' }, ['url("/cover.png")', 'url("/logo.png")']],
  ['as a logo alone', { logo: '/logo.png' }, ['', 'url("/logo.png")']],
])('stands on the game’s cover %s', (_name, picture, layers) => {
  const { container } = render(<TicketChatHeader title="Fix door angles" {...picture} onBack={() => {}} />);
  const header = container.querySelector('header')!;
  expect(header).toHaveAttribute('data-image');
  expect(['--ticket-image', '--ticket-logo'].map((name) => header.style.getPropertyValue(name))).toEqual(layers);
});

it('leaves out the picture until there is one, and the menu inside the editor, which has its own', () => {
  const { container } = render(<TicketChatHeader title="Fix door angles" onBack={() => {}} />);
  expect(container.querySelector('header')).not.toHaveAttribute('data-image');
  expect(screen.queryByRole('link')).toBeNull();
});

it('switches between the messages and the task', () => {
  const onTab = vi.fn();
  render(<TicketChatTabs tab="chat" onTab={onTab} />);
  expect(screen.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
  expect(onTab).toHaveBeenCalledWith('ticket');
});
