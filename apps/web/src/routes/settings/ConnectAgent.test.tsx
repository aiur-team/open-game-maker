import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ConnectAgent } from './ConnectAgent';
import { externalAgentSentence } from './ConnectAgentDialog';

const account = vi.hoisted(() => ({ data: undefined as { capability: string; platformRole: string } | undefined }));
vi.mock('../../lib/api/capability', () => ({ useCapability: () => account }));
// Agents cannot sign in here; with them, AccessKey.test.tsx has the key.
vi.mock('../../lib/api/agents', () => ({ useAgents: () => ({ agents: { data: { available: false } } }) }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'test-owner' } } }) }));

const writeText = vi.fn();
beforeEach(() => {
  account.data = { capability: 'creator', platformRole: 'none' };
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const renderButton = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConnectAgent />
    </QueryClientProvider>,
  );
function open() {
  renderButton();
  fireEvent.click(screen.getByRole('button', { name: 'Connect an agent' }));
  return screen.getByRole('dialog', { name: 'Connect an agent' });
}

it('names the public site and this instance, or this instance alone where there is no site', () => {
  expect(externalAgentSentence('https://site.example.test', 'https://app.example.test')).toBe(
    'Read https://site.example.test/agent and build a game with me on app.example.test.',
  );
  expect(externalAgentSentence('', 'https://app.example.test')).toBe(
    'Read https://app.example.test/agent.md and build a game with me on app.example.test.',
  );
});

it('takes the site from the build settings', () => {
  vi.stubEnv('VITE_SITE_ORIGIN', 'https://site.example.test');
  expect(open()).toHaveTextContent(externalAgentSentence('https://site.example.test', window.location.origin));
});

it('holds the sentence and one button, which copies it and says so', async () => {
  const dialog = open();
  const sentence = externalAgentSentence('', window.location.origin);
  expect(within(dialog).getByText(sentence)).toBeVisible();
  expect(
    within(dialog)
      .getAllByRole('button')
      .map((button) => button.textContent),
  ).toEqual(['', 'Copy']);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
  // At once, in the tap itself: Safari refuses a later write.
  expect(writeText).toHaveBeenCalledExactlyOnceWith(sentence);
  expect(await within(dialog).findByRole('button', { name: 'Copied' })).toBeVisible();
});

it.each(['refused', 'missing'])('selects the sentence when the clipboard is %s', async (clipboard) => {
  if (clipboard === 'refused') writeText.mockRejectedValue(new Error('denied'));
  else vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: undefined }));
  const dialog = open();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
  await vi.waitFor(() =>
    expect(window.getSelection()?.toString()).toBe(externalAgentSentence('', window.location.origin)),
  );
  expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeVisible();
});

it('closes on a tap outside and on Escape, which a controller sends for back', () => {
  const dialog = open();
  fireEvent.click(dialog.parentElement!);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Connect an agent' }));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each([
  ['an admin who is not a maker', { capability: 'player', platformRole: 'admin' }, true],
  ['a person who may only play', { capability: 'player', platformRole: 'none' }, false],
  ['an account not read yet', undefined, false],
])('for %s', (_who, data, shown) => {
  account.data = data;
  renderButton();
  expect(screen.queryAllByRole('button', { name: 'Connect an agent' })).toHaveLength(shown ? 1 : 0);
});
