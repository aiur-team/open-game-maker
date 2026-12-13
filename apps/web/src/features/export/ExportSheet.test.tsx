import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CreateReport } from '@ogm/contracts';
import { exportResponseSchema } from '@ogm/contracts/handheld';
import type { ExportCompat } from '@ogm/contracts/handheld';
import { afterEach, expect, it, vi } from 'vitest';

import exportResponse from '../../../../../packages/contracts/fixtures/handheld/export-response.json';
import { captureError } from '../bug-report';
import { ExportSheet } from './ExportSheet';
import { GameExportDialog } from './GameExportDialog';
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

const restrictedAsset = { kind: 'rights', pack: 'Retro Battle Music', reason: 'No redistribution' } as const;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('files the full report for the selected build using controller navigation', async () => {
  captureError(new Error('An earlier error from another game'));
  const { gameId } = exportResponse;
  const description = 'x'.repeat(2000);
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== '/api/v1/reports') {
      return Response.json({ error: 'rights_check_unavailable' }, { status: 503 });
    }
    const report = CreateReport.safeParse(JSON.parse(String(init?.body)));
    return report.success ? Response.json({ reportId: 'report' }) : Response.json({}, { status: 400 });
  });
  vi.stubGlobal('fetch', fetch);
  render(
    <GameExportDialog
      gameId={gameId}
      buildId={buildId}
      isOwner
      requires3d={false}
      isGbaRom={false}
      onClose={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Report a problem' }));
  const field = screen.getByRole('textbox', { name: 'Describe the issue' });
  const back = screen.getByRole('button', { name: 'Back' });
  fireEvent.change(field, { target: { value: description } });
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  expect(back).toHaveFocus();

  const send = screen.getByRole('button', { name: 'Send' });
  fireEvent.keyDown(back, { key: 'ArrowDown' });
  expect(send).toHaveFocus();
  fireEvent.keyDown(send, { key: 'Enter' });

  expect(await screen.findByRole('button', { name: 'Close' })).toBeVisible();
  expect(back).toHaveFocus();
  const report = JSON.parse(String(fetch.mock.calls[1]?.[1]?.body));
  expect(report).toMatchObject({
    gameId,
    buildHash: buildId,
    text: description,
  });
  expect(report).not.toHaveProperty('error');
});

it('wraps keyboard focus within the export report when its draft is empty', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ error: 'rights_check_unavailable' }, { status: 503 })),
  );
  render(
    <GameExportDialog gameId="game" buildId={buildId} isOwner requires3d={false} isGbaRom={false} onClose={vi.fn()} />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Report a problem' }));
  const dialog = within(screen.getByRole('dialog', { name: 'File a bug' }));
  const description = dialog.getByRole('textbox', { name: 'Describe the issue' });
  const back = dialog.getByRole('button', { name: 'Back' });
  expect(description).toHaveFocus();
  expect(dialog.getByRole('button', { name: 'Send' })).toBeDisabled();

  fireEvent.keyDown(description, { key: 'Tab' });
  expect(back).toHaveFocus();
  fireEvent.keyDown(back, { key: 'Tab', shiftKey: true });
  expect(description).toHaveFocus();
});

it.each([
  { reason: 'Requires keyboard', label: 'Requires keyboard', requires3d: false, suggestDeck: false },
  { reason: 'Requires webgl2', label: 'Requires WebGL 2', requires3d: false, suggestDeck: true },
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

it.each([true, false])('shows personal-use restrictions before downloading (owner: %s)', async (isOwner) => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        ...compat,
        canShare: false,
        checks: [
          ...compat.checks.filter((check) => check.key !== 'rights'),
          {
            key: 'rights',
            ok: false,
            modes: { personal: allowed, shareable: { allowed: false, blockers: [restrictedAsset] } },
          },
        ],
      }),
    )
    .mockResolvedValueOnce(Response.json({ ...exportResponse, buildId }));
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(
    <ExportSheet
      gameId={exportResponse.gameId}
      buildId={buildId}
      isOwner={isOwner}
      requires3d={false}
      isGbaRom={false}
      onBack={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  expect(await screen.findByText('Personal use only', { exact: true })).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Personal use only');
  expect(screen.getByText('Some assets are not licensed for publishing or resale')).toBeVisible();
  if (isOwner) expect(screen.getByText(restrictedAsset.pack)).toBeVisible();
  else expect(screen.queryByText(restrictedAsset.pack)).toBeNull();
  expect(screen.queryByRole('button', { name: /Shareable|For my devices/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  expect(await screen.findByRole('list', { name: 'Installation steps' })).toBeVisible();
  expect(fetch.mock.calls[1]?.[1]?.body).toBe(
    JSON.stringify({ target: 'miyoo-mini', mode: 'personal', firmware: 'spruce', expectedBuildId: buildId }),
  );
});

it('asks the player to reselect the game when the checked build is replaced', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(compat))
    .mockResolvedValueOnce(Response.json({ error: 'export_build_changed' }, { status: 409 }));
  vi.stubGlobal('fetch', fetch);
  const clickDownload = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<ExportSheet gameId="game" buildId={buildId} isOwner requires3d={false} isGbaRom={false} onBack={vi.fn()} />);

  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('The published game changed. Select the game again.');
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(clickDownload).not.toHaveBeenCalled();
});

it('shows updated personal blockers without offering another download', async () => {
  const blocker = { ...restrictedAsset, reason: 'Personal exports are no longer allowed' };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(compat))
    .mockResolvedValueOnce(
      Response.json(
        { error: 'export_blocked', message: 'Export blocked', details: { blockers: [blocker] } },
        { status: 409 },
      ),
    );
  vi.stubGlobal('fetch', fetch);
  render(
    <ExportSheet
      gameId="game"
      buildId={buildId}
      isOwner={false}
      requires3d={false}
      isGbaRom={false}
      onBack={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  expect(await screen.findByText('Download blocked by asset rights')).toBeVisible();
  expect(screen.getByText(blocker.pack)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
});

it('keeps the licence status and firmware when going back after a download', async () => {
  const clickDownload = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const result = {
    ...exportResponse,
    buildId,
    firmware: 'minui',
    fileName: 'pocket-dash-1.2.0-minui-personal.zip',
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
  expect(await screen.findByText('Licensed for publishing')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Card system: spruceOS' }));
  fireEvent.click(screen.getByRole('button', { name: 'MinUI' }));
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  expect(await screen.findByRole('list', { name: 'Installation steps' })).toBeVisible();
  expect(clickDownload).toHaveBeenCalledOnce();

  fireEvent.keyDown(screen.getByRole('button', { name: 'Back' }), { key: 'Escape' });
  expect(screen.getByText('Licensed for publishing')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Card system: MinUI' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Download' })).toHaveFocus();
});

it('moves focus to Done when the focused download link expires', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(exportResponse.createdAt));
  const result = { ...exportResponse, buildId, expiresAt: new Date(Date.now() + 1_000).toISOString() };
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValueOnce(Response.json(compat)).mockResolvedValueOnce(Response.json(result)),
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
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

  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Download' })));
  screen.getByRole('link', { name: 'Download again' }).focus();

  act(() => vi.advanceTimersByTime(1_000));

  expect(screen.queryByRole('link', { name: 'Download again' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus();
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

it('retries a rate-limited personal export with the selected card system', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () => Response.json(compat))
    .mockImplementation(async () => Response.json({ error: 'rate_limited' }, { status: 429 }));
  vi.stubGlobal('fetch', fetch);
  render(<ExportSheet gameId="game" buildId={buildId} isOwner requires3d={false} isGbaRom={false} onBack={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Card system: spruceOS' }));
  fireEvent.click(
    within(screen.getByRole('group', { name: 'Card system options' })).getByRole('button', { name: 'MinUI' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await screen.findByRole('alert');

  const archiveRequest = expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ target: 'miyoo-mini', mode: 'personal', firmware: 'minui', expectedBuildId: buildId }),
  });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/v1/games/game/exports', archiveRequest);
  expect(fetch).toHaveBeenNthCalledWith(3, '/api/v1/games/game/exports', archiveRequest);
});
