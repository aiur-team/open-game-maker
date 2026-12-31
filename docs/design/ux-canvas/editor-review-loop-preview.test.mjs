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

const VERDICTS = ['Thumbs up', 'Needs changes', 'Thumbs down'];
const button = (root, name) => root.querySelector(`button[aria-label="${name}"]`);
const byText = (root, text) => [...root.querySelectorAll('button')].find((item) => item.textContent.trim() === text);

function type(input, words) {
  input.value = words;
  input.dispatchEvent(new Event('input'));
}

it('gives an open review the place of the message bar, which comes back when it folds (Kevin 2026-12-20)', () => {
  const root = preview(FILE);
  const bar = () => root.querySelector('[placeholder="Ask for a change"]').closest('.ask');
  for (const layout of ['Phone', 'Landscape', 'Desktop']) {
    pick(root, 'Preview size', layout);
    pick(root, 'Review state', 'Preview ready');
    expect(bar().classList.contains('away'), layout).toBe(true);
    expect(card(root).classList.contains('at-bar'), layout).toBe(true);
    button(root, 'Collapse review').click();
    expect(bar().classList.contains('away'), layout).toBe(false);
    expect(card(root).classList.contains('at-bar'), layout).toBe(false);
    button(root, 'Open review').click();
    button(root, 'A, thumbs up').click();
    expect(bar().classList.contains('away'), layout).toBe(true);
    for (const state of ['Working', 'Promoting', 'Live', 'Failed']) {
      pick(root, 'Review state', state);
      expect(bar().classList.contains('away'), state).toBe(false);
    }
  }
});

it('shows each loop state on its own', () => {
  const root = preview(FILE);
  pick(root, 'Review state', 'Working');
  expect(card(root).querySelector('[role="progressbar"]')).not.toBeNull();
  expect(card(root).querySelector('.rv-in')).toBeNull();

  pick(root, 'Review state', 'Preview ready');
  expect(card(root).textContent).toContain('Round 2');
  expect(card(root).querySelector('.cell img')).not.toBeNull();
  expect(card(root).querySelector('a[aria-label="Play"]')).not.toBeNull();

  pick(root, 'Review state', 'Promoting');
  expect(card(root).querySelectorAll('ol li')).toHaveLength(4);
  expect(card(root).querySelector('.rv-in')).toBeNull();

  pick(root, 'Review state', 'Live');
  expect(card(root).textContent).toContain('Live');
  expect(card(root).querySelector('[aria-label="Play on prod"]')).not.toBeNull();

  pick(root, 'Review state', 'Failed');
  expect(card(root).querySelector('[role="alert"]').textContent).toContain('Prod still runs');
  expect(card(root).querySelector('[aria-label="Report it"]')).not.toBeNull();
});

it('is the approved shared review in every layout (prototypes/ui/review-everywhere)', () => {
  const root = preview(FILE);
  for (const layout of ['Phone', 'Landscape', 'Desktop']) {
    pick(root, 'Preview size', layout);
    pick(root, 'Review state', 'Preview ready');
    expect(card(root).classList.contains('rv'), layout).toBe(true);
    // One version: its corner is the thumbs up, and the other two answers are on the opened picture.
    expect(button(card(root), 'A, thumbs up'), layout).not.toBeNull();
    for (const name of ['Collapse review', 'Ask for another round', 'Dictate', 'Play'])
      expect(card(root).querySelector(`[aria-label="${name}"]`).textContent.trim(), `${layout} ${name}`).toBe('');
    button(card(root), 'Open A').click();
    const viewer = root.querySelector('[role="dialog"]');
    expect(viewer.closest('.g.ev'), layout).not.toBeNull();
    expect(button(viewer, 'A, thumbs up'), layout).not.toBeNull();
    expect(button(viewer, 'A, thumbs down'), layout).not.toBeNull();
    expect(byText(viewer, 'Needs changes'), layout).toBeDefined();
    button(viewer, 'Close').click();
    expect(root.querySelector('[role="dialog"]'), layout).toBeNull();
  }
});

it('sends only a review that says something, and folds to its heading', () => {
  const root = preview(FILE);
  const send = () => button(card(root), 'Send review').classList.contains('on');
  expect(send()).toBe(false);
  type(card(root).querySelector('input[aria-label="Review note"]'), 'Add torches');
  expect(send()).toBe(true);
  type(card(root).querySelector('input[aria-label="Review note"]'), ' ');
  expect(send()).toBe(false);
  for (const name of VERDICTS) {
    pick(root, 'Review state', name);
    expect(send(), name).toBe(true);
  }
  button(card(root), 'Collapse review').click();
  expect(button(card(root), 'Open review').getAttribute('aria-expanded')).toBe('false');
});

it('promotes a thumbs up', () => {
  const root = preview(FILE);
  button(card(root), 'A, thumbs up').click();
  expect(button(card(root), 'A, thumbs up').getAttribute('aria-pressed')).toBe('true');
  expect(card(root).textContent).toContain('Round 2');
  button(card(root), 'Send review').click();
  expect(card(root).textContent).toContain('Going live');
  expect(card(root).textContent).toContain('Live on prod');

  pick(root, 'Review state', 'Failed');
  byText(card(root), 'Try again').click();
  expect(card(root).textContent).toContain('Going live');
});

it('sends needs changes back with the words as the next round of the same version', () => {
  const root = preview(FILE);
  button(card(root), 'Open A').click();
  const viewer = () => root.querySelector('[role="dialog"]');
  byText(viewer(), 'Needs changes').click();
  expect(byText(viewer(), 'Needs changes').getAttribute('aria-pressed')).toBe('true');
  type(viewer().querySelector('input'), 'Add torches');
  button(viewer(), 'Send review').click();
  expect(viewer()).toBeNull();
  expect(card(root).textContent).toContain('Reworking the preview');
  expect(card(root).querySelector('q').textContent).toBe('Add torches');

  pick(root, 'Review state', 'Preview ready');
  expect(card(root).textContent).toContain('Round 3');
});

it('ends a thumbs down: that version is never reworked and never ships (Kevin 2026-12-20)', () => {
  const root = preview(FILE);
  button(card(root), 'Open A').click();
  button(root.querySelector('[role="dialog"]'), 'A, thumbs down').click();
  button(root.querySelector('[role="dialog"]'), 'Send review').click();
  expect(card(root).classList.contains('sent')).toBe(true);
  expect(card(root).querySelector('.pill [aria-hidden]')).not.toBeNull();
  expect(card(root).querySelector('.pill').getAttribute('aria-label')).toBe('Thumbs down');
  for (const words of ['Reworking', 'Going live', 'Approved']) expect(card(root).textContent).not.toContain(words);
  expect(card(root).querySelector('[role="progressbar"], input, .send')).toBeNull();
});

it('keeps the steps after the review on the chat blue (preference context-accent-colour)', () => {
  // Kevin 2026-11-27: "single blue for all chat elements"; state shows by icon and words, not by colour. The review
  // itself has the colours he approved later for it, 2026-12-20: orange round, green thumbs up and send, red down.
  const offAccent = '.pill.you, .pill.done, .pill.fail, .btn.warn, .btn.go, .btn.danger, .orb.go, .msg.me';
  const root = preview(FILE);
  for (const state of ['Working', 'Promoting', 'Live', 'Failed']) {
    pick(root, 'Review state', state);
    expect(card(root).querySelectorAll(offAccent), state).toHaveLength(0);
  }
});
