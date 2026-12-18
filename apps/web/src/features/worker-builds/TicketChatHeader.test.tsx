import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { TicketChatHeader } from './TicketChatHeader';

it('draws the PR 3149 board header: back, title, progress, issue link over the request image', () => {
  const back = vi.fn();
  const { container } = render(
    <TicketChatHeader
      title="Forest road"
      percent={55}
      image="/blobs/sha256/abc"
      issueUrl="https://github.com/o/r/issues/1"
      onBack={back}
    />,
  );
  const header = container.querySelector('header.ticket-chat-header') as HTMLElement;
  expect(header).toHaveAttribute('data-image');
  expect(header.style.getPropertyValue('--ticket-image')).toBe('url("/blobs/sha256/abc")');
  expect(screen.getByRole('heading', { name: 'Forest road' })).toBeVisible();
  expect(screen.getByText('55%')).toBeVisible();
  expect(screen.getByRole('progressbar', { name: 'Ticket progress' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Open the issue' })).toHaveAttribute(
    'href',
    'https://github.com/o/r/issues/1',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(back).toHaveBeenCalledOnce();
});

it('leaves out progress, image and unsafe issue links it does not have', () => {
  const { container } = render(
    <TicketChatHeader title="Forest road" issueUrl="javascript:alert(1)" onBack={() => {}} />,
  );
  expect(container.querySelector('header')).not.toHaveAttribute('data-image');
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it('keeps the conversation orb place, empty and hidden, in the pane that is that conversation', () => {
  const { container } = render(
    <TicketChatHeader
      title="Forest road"
      conversationSlot
      issueUrl="https://github.com/o/r/issues/1"
      onBack={() => {}}
    />,
  );
  const slot = container.querySelector('.ticket-chat-orb-slot');
  expect(slot).toHaveAttribute('aria-hidden', 'true');
  expect(slot?.nextElementSibling).toHaveAccessibleName('Open the issue');
  expect(screen.queryByRole('link', { name: 'Open game conversation' })).toBeNull();
});
