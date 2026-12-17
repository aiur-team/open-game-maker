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

  pick(root, 'Review state', 'Promoting');
  expect(card(root).querySelectorAll('ol li')).toHaveLength(4);
  expect(card(root).querySelector('[aria-label="Thumbs up"]')).toBeNull();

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

it('sends thumbs-down words back as the next round, and thumbs up promotes', () => {
  const root = preview(FILE);
  expect(card(root).textContent).toContain('Round 2');
  card(root).querySelector('[aria-label="Thumbs down"]').click();
  expect(card(root).querySelector('[aria-label="Thumbs down"]').getAttribute('aria-pressed')).toBe('true');
  // Thumbs down swaps thumbs up for Send; pressing it again backs out.
  expect(card(root).querySelector('[aria-label="Thumbs up"]')).toBeNull();
  card(root).querySelector('[aria-label="Thumbs down"]').click();
  expect(card(root).querySelector('[aria-label="Thumbs up"]')).not.toBeNull();
  card(root).querySelector('[aria-label="Thumbs down"]').click();

  const note = card(root).querySelector('input[aria-label="What to change"]');
  note.value = 'Add torches';
  note.dispatchEvent(new Event('input'));
  card(root).querySelector('[aria-label="Send"]').click();
  // The words go back with the rework, and the card shows what was sent.
  expect(card(root).textContent).toContain('Reworking the preview');
  expect(card(root).querySelector('q').textContent).toBe('Add torches');

  pick(root, 'Review state', 'Preview ready');
  expect(card(root).textContent).toContain('Round 3');
  card(root).querySelector('[aria-label="Thumbs up"]').click();
  expect(card(root).textContent).toContain('Going live');
  expect(card(root).textContent).toContain('Live on prod');

  pick(root, 'Review state', 'Failed');
  [...card(root).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Try again').click();
  expect(card(root).textContent).toContain('Going live');
});

it('keeps the card on the chat blue in every state (preference context-accent-colour)', () => {
  // Kevin 2026-11-27: "single blue for all chat elements"; state shows by icon and words, not by colour.
  const offAccent = '.pill.you, .pill.done, .pill.fail, .btn.warn, .btn.go, .btn.danger, .orb.go, .msg.me';
  const root = preview(FILE);
  for (const state of ['Working', 'Preview ready', 'Thumbs down', 'Promoting', 'Live', 'Failed']) {
    pick(root, 'Review state', state);
    expect(card(root).querySelectorAll(offAccent), state).toHaveLength(0);
  }
});
