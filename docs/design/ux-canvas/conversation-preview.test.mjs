// @vitest-environment jsdom
import { expect, it } from 'vitest';

import { preview } from './test-preview.mjs';

function clickPreviewButton(root, label) {
  const button = [...root.querySelectorAll('button')].find((element) => element.textContent.trim() === label);
  expect(button).toBeDefined();
  button.click();
}

it('lets each chat surface send and echo a greeting without opening work', () => {
  const root = preview('Conversation.dc.html');
  for (const surface of ['Editor', 'In-game', 'Games list', 'Player']) {
    clickPreviewButton(root, surface);
    const input = root.querySelector('input[placeholder="Message the agent"]');
    expect(input).not.toBeNull();
    input.value = 'Hello, Dusk Helm!';
    input.dispatchEvent(new Event('change'));
    root.querySelector('button[aria-label="Send"]').click();
    expect(root.querySelector('[role="log"] .msg.me')?.textContent).toBe('Hello, Dusk Helm!');
    expect(root.querySelector('[role="log"] .msg.a')?.textContent).toContain('Hi!');
    expect(root.querySelector('[role="log"] a[href="TicketChat.dc.html"]')).toBeNull();
  }
  expect(root.textContent).toContain('Private player chat');
  expect(root.textContent).not.toContain('Work decision');
  expect(root.querySelector('a[href="BugReport.dc.html"]')?.textContent).toBe('Report a bug');
});

it('distinguishes agent-created work, send failure, voice silence and saved history', () => {
  const root = preview('Conversation.dc.html');
  expect(root.querySelectorAll('[aria-label="Conversation scenario"] button')).toHaveLength(5);
  expect(root.querySelector('[aria-label="Work decision examples"]')).toBeNull();
  clickPreviewButton(root, 'Work decision');
  expect(root.querySelector('[role="log"] a[href="TicketChat.dc.html"]')).toBeNull();
  clickPreviewButton(root, 'Work refused');
  expect(root.querySelector('[role="log"] a[href="TicketChat.dc.html"]')).toBeNull();
  clickPreviewButton(root, 'Voice silence');
  expect(root.querySelector('[role="log"] a[href="TicketChat.dc.html"]')).toBeNull();
  expect(root.querySelector('button[aria-label="Send"]').disabled).toBe(true);
  expect(root.querySelector('[role="log"] .msg.me')).toBeNull();
  clickPreviewButton(root, 'Delivery');
  expect(root.querySelector('[role="status"]')?.textContent).toContain('Loading conversation');
  expect(root.querySelector('[role="log"] .msg.me')).toBeNull();
  clickPreviewButton(root, 'Work decision');
  clickPreviewButton(root, 'Queue change');
  expect(root.querySelector('[role="log"] a[href="TicketChat.dc.html"]')?.getAttribute('aria-label')).toBe(
    'Open queued work: Forest road',
  );
  clickPreviewButton(root, 'Delivery');
  clickPreviewButton(root, 'Send failed');
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('Message could not be sent');
  clickPreviewButton(root, 'Retry message');
  expect(root.querySelector('[role="log"] .msg.a')?.textContent).toContain('Hi!');
  clickPreviewButton(root, 'Delivery');
  clickPreviewButton(root, 'Reconnecting');
  expect(root.querySelector('[role="status"]')?.textContent).toContain('Your conversation is saved');
  expect(root.querySelector('[role="log"] .msg.me')?.textContent).toBe('Hi');
});

it('offers a way back to the latest message only while the reader is scrolled up', () => {
  const root = preview('Conversation.dc.html');
  expect(root.querySelector('button[aria-label="Scroll to latest"]')).toBeNull();
  clickPreviewButton(root, 'Scrolled up');
  expect(root.querySelectorAll('[role="log"] .msg.me').length).toBeGreaterThan(3);
  expect(root.querySelector('.chat-foot button[aria-label="Scroll to latest"]')).not.toBeNull();
  clickPreviewButton(root, 'Delivery');
  expect(root.querySelector('button[aria-label="Scroll to latest"]')).toBeNull();
});

it('links the new conversation preview without turning the new-game composer into a build action', () => {
  expect(preview('AgentChat.dc.html').querySelector('a[href="Conversation.dc.html"]')).toBeTruthy();
  expect(preview('TicketChat.dc.html').querySelector('a[href="Conversation.dc.html"]')).toBeTruthy();
  const newGame = preview('NewGameChat.dc.html');
  expect(newGame.querySelector('a[href="BuildOrder.dc.html"]')?.textContent).toBe('Make the plan');
  expect(newGame.textContent).toContain('Your conversation is saved');
});
