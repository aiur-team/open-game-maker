import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { SettingsAgents } from './SettingsAgents';
import { externalAgentSentence, SettingsExternalAgents, withAccessKey } from './SettingsExternalAgents';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'test-owner' } } }) }));
vi.mock('../../lib/api/capability', () => ({
  useCapability: () => ({ data: { capability: 'creator', platformRole: 'none' } }),
}));
vi.mock('../../features/build-chat/ChatSignIn', () => ({
  ChatSignIn: ({ onFinish }: { onFinish(confirmed: boolean): void }) => (
    <button onClick={() => onFinish(true)}>Confirm it is me</button>
  ),
}));

const KEY = `oga1.agt_01JF0000000000000000000000.${'A'.repeat(43)}`;
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', 'x-ogm-user-id': 'test-owner' },
  });

let query: QueryClient;
let answers: (() => Response)[];
const copied: string[] = [];
const made = vi.fn();
const writeText = vi.fn();
beforeEach(() => {
  query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  answers = [];
  copied.length = 0;
  made.mockReset();
  writeText.mockReset().mockImplementation(async (text: string) => void copied.push(text));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== 'POST') return json({ agents: [] });
      made(JSON.parse(init.body as string), new Headers(init.headers).get('x-ogm-expected-user-id'));
      return (answers.shift() ?? (() => json({ token: KEY, agentId: 'agt_x', expiresAt: 'later' }, 201)))();
    }),
  );
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(readonly data: Record<string, Promise<Blob>>) {}
    },
  );
  const write = async ([item]: { data: Record<string, Promise<Blob>> }[]) => {
    copied.push(await (await item!.data['text/plain']!).text());
  };
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { write, writeText } }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openIn(place: 'agents' | 'external') {
  render(
    <QueryClientProvider client={query}>
      <MemoryRouter>{place === 'agents' ? <SettingsAgents /> : <SettingsExternalAgents />}</MemoryRouter>
    </QueryClientProvider>,
  );
  if (place === 'agents') fireEvent.click(await screen.findByRole('button', { name: 'Create access key' }));
  else {
    fireEvent.click(screen.getByRole('button', { name: 'External agent support' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy with key' }));
  }
  return screen.getByRole('dialog', { name: 'Access key' });
}
const create = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create and copy' }));

it('makes a named key in Settings > Agents, copies it, and forgets it once closed', async () => {
  const dialog = await openIn('agents');
  expect(made).not.toHaveBeenCalled();
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Name' }), { target: { value: 'Night builder' } });
  create(dialog);
  expect(await within(dialog).findByText(KEY)).toBeVisible();
  expect(made).toHaveBeenCalledExactlyOnceWith({ name: 'Night builder' }, 'test-owner');
  expect(copied).toEqual([KEY]);
  expect(await within(dialog).findByRole('button', { name: 'Copied' })).toBeVisible();
  // A tap beside the window must not lose a key that is shown once.
  fireEvent.click(dialog.parentElement!);
  expect(within(dialog).getByText(KEY)).toBeVisible();

  fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.body.innerHTML).not.toContain('oga1.');
  const cached = [query.getQueryCache().getAll(), query.getMutationCache().getAll()].flat().map(({ state }) => state);
  expect(JSON.stringify(cached)).not.toContain('oga1.');
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain('oga1.');
  fireEvent.click(screen.getByRole('button', { name: 'Create access key' }));
  expect(screen.getByRole('dialog')).not.toHaveTextContent('oga1.');
});

it('copies the prompt with a key made at that moment', async () => {
  const dialog = await openIn('external');
  create(dialog);
  const prompt = withAccessKey(externalAgentSentence('', window.location.origin), KEY);
  expect(await within(dialog).findByText(prompt)).toBeVisible();
  expect(prompt).toContain('gm login --key');
  expect(copied).toEqual([prompt]);
});

it('asks for the sign-in again when it is old, and then makes the key', async () => {
  answers = [() => json({ error: 'fresh_sign_in_required' }, 401)];
  const dialog = await openIn('agents');
  create(dialog);
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Confirm it is me' }));
  expect(await within(dialog).findByText(KEY)).toBeVisible();
  expect(made).toHaveBeenCalledTimes(2);
});

it.each([
  [429, 'Too many keys. Try again in an hour.'],
  [503, 'Could not create the key. Try again.'],
])('says so when the server answers %s, and can be tried again', async (status, words) => {
  answers = [() => json({ error: 'no' }, status)];
  const dialog = await openIn('agents');
  create(dialog);
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(words);
  create(dialog);
  expect(await within(dialog).findByText(KEY)).toBeVisible();
});

it('shows the key while the browser still asks whether it may copy', async () => {
  const write = () => new Promise(() => {});
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { write, writeText } }));
  const dialog = await openIn('agents');
  create(dialog);
  expect(await within(dialog).findByText(KEY)).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeVisible();
});

it('shows the key with a button to copy it when the clipboard refused', async () => {
  vi.stubGlobal('ClipboardItem', undefined);
  writeText.mockRejectedValueOnce(new Error('denied'));
  const dialog = await openIn('agents');
  create(dialog);
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(copied).toEqual([KEY]));
});
