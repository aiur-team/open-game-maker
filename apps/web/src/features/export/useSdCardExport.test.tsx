import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { exportResponseSchema } from '@ogm/contracts/handheld';
import { afterEach, expect, it, vi } from 'vitest';

import exportResponse from '../../../../../packages/contracts/fixtures/handheld/export-response.json';
import type { KnownDeviceImport } from '../../lib/api/devices';
import { SdCardExportStep } from './SdCardExportStep';
import { useSdCardExport } from './useSdCardExport';

vi.mock('./card-files', () => ({ readCardImport: async () => ({ body: 'fixture' }) }));

vi.mock('./SdWriter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./SdWriter')>()),
  writeCard: vi.fn<typeof import('./SdWriter').writeCard>(async (_root, _export, deps) => ({
    written: 1,
    updated: true,
    pruned: 0,
    pruneFailed: false,
    importFailed: false,
    imported: await deps.importDeviceFolder?.([]),
  })),
}));

function CardExport() {
  const card = useSdCardExport(vi.fn(), vi.fn());
  const result = exportResponseSchema.parse({
    ...exportResponse,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  return (
    <>
      <button
        type="button"
        onClick={() => void card.start(result, { step: 'confirm', root: {} as FileSystemDirectoryHandle })}
      >
        Write to SD card
      </button>
      <SdCardExportStep stage={card.stage} primaryRef={null} onContinue={vi.fn()} onCancel={vi.fn()} onDone={vi.fn()} />
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  { newScores: 0, scoreDisplay: 'Unavailable' },
  { newScores: 1, scoreDisplay: '1' },
])('shows rejected records alongside $newScores successfully imported scores', async ({ newScores, scoreDisplay }) => {
  const response: KnownDeviceImport = {
    device: { deviceId: 'dev_fixture', name: 'Miyoo Mini Flip', known: true },
    summary: {
      scores: newScores + 1,
      newScores,
      newBests: [],
      duplicates: 0,
      flagged: 0,
      savesApplied: 0,
      saveConflicts: 0,
      unsupported: 0,
    },
    profiles: [],
    results: [{ status: 'rejected', reason: 'invalid_signature' }],
  };
  if (newScores) response.results.push({ status: 'accepted', id: 'score_fixture' });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(response)));

  render(<CardExport />);
  fireEvent.click(screen.getByRole('button', { name: 'Write to SD card' }));

  expect(await screen.findByText('Some scores or saves could not be imported.')).toBeVisible();
  expect(screen.getByText('Scores read').parentElement).toHaveTextContent(scoreDisplay);
  expect(screen.getByText('Files updated')).toBeVisible();
});
