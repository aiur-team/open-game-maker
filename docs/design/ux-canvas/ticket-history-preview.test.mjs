// @vitest-environment jsdom

import { expect, it } from 'vitest';
import { resolve } from 'node:path';

import { preview } from './test-preview.mjs';
import { readCanvas } from './tools/canvas-registry.mjs';

const boards = ['TicketChatHistory.dc.html', 'TicketChatHistoryDesktop.dc.html'];

it('registers both decision-history artboards on the review page', () => {
  const canvas = readCanvas(resolve(import.meta.dirname, 'project'));
  for (const board of boards) {
    expect(canvas.boards[board]).toMatchObject({ page: 'review', is_interactive: true });
    expect(canvas.order.filter((item) => item === board)).toHaveLength(1);
  }
});

it('shows decided rounds as green pills naming the choice and the open round as picture tiles', () => {
  for (const board of boards) {
    const history = preview(board).querySelector('.history-thread');
    const pills = [...history.querySelectorAll('.past .pill.done')].map((pill) => pill.textContent);
    expect(pills).toEqual(['Golden forest', 'Wider bend']);
    expect(history.textContent).not.toMatch(/picked/i);
    const pending = history.querySelector('.rv');
    expect(pending.querySelector('.pill.you')?.textContent).toBe('Round 3');
    expect(pending.querySelectorAll('.choice img')).toHaveLength(2);
  }
});
