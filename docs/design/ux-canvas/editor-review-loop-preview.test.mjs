// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { resolve } from 'node:path';

import { preview } from './test-preview.mjs';
import { readCanvas } from './tools/canvas-registry.mjs';

const FILE = 'EditorReviewLoop.dc.html';

function pick(root, group, label) {
  const button = [...root.querySelector(`[aria-label="${group}"]`).querySelectorAll('button')].find(
    (item) => item.textContent.trim() === label,
  );
  expect(button, label).toBeDefined();
  button.click();
}

const card = (root) => root.querySelector('section[aria-label="Your change"]');

it('lives on the Edit page, inside the editor shell, not as a new view', () => {
  const canvas = readCanvas(resolve(import.meta.dirname, 'project'));
  expect(canvas.boards[FILE]?.page).toBe('edit');

  const root = preview(FILE);
  // The card sits in the editor screen beside its own "Ask for a change" composer.
  const screen = card(root).closest('.g.ev');
  expect(screen).not.toBeNull();
  expect(screen.querySelector('[placeholder="Ask for a change"]')).not.toBeNull();
});

it('marks the staging host in every layout', () => {
  const root = preview(FILE);
  for (const layout of ['Phone', 'Landscape', 'Desktop']) {
    pick(root, 'Preview size', layout);
    expect(root.querySelectorAll('[aria-label="Staging host"]'), layout).toHaveLength(1);
    expect(root.querySelectorAll('section[aria-label="Your change"]'), layout).toHaveLength(1);
  }
});

it('shows each loop state on its own', () => {
  const root = preview(FILE);
  pick(root, 'Review state', 'Working');
  expect(card(root).querySelector('[role="progressbar"]')).not.toBeNull();
  expect(card(root).querySelector('[aria-label="Thumbs up"]')).toBeNull();

  pick(root, 'Review state', 'Preview ready');
  expect(card(root).querySelector('a').textContent).toContain('Open preview');
  expect(card(root).querySelector('img')).not.toBeNull();

  pick(root, 'Review state', 'Live');
  expect(card(root).textContent).toContain('Live');
  expect(card(root).querySelector('[aria-label="Play on prod"]')).not.toBeNull();

  pick(root, 'Review state', 'Failed');
  expect(card(root).querySelector('[role="alert"]').textContent).toContain('Prod still runs');
  expect(card(root).querySelector('[aria-label="Report it"]')).not.toBeNull();
});

it('keeps icon buttons unlabelled on screen, named for assistive tech', () => {
  const root = preview(FILE);
  for (const name of ['Thumbs down', 'Thumbs up', 'Dictate']) {
    const button = card(root).querySelector(`[aria-label="${name}"]`);
    expect(button, name).not.toBeNull();
    expect(button.textContent.trim(), name).toBe('');
  }
});

it('sends thumbs-down words back as a rework round, and thumbs up promotes', () => {
  const root = preview(FILE);
  card(root).querySelector('[aria-label="Thumbs down"]').click();
  expect(card(root).querySelector('[aria-label="Thumbs down"]').getAttribute('aria-pressed')).toBe('true');
  const note = card(root).querySelector('input[aria-label="What to change"]');
  note.value = 'Add torches';
  note.dispatchEvent(new Event('input'));
  card(root).querySelector('[aria-label="Send"]').click();
  expect(card(root).textContent).toContain('Reworking the preview');

  pick(root, 'Review state', 'Preview ready');
  card(root).querySelector('[aria-label="Thumbs up"]').click();
  expect(card(root).textContent).toContain('Going live');
  expect(card(root).textContent).toContain('Live on prod');

  pick(root, 'Review state', 'Failed');
  [...card(root).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Try again').click();
  expect(card(root).textContent).toContain('Going live');
});
