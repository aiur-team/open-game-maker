// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { resolve } from 'node:path';

import { preview } from './test-preview.mjs';
import { readCanvas } from './tools/canvas-registry.mjs';

function click(root, label) {
  const button = [...root.querySelectorAll('button')].find((item) => item.textContent.trim() === label);
  expect(button, label).toBeDefined();
  button.click();
}

function press(root, label) {
  const button = root.querySelector(`button[aria-label="${label}"]`);
  expect(button, label).not.toBeNull();
  button.click();
}

it('registers one board with an inline review and a shared composer', () => {
  const canvas = readCanvas(resolve(import.meta.dirname, 'project'));
  expect(canvas.boards['AppChatEmbeddedReview.dc.html']?.page).toBe('review');

  const root = preview('AppChatEmbeddedReview.dc.html');
  // The header names the task with its preview image.
  expect(root.querySelector('header .task-thumb')?.getAttribute('src')).toBeTruthy();
  expect(root.querySelector('header h1').textContent.trim()).toBe('Widen the forest bend');
  const log = root.querySelector('[role="log"]');
  expect(log.querySelectorAll('[aria-label^="Choose "]')).toHaveLength(2);
  expect(log.querySelector('[aria-label="Choose B"]').getAttribute('aria-pressed')).toBe('true');
  // Each option has its own thumbs-up and Play; the thumbs-up follows the pick.
  for (const option of ['A', 'B']) {
    expect(log.querySelector(`button[aria-label="Play ${option}"]`)).not.toBeNull();
    expect(log.querySelector(`button.thumb[aria-label="Thumbs up ${option}"]`)).not.toBeNull();
  }
  expect(log.querySelector('[aria-label="Thumbs up B"]').getAttribute('aria-pressed')).toBe('true');
  log.querySelector('[aria-label="Thumbs up A"]').click();
  expect(root.querySelector('[aria-label="Choose A"]').getAttribute('aria-pressed')).toBe('true');
  expect(root.querySelector('[aria-label="Thumbs up A"]').getAttribute('aria-pressed')).toBe('true');
  expect(root.querySelector('[aria-label="Thumbs up B"]').getAttribute('aria-pressed')).toBe('false');
  root.querySelector('[aria-label="Thumbs up B"]').click();
  expect(log.querySelector('input[aria-label="Review note"]')).not.toBeNull();
  // Send is an icon button; its label is for assistive technology only.
  const send = root.querySelector('[role="log"] button.go[aria-label="Send B"]');
  expect(send).not.toBeNull();
  expect(send.textContent.trim()).toBe('');
  expect(root.querySelector('[role="log"]').textContent).not.toContain('Send B');
  // The recycle button asks for another round.
  const recycle = root.querySelector('[role="log"] button.recycle[aria-label="Another round"]');
  expect(recycle.getAttribute('aria-pressed')).toBe('false');
  recycle.click();
  expect(root.querySelector('button.recycle').getAttribute('aria-pressed')).toBe('true');
  // The message bar stays hidden while a request is open.
  expect(root.querySelector('input[aria-label="Message"]')).toBeNull();
  expect(root.querySelector('[role="log"] button[aria-label="Collapse request"]')).not.toBeNull();
  expect(root.querySelector('[role="log"] button[aria-label="Reply to Round 2"]')).not.toBeNull();
});

it('collapses the open request so the message bar returns, and expands it again', () => {
  const root = preview('AppChatEmbeddedReview.dc.html', {}, document);
  press(root, 'Collapse request');
  expect(root.querySelector('[aria-label="Choose B"]')).toBeNull();
  expect(root.querySelector('input[aria-label="Message"]')).not.toBeNull();
  expect(document.activeElement.getAttribute('aria-label')).toBe('Expand request');
  expect(root.querySelector('.rv-strip').textContent).toContain('Which bend reads better?');
  press(root, 'Expand request');
  expect(root.querySelector('[aria-label="Choose B"]').getAttribute('aria-pressed')).toBe('true');
  expect(root.querySelector('input[aria-label="Message"]')).toBeNull();
  click(root, 'Collapsed');
  expect(root.querySelector('button[aria-label="Expand request"]')).not.toBeNull();
});

it('replies to an earlier round from the message bar', () => {
  const root = preview('AppChatEmbeddedReview.dc.html', {}, document);
  press(root, 'Reply to Round 2');
  const message = root.querySelector('input[aria-label="Message"]');
  expect(message).not.toBeNull();
  expect(document.activeElement).toBe(message);
  expect(root.querySelector('[role="log"] .reply-quote').textContent).toContain('Round 2');
});

it('preserves the note and selected choice through a send failure and retry', () => {
  const root = preview('AppChatEmbeddedReview.dc.html');
  const note = root.querySelector('input[aria-label="Review note"]');
  note.value = 'Keep the wider turn';
  note.dispatchEvent(new Event('input'));
  root.querySelector('[aria-label="Choose A"]').click();
  expect(root.querySelector('input[aria-label="Review note"]').value).toBe('Keep the wider turn');
  expect(root.querySelector('[aria-label="Choose A"]').getAttribute('aria-pressed')).toBe('true');

  click(root, 'Error');
  expect(root.querySelector('[role="alert"]').textContent).toContain('Could not send');
  expect(root.querySelector('input[aria-label="Review note"]').value).toBe('Keep the wider turn');
  expect(root.querySelector('[aria-label="Choose A"]').getAttribute('aria-pressed')).toBe('true');
  click(root, 'Try again');
  expect(root.querySelector('[role="status"]').textContent).toContain('Sending review');
  click(root, 'Desktop');
  expect(root.querySelector('[role="status"]').textContent).toContain('Sending review');
  click(root, 'Populated');
  expect(root.querySelector('input[aria-label="Review note"]').value).toBe('Keep the wider turn');
  press(root, 'Send A');
  expect(root.querySelector('[role="log"]').textContent).toContain('You chose A');
  expect(root.querySelector('[role="log"]').textContent).toContain('Keep the wider turn');
  expect(root.querySelector('[aria-label="Choose A"]')).toBeNull();
  click(root, 'Phone');
  expect(root.querySelector('[role="log"]').textContent).toContain('You chose A');
});

it('shows one state at a time across phone and desktop previews', () => {
  const root = preview('AppChatEmbeddedReview.dc.html');
  click(root, 'Empty');
  expect(root.querySelector('[role="log"]').textContent).toContain('No reviews waiting');
  expect(root.querySelector('[aria-label="Choose B"]')).toBeNull();
  click(root, 'Loading');
  expect(root.querySelector('[role="status"]').textContent).toContain('Loading review');
  expect(root.querySelector('[aria-label="Choose B"]')).toBeNull();
  click(root, 'Desktop');
  expect(root.querySelector('[data-screen-layout="desktop"]')).not.toBeNull();
  click(root, 'Populated');
  expect(root.querySelectorAll('[aria-label^="Choose "]')).toHaveLength(2);
});

it('keeps a note typed immediately before sending or retrying', () => {
  const root = preview('AppChatEmbeddedReview.dc.html');
  let note = root.querySelector('input[aria-label="Review note"]');
  note.value = 'Wider near the camp';
  note.dispatchEvent(new Event('input'));
  press(root, 'Send B');
  expect(root.querySelector('[role="log"]').textContent).toContain('Wider near the camp');

  click(root, 'Error');
  note = root.querySelector('input[aria-label="Review note"]');
  note.value = 'Keep both trees';
  note.dispatchEvent(new Event('input'));
  click(root, 'Try again');
  click(root, 'Populated');
  expect(root.querySelector('input[aria-label="Review note"]').value).toBe('Keep both trees');
});

it('keeps keyboard focus and offers a note dictation preview', () => {
  const root = preview('AppChatEmbeddedReview.dc.html', {}, document);
  const choice = root.querySelector('[aria-label="Choose A"]');
  choice.focus();
  choice.click();
  expect(document.activeElement.getAttribute('aria-label')).toBe('Choose A');

  const mic = root.querySelector('[aria-label="Dictate a note"]');
  expect(mic.disabled).toBe(false);
  mic.focus();
  mic.click();
  expect(document.activeElement.getAttribute('aria-label')).toBe('Stop dictating a note');
  expect(root.querySelector('input[aria-label="Review note"]').value).toContain('Wider');
  expect(root.querySelector('[role="status"]').textContent).toContain('Listening');
  root.querySelector('[aria-label="Stop dictating a note"]').click();
  expect(document.activeElement.getAttribute('aria-label')).toBe('Dictate a note');

  const empty = [...root.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Empty');
  empty.focus();
  empty.click();
  expect(document.activeElement.textContent.trim()).toBe('Empty');
});

it('keeps messages sent from the shared composer in the conversation', () => {
  const root = preview('AppChatEmbeddedReview.dc.html');
  press(root, 'Collapse request');
  const message = root.querySelector('input[aria-label="Message"]');
  message.value = 'Try another path';
  message.dispatchEvent(new Event('change'));
  root.querySelector('button[aria-label="Send"]').click();
  expect(root.querySelector('[role="log"]').textContent).toContain('Try another path');
  press(root, 'Expand request');
  press(root, 'Send B');
  const history = root.querySelector('[role="log"]').textContent;
  expect(history.indexOf('Try another path')).toBeLessThan(history.indexOf('You chose B'));
});

it('preserves the history position when the preview size changes', () => {
  const root = preview('AppChatEmbeddedReview.dc.html');
  const log = root.querySelector('[role="log"]');
  Object.defineProperties(log, { scrollHeight: { value: 1000 }, clientHeight: { value: 500 } });
  log.scrollTop = 150;
  click(root, 'Desktop');
  expect(root.querySelector('[role="log"]').scrollTop).toBe(150);
});
