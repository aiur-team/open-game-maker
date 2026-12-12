import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { exportResponseSchema } from '@ogm/contracts/handheld';
import type { ExportCompat } from '@ogm/contracts/handheld';
import { afterEach, expect, it, vi } from 'vitest';

import exportResponse from '../../../../../packages/contracts/fixtures/handheld/export-response.json';
import { ExportSheet } from './ExportSheet';
import { InstallGuide } from './InstallGuide';

const buildId = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const allowed = { allowed: true, blockers: [] };
const compat: ExportCompat = {
  target: 'miyoo-mini',
  buildId,
  compatible: true,
  canShare: true,
  firmwares: ['spruce', 'minui'],
  defaultFirmware: 'spruce',
  checks: [
    { key: 'kind', ok: true },
    { key: 'size', ok: true, bytes: 1024 },
    { key: 'rights', ok: true, modes: { personal: allowed, shareable: allowed } },
  ],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it.each([
  { reason: 'Requires keyboard', label: 'Requires keyboard', requires3d: false, suggestDeck: false },
  {
    reason: 'Requires keyboard',
    label: 'Requires keyboard',
    requires3d: true,
    deckRequirements: ['webgl2', 'keyboard'] as const,
    suggestDeck: false,
  },
  {
    reason: 'Requires webgl2',
    label: 'Needs 3D graphics',
    requires3d: true,
    deckRequirements: ['webgl2', 'keyboard'] as const,
    suggestDeck: false,
  },
  {
    reason: 'No published Mini package',
    label: 'Needs 3D graphics',
    requires3d: true,
    suggestDeck: true,
  },
])('shows the Deck suggestion for $reason: $suggestDeck', async (game) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        ...compat,
        compatible: false,
        canShare: false,
        checks: [{ key: 'kind', ok: false, reason: game.reason }],
      }),
    ),
  );
  render(
    <ExportSheet
      gameId="game"
      buildId={buildId}
      isOwner
      requires3d={game.requires3d}
      deckRequirements={game.deckRequirements}
      isGbaRom={false}
      onBack={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  expect(await screen.findByText(game.label)).toBeVisible();
  const suggestion = screen.queryByRole('button', { name: 'Steam Deck' });
  if (game.suggestDeck) expect(suggestion).toBeVisible();
  else expect(suggestion).toBeNull();
});

it('keeps the controller focused on the right-hand device at the edge of the row', () => {
  render(<ExportSheet gameId="game" buildId={buildId} isOwner requires3d={false} isGbaRom={false} onBack={vi.fn()} />);
  const devices = within(screen.getByRole('group', { name: 'Device' })).getAllByRole('button');
  devices.forEach((device, index) => Object.defineProperty(device, 'offsetTop', { value: Math.floor(index / 2) }));
  const [mini, deck] = devices;

  fireEvent.keyDown(mini!, { key: 'ArrowRight' });
  expect(deck).toHaveFocus();
  fireEvent.keyDown(deck!, { key: 'ArrowRight' });
  expect(deck).toHaveFocus();
});

it('keeps the selected mode and firmware when going back after a download', async () => {
  const clickDownload = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const result = {
    ...exportResponse,
    buildId,
    mode: 'shareable',
    firmware: 'minui',
    includesPairing: false,
    fileName: 'pocket-dash-1.2.0-minui-shareable.zip',
  };
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValueOnce(Response.json(compat)).mockResolvedValueOnce(Response.json(result)),
  );
  render(
    <ExportSheet
      gameId={result.gameId}
      buildId={buildId}
      isOwner
      requires3d={false}
      isGbaRom={false}
      onBack={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Shareable' }));
  fireEvent.click(screen.getByRole('button', { name: 'Card system: spruceOS' }));
  fireEvent.click(screen.getByRole('button', { name: 'MinUI' }));
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  expect(await screen.findByRole('list', { name: 'Installation steps' })).toBeVisible();
  expect(clickDownload).toHaveBeenCalledOnce();

  fireEvent.keyDown(screen.getByRole('button', { name: 'Back' }), { key: 'Escape' });
  expect(screen.getByRole('button', { name: 'Shareable' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Card system: MinUI' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Download' })).toHaveFocus();
});

it('tells native GBA players to keep their saves and identifies a private pairing file', () => {
  const result = exportResponseSchema.parse(exportResponse);
  const { rerender } = render(<InstallGuide result={result} isGbaRom />);

  expect(screen.getByText('Skip replacing existing .sav or .srm files.')).toBeVisible();
  expect(screen.getByText('Private pairing file')).toBeVisible();
  expect(screen.queryByText('Pairs to you')).toBeNull();

  rerender(<InstallGuide result={result} />);
  expect(screen.getByText('Pairs to you')).toBeVisible();

  rerender(<InstallGuide result={{ ...result, mode: 'shareable', includesPairing: false }} isGbaRom />);
  expect(screen.queryByText('Private pairing file')).toBeNull();
});

it('retries a rate-limited export with the selected mode and card system', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () => Response.json(compat))
    .mockImplementation(async () => Response.json({ error: 'rate_limited' }, { status: 429 }));
  vi.stubGlobal('fetch', fetch);
  render(<ExportSheet gameId="game" buildId={buildId} isOwner requires3d={false} isGbaRom={false} onBack={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Shareable' }));
  fireEvent.click(screen.getByRole('button', { name: 'Card system: spruceOS' }));
  fireEvent.click(
    within(screen.getByRole('group', { name: 'Card system options' })).getByRole('button', { name: 'MinUI' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await screen.findByRole('alert');

  const archiveRequest = expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ target: 'miyoo-mini', mode: 'shareable', firmware: 'minui' }),
  });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/v1/games/game/exports', archiveRequest);
  expect(fetch).toHaveBeenNthCalledWith(3, '/api/v1/games/game/exports', archiveRequest);
});
