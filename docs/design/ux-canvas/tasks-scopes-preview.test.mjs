// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { preview } from './test-preview.mjs';

function press(root, group, label) {
  const button = [...root.querySelectorAll(`[aria-label="${group}"] button`)].find(
    (item) => item.textContent.trim() === label,
  );
  expect(button).toBeDefined();
  button.click();
}

it('switches between conversation, game, and all games without mixing their groups', () => {
  const root = preview('AppTaskScopes.dc.html');
  expect(root.textContent).toContain('Earlier rounds');
  expect(root.textContent).toContain('Picked B');
  expect(root.textContent).toContain('Approved');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(1);

  press(root, 'Tasks scope', 'Dusk Helm');
  expect(root.textContent).toContain('World');
  expect(root.textContent).toContain('Characters');
  expect(root.textContent).toContain('Screens');
  expect(root.textContent).not.toContain('Earlier rounds');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(4);
  expect(root.querySelectorAll('[data-game-name]')).toHaveLength(0);
  const gameQuestions = [...root.querySelectorAll('.task-question')].map((item) => item.textContent.trim());
  expect([...root.querySelector('[aria-label="World"]').querySelectorAll('.task-question')].map((item) => item.textContent.trim())).toEqual([
    'Which bend reads better?',
    'Is the village square busy enough?',
  ]);
  expect(root.querySelector('[aria-label="Characters"] .task-question')?.textContent.trim()).toBe('Does the knight read at a glance?');
  expect(root.querySelector('[aria-label="Screens"] .task-question')?.textContent.trim()).toBe('Glossier or flatter orbs for the UI kit?');

  press(root, 'Tasks scope', 'All games');
  expect(root.textContent).toContain('Looks');
  expect(root.textContent).toContain('Play');
  const cards = [...root.querySelectorAll('[data-task-card]')];
  expect(cards).toHaveLength(8);
  expect(cards.every((card) => card.querySelector('[data-game-name]')?.textContent.trim())).toBe(true);
  const gameByQuestion = Object.fromEntries(cards.map((card) => [
    card.querySelector('.task-question').textContent.trim(),
    card.querySelector('[data-game-name]').textContent.trim(),
  ]));
  for (const question of gameQuestions) expect(gameByQuestion[question]).toBe('Dusk Helm');
  expect(gameByQuestion['Where should the character stand beside the board?']).toBe('Blobs VS Blocks');
  expect(gameByQuestion['Which dungeon props should we add?']).toBe('Goblin Cellar');
  expect(gameByQuestion['Do the scoreboard initials feel quick to enter?']).toBe('Goblin Cellar');
  expect(gameByQuestion['Quick voice chat']).toBe('Blobs VS Blocks');
  expect(root.querySelector('[aria-label="Looks"]').textContent).toContain('Which bend reads better?');
  expect(root.querySelector('[aria-label="Play"]').textContent).toContain('Do the scoreboard initials feel quick to enter?');
  expect(root.querySelector('[aria-label="Play"]').textContent).toContain('Quick voice chat');
  expect(root.textContent).not.toContain('Earlier rounds');
});

it('shows empty, loading and recoverable error examples in the selected scope', () => {
  const root = preview('AppTaskScopes.dc.html');
  press(root, 'Tasks scope', 'Dusk Helm');
  press(root, 'Preview state', 'Empty');
  expect(root.textContent).toContain('No tasks for Dusk Helm');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(0);
  press(root, 'Preview state', 'Loading');
  expect(root.querySelector('[role="status"]')?.textContent).toContain('Loading tasks');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(0);
  press(root, 'Preview state', 'Error');
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('Could not load tasks');
  [...root.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Try again').click();
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(4);
  expect(root.querySelector('[aria-label="Tasks scope"] [aria-pressed="true"]')?.textContent.trim()).toBe('Dusk Helm');
});

it('keeps the selected scope and focus when the preview layout changes', () => {
  const root = preview('AppTaskScopes.dc.html', {}, document);
  press(root, 'Tasks scope', 'All games');
  expect(document.activeElement?.textContent.trim()).toBe('All games');
  press(root, 'Preview size', 'Desktop');
  expect(root.querySelector('[data-screen-layout="desktop"]')).not.toBeNull();
  expect(root.querySelector('[aria-label="Tasks scope"] [aria-pressed="true"]')?.textContent.trim()).toBe('All games');
  expect(document.activeElement?.textContent.trim()).toBe('Desktop');
  press(root, 'Preview state', 'Empty');
  expect(root.textContent).toContain('No tasks across your games');
  press(root, 'Tasks scope', 'This chat');
  expect(root.textContent).toContain('No tasks in this chat');
  press(root, 'Preview state', 'Error');
  [...root.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Try again').click();
  expect(document.activeElement?.textContent.trim()).toBe('This chat');
});

it('dismisses a task across scopes and restores it with undo', () => {
  const root = preview('AppTaskScopes.dc.html', {}, document);
  press(root, 'Tasks scope', 'Dusk Helm');
  root.querySelector('button[aria-label="Dismiss: Which bend reads better?"]').click();
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(3);
  expect(document.activeElement?.textContent.trim()).toBe('Undo');
  press(root, 'Tasks scope', 'This chat');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(0);
  expect(root.textContent).toContain('Earlier rounds');
  root.querySelector('.task-toast button').click();
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(1);
  expect(document.activeElement?.textContent.trim()).toBe('This chat');
  press(root, 'Tasks scope', 'All games');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(8);
});

it('opens the selected review and returns focus to its card', () => {
  const root = preview('AppTaskScopes.dc.html', {}, document);
  press(root, 'Tasks scope', 'All games');
  const label = 'Open review: Where should the character stand beside the board?, Blobs VS Blocks, Round 2';
  root.querySelector(`button[aria-label="${label}"]`).click();
  expect(root.querySelector('.review-detail h2')?.textContent.trim()).toBe('Where should the character stand beside the board?');
  expect(root.querySelector('.review-detail .sub')?.textContent.trim()).toBe('Blobs VS Blocks · Round 2');
  expect(document.activeElement).toBe(root.querySelector('.review-detail h2'));
  root.querySelector('button[aria-label="Back to tasks"]').click();
  expect(root.querySelector('[aria-label="Tasks scope"] [aria-pressed="true"]')?.textContent.trim()).toBe('All games');
  expect(document.activeElement?.getAttribute('aria-label')).toBe(label);
});

it('registers the single interactive board on the review page', () => {
  const canvas = JSON.parse(readFileSync(resolve(import.meta.dirname, 'project/canvas.json'), 'utf8'));
  expect(canvas.boards['AppTaskScopes.dc.html']).toMatchObject({ page: 'review', is_interactive: true });
  expect(canvas.order.filter((item) => item === 'AppTaskScopes.dc.html')).toHaveLength(1);
});
