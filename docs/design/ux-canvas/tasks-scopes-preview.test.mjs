// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { resolve } from 'node:path';
import { preview } from './test-preview.mjs';
import { readCanvas } from './tools/canvas-registry.mjs';

function press(root, group, label) {
  const button = [...root.querySelectorAll(`[aria-label="${group}"] button`)].find(
    (item) => item.textContent.trim() === label,
  );
  expect(button).toBeDefined();
  button.click();
}

function gameGroups(root) {
  const groups = {};
  let game = null;
  for (const element of root.querySelector('[aria-label="Requests"] .line-list').children) {
    if (element.matches('h3')) groups[(game = element.textContent.trim())] = [];
    else groups[game].push(element.querySelector('.task-question').textContent.trim());
  }
  return groups;
}

it('switches between conversation, game, and all games without mixing their groups', () => {
  const root = preview('AppTaskScopes.dc.html');
  // The scope is a board preview context now, not a switch on the creator's screen.
  expect(root.querySelector('[aria-label="Tasks scope"]')).toBeNull();
  expect(root.querySelector('.task-screen [aria-label="Preview context"]')).toBeNull();
  expect(root.textContent).not.toContain('Earlier rounds');
  const requests = root.querySelector('[aria-label="Requests"]');
  expect(requests.querySelector('h2').textContent).toContain('Requests');
  expect(requests.querySelector('h2 .cnt.req')?.textContent.trim()).toBe('1');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(1);
  expect(root.querySelector('[aria-label="Tasks"]')).toBeNull();

  // Past Requests expands the finished requests in place.
  const past = [...requests.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Past Requests');
  expect(past.getAttribute('aria-expanded')).toBe('false');
  expect(root.textContent).not.toContain('Picked B');
  past.click();
  expect(root.querySelector('[aria-label="Requests"] .past-toggle').getAttribute('aria-expanded')).toBe('true');
  expect(root.textContent).toContain('Picked B');
  expect(root.textContent).toContain('Approved');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(1);

  press(root, 'Preview context', 'Dusk Helm');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(4);
  expect(root.querySelectorAll('[aria-label="Requests"] h3')).toHaveLength(0);
  const gameQuestions = [...root.querySelectorAll('.task-question')].map((item) => item.textContent.trim());
  expect(gameQuestions).toEqual([
    'Which bend reads better?',
    'Is the village square busy enough?',
    'Does the knight read at a glance?',
    'Glossier or flatter orbs for the UI kit?',
  ]);
  // The game scope lists its tasks; Past Tasks expands the finished ones.
  const tasks = root.querySelector('[aria-label="Tasks"]');
  expect(tasks.querySelectorAll('.task-line')).toHaveLength(5);
  expect(tasks.querySelector('[aria-label="1 request"]')).not.toBeNull();
  expect(tasks.textContent).not.toContain('Camp tents');
  [...tasks.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Past Tasks').click();
  const expanded = root.querySelector('[aria-label="Tasks"]');
  expect(expanded.textContent).toContain('Camp tents');
  expect(expanded.querySelectorAll('.task-line .pill.done')).toHaveLength(2);

  press(root, 'Preview context', 'All games');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(8);
  expect(root.querySelector('[aria-label="Requests"] h2 .cnt.req')?.textContent.trim()).toBe('8');
  expect(root.querySelector('[aria-label="Tasks"]')).toBeNull();
  // All games groups the requests under each game's name.
  expect(gameGroups(root)).toEqual({
    'Dusk Helm': gameQuestions,
    'Blobs VS Blocks': ['Where should the character stand beside the board?', 'Quick voice chat'],
    'Goblin Cellar': ['Which dungeon props should we add?', 'Do the scoreboard initials feel quick to enter?'],
  });
  expect(root.textContent).not.toContain('Earlier rounds');
});

it('shows empty, loading and recoverable error examples in the selected scope', () => {
  const root = preview('AppTaskScopes.dc.html');
  press(root, 'Preview context', 'Dusk Helm');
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
  expect(root.querySelector('[aria-label="Preview context"] [aria-pressed="true"]')?.textContent.trim()).toBe('Dusk Helm');
});

it('keeps the selected scope and focus when the preview layout changes', () => {
  const root = preview('AppTaskScopes.dc.html', {}, document);
  press(root, 'Preview context', 'All games');
  expect(document.activeElement?.textContent.trim()).toBe('All games');
  press(root, 'Preview size', 'Desktop');
  expect(root.querySelector('[data-screen-layout="desktop"]')).not.toBeNull();
  expect(root.querySelector('[aria-label="Preview context"] [aria-pressed="true"]')?.textContent.trim()).toBe('All games');
  expect(document.activeElement?.textContent.trim()).toBe('Desktop');
  press(root, 'Preview state', 'Empty');
  expect(root.textContent).toContain('No tasks across your games');
  press(root, 'Preview context', 'This chat');
  expect(root.textContent).toContain('No tasks in this chat');
  press(root, 'Preview state', 'Error');
  [...root.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Try again').click();
  expect(document.activeElement?.textContent.trim()).toBe('This chat');
});

it('dismisses a task across scopes and restores it with undo', () => {
  const root = preview('AppTaskScopes.dc.html', {}, document);
  press(root, 'Preview context', 'Dusk Helm');
  root.querySelector('button[aria-label="Dismiss: Which bend reads better?"]').click();
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(3);
  expect(document.activeElement?.textContent.trim()).toBe('Undo');
  press(root, 'Preview context', 'This chat');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(0);
  expect(root.textContent).toContain('No tasks in this chat');
  root.querySelector('.task-toast button').click();
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(1);
  expect(document.activeElement?.textContent.trim()).toBe('This chat');
  press(root, 'Preview context', 'All games');
  expect(root.querySelectorAll('[data-task-card]')).toHaveLength(8);
  expect(root.querySelector('[aria-label="Requests"] h2 .cnt.req')?.textContent.trim()).toBe('8');
});

it('opens the selected review and returns focus to its card', () => {
  const root = preview('AppTaskScopes.dc.html', {}, document);
  press(root, 'Preview context', 'All games');
  const label = 'Open review: Where should the character stand beside the board?, Blobs VS Blocks, Round 2';
  root.querySelector(`button[aria-label="${label}"]`).click();
  expect(root.querySelector('.review-detail h2')?.textContent.trim()).toBe('Where should the character stand beside the board?');
  expect(root.querySelector('.review-detail .sub')?.textContent.trim()).toBe('Blobs VS Blocks · Round 2');
  expect(document.activeElement).toBe(root.querySelector('.review-detail h2'));
  root.querySelector('button[aria-label="Back to tasks"]').click();
  expect(root.querySelector('[aria-label="Preview context"] [aria-pressed="true"]')?.textContent.trim()).toBe('All games');
  expect(document.activeElement?.getAttribute('aria-label')).toBe(label);
});

it('registers the single interactive board on the review page', () => {
  const canvas = readCanvas(resolve(import.meta.dirname, 'project'));
  expect(canvas.boards['AppTaskScopes.dc.html']).toMatchObject({ page: 'review', is_interactive: true });
  expect(canvas.order.filter((item) => item === 'AppTaskScopes.dc.html')).toHaveLength(1);
});
