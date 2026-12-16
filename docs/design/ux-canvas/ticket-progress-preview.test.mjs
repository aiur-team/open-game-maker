// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

import { preview } from './test-preview.mjs';

it('registers the ticket board for canvas sync', () => {
  const canvas = JSON.parse(readFileSync(resolve('docs/design/ux-canvas/project/canvas.json'), 'utf8'));
  expect(canvas.boards['WorkflowProgress.dc.html']).toMatchObject({
    page: 'review',
    is_interactive: true,
  });
  expect(canvas.order.filter((item) => item === 'WorkflowProgress.dc.html')).toHaveLength(1);
});

it('links the only review eye to the matching waiting review card', () => {
  const progress = preview('WorkflowProgress.dc.html');
  expect(progress.querySelectorAll('.state-progress .review-gate')).toHaveLength(0);
  expect(progress.querySelectorAll('.state-complete .review-gate')).toHaveLength(0);
  const eyes = progress.querySelectorAll('.state-review .review-gate');
  expect(eyes).toHaveLength(1);
  const eye = eyes[0];
  expect(eye.tagName).toBe('A');
  expect(eye.getAttribute('aria-label')).toContain('Build review');
  expect(eye.closest('[aria-current="step"]')?.textContent).toContain('Build');

  const [board, fragment] = eye.getAttribute('href').split('#');
  expect(board).toBe('AppTaskScopes.dc.html');
  const destination = preview(`${board}#${fragment}`);
  expect(destination.querySelector('.board.in-app')).not.toBeNull();
  expect(destination.querySelector('a[aria-label="Back"]')?.getAttribute('href')).toBe(
    'WorkflowProgress.dc.html#review',
  );
  const reviewCard = destination.querySelector(`[id="${fragment}"]`);
  expect(reviewCard?.textContent).toContain('Which bend reads better?');
  expect(reviewCard?.textContent).toContain('Round 3');
  reviewCard.querySelector('button.task-open').click();
  expect(reviewCard.ownerDocument.querySelector('.review-detail')?.textContent).toContain('Which bend reads better?');
  expect(destination.querySelector('.board.in-app')).not.toBeNull();
  const ticket = preview('WorkflowProgress.dc.html#review');
  expect(ticket.querySelector('.board.in-app')).not.toBeNull();
  expect(ticket.querySelector('#view-ticket').checked).toBe(true);
  expect(ticket.querySelector('#wf-review').checked).toBe(true);
});

it('does not route unrelated review links back to the Forest road ticket', () => {
  const other = preview('AppTaskScopes.dc.html#review-another-ticket');
  expect(other.querySelector('.board.in-app')).toBeNull();
  expect(other.querySelector('a[aria-label="Back"]')?.getAttribute('href')).toBe('Games.dc.html');
});

it('keeps the request title free of work-card chrome in both chat views', () => {
  for (const board of ['WorkflowProgress.dc.html', 'TicketChat.dc.html']) {
    const title = preview(board).querySelector('[aria-label^="Forest road"]');
    expect(title?.textContent).toContain('Forest road');
    expect(title?.classList.contains('row')).toBe(false);
    expect(title?.classList.contains('wk')).toBe(false);
  }
});
