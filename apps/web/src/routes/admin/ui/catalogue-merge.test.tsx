import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';

import { COLLECTIONS } from './catalogue';

function entries(collection: string) {
  return COLLECTIONS.find((item) => item.id === collection)?.entries.map((entry) => entry.id);
}

it('keeps the newer catalogue entries in their original collections and order', () => {
  expect(COLLECTIONS.map((item) => item.id)).toEqual([
    'buttons',
    'cards',
    'modals',
    'forms',
    'progress',
    'navigation',
    'chat',
    'assets',
    'new-game',
    'editor',
  ]);
  expect(entries('cards')).toEqual([
    'glass-pane',
    'glass-work-card',
    'glass-menu-card',
    'glass-cover',
    'glass-empty-state',
    'glass-scroll-parallax',
    'glass-activity-banner',
    'glass-task-parts',
    'glass-task-section',
    'glass-review-parts',
    'glass-ticket-parts',
    'glass-trailer',
  ]);
  expect(entries('modals')).toEqual(['glass-dialog', 'glass-sheet', 'glass-save-slots', 'glass-menu']);
  expect(entries('navigation')).toEqual([
    'pinned-navigation',
    'glass-page-tabs',
    'glass-grip',
    'glass-row',
    'glass-user-list',
    'glass-tabs',
    'nav-back',
    'host-pointer',
    'controller-editor',
  ]);
  expect(entries('chat')).toContain('glass-live-voice');
  expect(entries('progress')).toContain('glass-selection-dots');
});

it('keeps the newer segmented controls and their selection behavior', () => {
  const demo = COLLECTIONS.find((item) => item.id === 'forms')?.entries.find(
    (entry) => entry.id === 'glass-segmented',
  )?.demo;
  expect(demo).toBeDefined();
  render(<>{demo!()}</>);
  const flat = screen.getByRole('group', { name: 'Flat blue selection' });
  expect(flat).toHaveAttribute('data-variant', 'flat');
  expect(flat).toHaveAttribute('data-tone', 'info');
  expect(flat).toHaveClass('ogm-block');
  expect(within(flat).getByRole('button', { name: 'Games' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(within(flat).getByRole('button', { name: 'Reviews' }));
  expect(within(flat).getByRole('button', { name: 'Reviews' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('group', { name: 'Catalogue selection' })).toHaveAttribute('data-variant', 'catalogue');
});
