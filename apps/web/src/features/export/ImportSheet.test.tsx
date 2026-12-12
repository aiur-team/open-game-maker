import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { KnownDeviceImport } from '../../lib/api/devices';
import { ImportSheet } from './ImportSheet';
import { readCardImport } from './card-files';

vi.mock('./card-files', async (load) => ({
  ...(await load<typeof import('./card-files')>()),
  readCardImport: vi.fn(),
}));

const deviceId = 'dev_01JF0000000000000000000000';
const card = { body: '{"sanitized":true}\n', name: 'Travel Miyoo' };
const unknown = { device: { deviceId, publicKey: 'fixture-public-key', known: false } };
const preview: KnownDeviceImport = {
  device: { deviceId, name: card.name, known: true },
  summary: {
    scores: 14,
    newScores: 14,
    newBests: [],
    duplicates: 0,
    flagged: 0,
    savesApplied: 2,
    saveConflicts: 1,
    unsupported: 0,
  },
  profiles: [{ profileId: 'prf_mia', name: 'Mia', mappedToMe: false }],
  results: [],
};

function chooseFolder() {
  fireEvent.change(screen.getByLabelText('Choose OGM folder'), {
    target: { files: [new File([], 'device.json')] },
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('links, rechecks after mapping a profile, imports and reports a repeated card', async () => {
  vi.mocked(readCardImport).mockResolvedValue(card);
  const linked = vi.fn();
  const close = vi.fn();
  let isLinked = false;
  let imported = false;
  let mappedToMe = false;
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/link')) {
      isLinked = true;
      return Response.json({
        device: preview.device,
        pairJson: { v: 1, claimToken: 'synthetic', apiBase: 'https://example.test', expiresAt: '', account: 'Mia' },
      });
    }
    if (init.method === 'PATCH') {
      mappedToMe = true;
      return Response.json({});
    }
    if (!isLinked) return Response.json(unknown);
    if (imported) {
      return Response.json({
        ...preview,
        summary: { ...preview.summary, newScores: 0, savesApplied: 0, saveConflicts: 0, duplicates: 17 },
      });
    }
    if (!url.includes('dryRun')) imported = true;
    return Response.json({ ...preview, profiles: [{ ...preview.profiles[0], mappedToMe }] });
  });
  vi.stubGlobal('fetch', fetch);

  const { unmount } = render(<ImportSheet userId="owner" onClose={close} onLinked={linked} />);
  const dialog = screen.getByRole('dialog', { name: 'Import from a card' });
  expect(within(dialog).getByRole('button', { name: 'Back' })).toHaveFocus();
  chooseFolder();
  const link = await within(dialog).findByRole('button', { name: 'Link to me' });
  expect(within(dialog).getByText('Not linked')).toBeVisible();
  expect(within(dialog).queryByRole('button', { name: 'Import' })).toBeNull();
  fireEvent.click(link);
  const importButton = await within(dialog).findByRole('button', { name: 'Import' });
  expect(within(dialog).getByText('14')).toBeVisible();
  expect(within(dialog).getByText('3')).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Download pair.json' })).toBeVisible();
  expect(linked).toHaveBeenCalledOnce();

  fireEvent.click(within(dialog).getByRole('button', { name: /Players/ }));
  const map = within(dialog).getByRole('switch', { name: 'This is me: Mia' });
  fireEvent.click(map);
  await within(dialog).findByRole('switch', { name: 'This is me: Mia', checked: true });
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/me/devices/${deviceId}/profiles/prf_mia`,
    expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ userId: 'owner', name: 'Mia' }) }),
  );
  fireEvent.click(importButton);
  expect(await within(dialog).findByText('Import complete')).toBeVisible();
  expect(within(dialog).getByText('1 save kept as a copy. Open the game’s Saves to choose.')).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(
    '/api/v1/me/device-imports',
    expect.objectContaining({ method: 'POST', body: card.body }),
  );
  fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
  expect(close).toHaveBeenCalledOnce();
  unmount();

  render(<ImportSheet userId="owner" onClose={close} onLinked={linked} />);
  chooseFolder();
  expect(await screen.findByText('Nothing new')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
});

it('shows the other-account message and still allows another card to be selected', async () => {
  vi.mocked(readCardImport).mockResolvedValue(card);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ error: 'device_paired_elsewhere' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json(unknown));
  vi.stubGlobal('fetch', fetch);
  render(<ImportSheet userId="owner" onClose={vi.fn()} onLinked={vi.fn()} />);
  chooseFolder();
  expect(await screen.findByRole('alert')).toHaveTextContent('This device belongs to another OGM account.');
  chooseFolder();
  expect(await screen.findByRole('button', { name: 'Link to me' })).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('lets the owner link again when a device was removed before import', async () => {
  vi.mocked(readCardImport).mockResolvedValue(card);
  const pairJson = {
    v: 1,
    claimToken: 'first-fixture',
    apiBase: 'https://example.test',
    expiresAt: '',
    account: 'Mia',
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(unknown))
    .mockResolvedValueOnce(Response.json({ device: preview.device, pairJson }))
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json(unknown))
    .mockResolvedValueOnce(
      Response.json({ device: preview.device, pairJson: { ...pairJson, claimToken: 'second-fixture' } }),
    )
    .mockResolvedValueOnce(Response.json(preview));
  vi.stubGlobal('fetch', fetch);

  render(<ImportSheet userId="owner" onClose={vi.fn()} onLinked={vi.fn()} />);
  chooseFolder();
  fireEvent.click(await screen.findByRole('button', { name: 'Link to me' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Import' }));

  const linkAgain = await screen.findByRole('button', { name: 'Link to me' });
  expect(screen.queryByRole('button', { name: 'Download pair.json' })).toBeNull();
  fireEvent.click(linkAgain);
  expect(await screen.findByRole('button', { name: 'Import' })).toBeVisible();
  expect(fetch.mock.calls.map(([url]) => url).filter((url) => url.endsWith('/link'))).toHaveLength(2);
});

it('rechecks counts before enabling import when a player mapping succeeds but preview fails', async () => {
  vi.mocked(readCardImport).mockResolvedValue(card);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json(preview));
  vi.stubGlobal('fetch', fetch);

  render(<ImportSheet userId="owner" onClose={vi.fn()} onLinked={vi.fn()} />);
  chooseFolder();
  fireEvent.click(await screen.findByRole('button', { name: /Players/ }));
  fireEvent.click(screen.getByRole('switch', { name: 'This is me: Mia' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not update the preview.');
  expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check card' }));
  expect(await screen.findByRole('button', { name: 'Import' })).toBeVisible();
  expect(fetch).toHaveBeenLastCalledWith(
    '/api/v1/me/device-imports?dryRun=1',
    expect.objectContaining({ method: 'POST', body: card.body }),
  );
});
