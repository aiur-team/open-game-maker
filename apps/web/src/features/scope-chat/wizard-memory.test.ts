import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ScopeChoices } from '@ogm/contracts';
import { ApiError } from '../../lib/api/client';
import { resumingTransport } from './resuming-transport';
import { scopeTransport, type ScopeSessionResponse } from './transport';
import { keptStep, wizardMemory } from './wizard-memory';

const adventure = { genre: 'Adventure' } as ScopeChoices;
const refreshed = () => wizardMemory('kevin', true);

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it('gives a refresh its answers back, but not a new visit, another account or a wizard that was left', () => {
  const memory = wizardMemory('kevin', false);
  memory.write('camera', 'iso');
  expect(refreshed().read('camera')).toBe('iso');
  expect(wizardMemory('kevin', false).read('camera')).toBeUndefined();
  expect(wizardMemory('someone-else', true).read('camera')).toBeUndefined();
  memory.forget();
  expect(refreshed().read('camera')).toBeUndefined();
});

it('brings back a wizard closed with the app, at its step, for a week (#3256)', () => {
  const memory = wizardMemory('kevin', false);
  memory.write('camera', 'iso');
  memory.write('step', 'players');
  expect(keptStep('kevin')).toBe('players');
  expect(keptStep('someone-else')).toBeUndefined();
  expect(refreshed().read('camera')).toBe('iso');
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 24 * 60 * 60 * 1000);
  expect(keptStep('kevin')).toBeUndefined();
  expect(refreshed().read('camera')).toBeUndefined();
});

it('keeps every answer or none, so a full store cannot bring back half a game', () => {
  const memory = wizardMemory('kevin', false);
  memory.write('choices', adventure);
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  memory.write('fonts', { display: 'Lilita One' });
  expect(refreshed().read('choices')).toBeUndefined();
  full.mockRestore();
  memory.write('camera', 'iso');
  expect(refreshed().read('choices')).toEqual(adventure);
  expect(refreshed().read('fonts')).toEqual({ display: 'Lilita One' });
});

function drafts(session: Promise<Partial<ScopeSessionResponse>>) {
  const create = vi.spyOn(scopeTransport, 'createSession');
  for (const id of ['d_1', 'd_2', 'd_3']) create.mockResolvedValueOnce({ sessionId: id, jobId: `draft:${id}` });
  const read = vi.spyOn(scopeTransport, 'getSession').mockReturnValue(session as Promise<ScopeSessionResponse>);
  const abandon = vi.spyOn(scopeTransport, 'abandonSession').mockResolvedValue(undefined);
  return { create, read, abandon };
}
const talk = (transport: ReturnType<typeof resumingTransport>, choices = adventure) =>
  transport.createSession('new-draft', choices);

it('goes on in the same draft after a refresh, once', async () => {
  const { create, read } = drafts(Promise.resolve({ status: 'open', chatJobId: 'draft:d_1' }));
  await talk(resumingTransport(wizardMemory('kevin', false)));
  const transport = resumingTransport(refreshed());
  await expect(talk(transport)).resolves.toEqual({ sessionId: 'd_1', jobId: 'draft:d_1' });
  expect(read).toHaveBeenCalledExactlyOnceWith('new-draft', 'd_1');
  expect(create).toHaveBeenCalledTimes(1);
  // "Try again" on a lost conversation asks for a new one.
  await expect(talk(transport)).resolves.toMatchObject({ sessionId: 'd_2' });
});

it('starts again with changed picks and closes the draft they replace', async () => {
  const { read, abandon } = drafts(Promise.resolve({}));
  await talk(resumingTransport(wizardMemory('kevin', false)));
  const changed = { genre: 'Puzzle' } as ScopeChoices;
  await expect(talk(resumingTransport(refreshed()), changed)).resolves.toMatchObject({ sessionId: 'd_2' });
  expect(read).not.toHaveBeenCalled();
  expect(abandon).toHaveBeenCalledExactlyOnceWith('new-draft', 'd_1');
});

it.each([
  ['closed', () => Promise.resolve({ status: 'abandoned' as const })],
  ['expired', () => Promise.reject(new ApiError(404, { error: 'draft_not_found' }))],
])('starts a new draft when the kept one is %s', async (_case, session) => {
  drafts(session());
  await talk(resumingTransport(wizardMemory('kevin', false)));
  await expect(talk(resumingTransport(refreshed()))).resolves.toMatchObject({ sessionId: 'd_2' });
});

it.each([
  ['a connection that fails for a moment', new TypeError('offline')],
  ['a missing sign-in', new ApiError(401, { error: 'fresh_sign_in_required' })],
])('does not give the conversation up for %s', async (_case, error) => {
  const { create, read } = drafts(Promise.reject(error));
  await talk(resumingTransport(wizardMemory('kevin', false)));
  const transport = resumingTransport(refreshed());
  await expect(talk(transport)).rejects.toBe(error);
  read.mockResolvedValue({ status: 'agreed', chatJobId: 'draft:d_1' } as ScopeSessionResponse);
  await expect(talk(transport)).resolves.toMatchObject({ sessionId: 'd_1' });
  expect(create).toHaveBeenCalledTimes(1);
});
