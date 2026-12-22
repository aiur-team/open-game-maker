import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';
import { NewGameScreen } from './NewGameScreen';

const calls = vi.hoisted(() => ({
  inventory: vi.fn().mockResolvedValue([]),
  save: vi.fn().mockResolvedValue(undefined),
  admit: vi.fn().mockResolvedValue({ kind: 'accepted' }),
  stage: vi.fn(),
  dislikes: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./sound-review', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sound-review')>()),
  saveSoundDislikes: calls.dislikes,
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
vi.mock('../../lib/api/client', () => ({ api: vi.fn().mockResolvedValue({}), ApiError: class extends Error {} }));
vi.mock('./useCreateGame', () => ({ useCreateGame: () => async () => 'game' }));
vi.mock('./adjust-inventory', () => ({ loadAdjustInventory: calls.inventory }));
vi.mock('./adjust-save', () => ({
  saveAdjustSelection: calls.save,
  emptyAdjustSaveState: () => ({ added: new Set(), removed: new Set() }),
}));
vi.mock('./FontsStep', () => ({
  FontsStep: ({ onSkip, onBack }: { onSkip(): void; onBack(): void }) => (
    <>
      <button type="button" onClick={onBack}>
        Back
      </button>
      <button type="button" onClick={onSkip}>
        Skip
      </button>
    </>
  ),
}));
vi.mock('./StyleStep', () => ({
  StyleStep: ({ onSelect }: { onSelect(id: string): void }) =>
    ['set', 'other-set'].map((id) => (
      <button key={id} onClick={() => onSelect(id)}>
        Look {id}
      </button>
    )),
}));
vi.mock('../../components/asset-browser/AssetBrowser', () => ({
  AssetBrowser: ({
    initialPath,
    onAttach,
    onOpenAsset,
    onSelectionChange,
    onSoundRate,
    soundReviewsLocked,
  }: {
    initialPath: string[];
    onAttach(items: { id: string; name: string }[]): void;
    onOpenAsset(asset: { id: string }): void;
    onSelectionChange(items: { id: string; name: string }[]): void;
    onSoundRate?(
      items: { id: string; name: string; categoryPath?: string[] }[],
      vote: 'want' | 'avoid',
      note?: string,
    ): boolean;
    soundReviewsLocked?: boolean;
  }) => (
    <>
      <output aria-label="Browser location">{initialPath.join('/')}</output>
      {onSoundRate && (
        <>
          <output aria-label="Sound reviews locked">{String(!!soundReviewsLocked)}</output>
          <button onClick={() => onSoundRate([{ id: 'hum', name: 'Hum' }], 'avoid', 'Too sharp')}>Dislike hum</button>
          <button onClick={() => onSoundRate([{ id: 'hum', name: 'Hum' }], 'want')}>Like hum</button>
          <button
            onClick={() =>
              onSoundRate([{ id: 'category:visual/trees', name: 'Trees', categoryPath: ['visual', 'trees'] }], 'avoid')
            }
          >
            Dislike trees
          </button>
        </>
      )}
      <button onClick={() => onSelectionChange([{ id: 'hero', name: 'Hero' }])}>Select hero</button>
      <button onClick={() => onAttach([{ id: 'hero', name: 'Hero' }])}>Attach hero</button>
      <button onClick={() => onOpenAsset({ id: 'hero' })}>Preview hero</button>
    </>
  ),
}));
vi.mock('../../features/build-chat/asset-draft', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/build-chat/asset-draft')>()),
  newGameAssetDraftKey: 'new',
  stageChatAssets: calls.stage,
}));
vi.mock('../catalogue/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../catalogue/api')>()),
  cataloguePacks: async () => ({ packs: [] }),
}));
vi.mock('../catalogue-detail/CatalogueDetailScreen', () => ({
  CatalogueDetailScreen: ({ onBack }: { onBack(): void }) => <button onClick={onBack}>Close preview</button>,
}));
vi.mock('../../features/scope-chat/admit', () => ({ admissionRefusal: () => undefined, admitNewGame: calls.admit }));
vi.mock('./catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./catalog')>()),
  useCatalog: () => ({ data: [] }),
  lookThumbnail: () => undefined,
  styleChoices: () => [
    {
      id: 'set',
      label: 'Set',
      familyId: 'iso',
      views: [],
      packs: [{ id: 'pack', name: 'Pack', thumbnailUrl: null, aiGenerated: false }],
    },
  ],
  adjustStyleChoices: () => [
    {
      id: 'set',
      label: 'Set',
      familyId: 'iso',
      views: [],
      packs: [{ id: 'pack', name: 'Pack', thumbnailUrl: null, aiGenerated: false }],
    },
  ],
}));
vi.mock('../../features/scope-chat', () => ({
  WizardScopeSession: ({ children }: { children: import('react').ReactNode }) => children,
  ScopeChat: ({
    choices,
    onFinish,
  }: {
    choices: import('@ogm/contracts').ScopeChoices;
    onFinish(input: unknown): Promise<unknown>;
  }) => (
    <>
      <data data-testid="preferences" value={JSON.stringify(choices.assetPreferences ?? [])} />
      <button
        onClick={() =>
          void onFinish({ sessionId: 's', scope: {}, attempt: 1, start: 'now', retainDraft() {} }).catch(() => {})
        }
      >
        Finish
      </button>
    </>
  ),
}));
const preferences = () => JSON.parse(screen.getByTestId<HTMLDataElement>('preferences').value) as unknown[];
const press = (name: string, times = 1) => {
  for (let time = 0; time < times; time++) fireEvent.click(screen.getByRole('button', { name }));
};
const start = (step: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/new?step=${step}`]}>
        <Routes>
          <Route path="/new" element={<NewGameScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

it('carries checked browser assets to the allowlist before admitting the game', async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/new?step=adjust']}>
        <Routes>
          <Route path="/new" element={<NewGameScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(screen.getByRole('heading', { name: 'Assets' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Select hero' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  // The separate sound and font steps are skippable.
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  // The logo step's Background tab.
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
  await waitFor(() => expect(calls.save).toHaveBeenCalled());
  expect(calls.inventory.mock.calls[0]?.[0].asset).toEqual({ hero: 'want' });
  expect(calls.save.mock.calls[0]?.slice(0, 3)).toEqual([
    'game',
    expect.objectContaining({ asset: { hero: 'want' } }),
    [],
  ]);
  await waitFor(() => expect(calls.admit).toHaveBeenCalled());
  expect(calls.save.mock.invocationCallOrder[0]).toBeLessThan(calls.admit.mock.invocationCallOrder[0]!);
});

it('returns from a preview and stages selected IDs for scope chat', async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/new?step=adjust']}>
        <Routes>
          <Route path="/new" element={<NewGameScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Preview hero' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
  expect(screen.getByRole('button', { name: 'Preview hero' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Attach hero' }));
  expect(calls.stage).toHaveBeenCalledWith('new', [{ id: 'hero', name: 'Hero' }]);
});

it('blocks navigation and duplicate finishes until the save is complete', async () => {
  let complete!: () => void;
  calls.save.mockClear().mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  calls.admit.mockClear();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/new?step=talk']}>
        <Routes>
          <Route path="/new" element={<NewGameScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
  await waitFor(() => expect(calls.save).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
  expect(calls.save).toHaveBeenCalledTimes(1);
  expect(calls.admit).not.toHaveBeenCalled();
  complete();
  await waitFor(() => expect(calls.admit).toHaveBeenCalledTimes(1));
});

it('does not admit a game when saving its asset choices fails', async () => {
  calls.save.mockClear().mockRejectedValueOnce(new Error('offline'));
  calls.admit.mockClear();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/new?step=talk']}>
        <Routes>
          <Route path="/new" element={<NewGameScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
  await waitFor(() => expect(calls.save).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled());
  expect(calls.admit).not.toHaveBeenCalled();
});

it('records sound dislikes after creating the game and retries them from the reviews held at the first Finish', async () => {
  calls.save.mockClear();
  calls.admit.mockClear();
  calls.dislikes.mockClear().mockRejectedValueOnce(new Error('offline'));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/new?step=sound']}>
        <Routes>
          <Route path="/new" element={<NewGameScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Dislike hum' }));
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Skip' })); // Font
  // The logo step's Background tab.
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
  await waitFor(() => expect(calls.dislikes).toHaveBeenCalledTimes(1));
  const [gameId, held] = calls.dislikes.mock.calls[0]!;
  expect(gameId).toBe('game');
  expect(held).toEqual({ hum: expect.objectContaining({ kind: 'avoid', note: 'Too sharp' }) });
  // The game already exists, so a failed dislike save must not admit it.
  await waitFor(() => expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled());
  expect(calls.admit).not.toHaveBeenCalled();

  // Reviews freeze once the game holds them: a later change must not alter what the retry sends.
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('status', { name: 'Sound reviews locked' })).toHaveTextContent('true');
  fireEvent.click(screen.getByRole('button', { name: 'Like hum' }));
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Skip' })); // Font
  // The logo step's Background tab.
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
  await waitFor(() => expect(calls.admit).toHaveBeenCalledTimes(1));
  expect(calls.dislikes).toHaveBeenCalledTimes(2);
  expect(calls.dislikes.mock.calls[1]?.[1]).toBe(held);
  expect(calls.save.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({ asset: { hum: 'avoid' } }));
});

it('plans from visual and category votes, and saves only the asset ones to the game', async () => {
  calls.save.mockClear();
  calls.dislikes.mockClear();
  start('adjust');
  press('Select hero');
  press('Dislike hum');
  press('Dislike trees');
  press('Next');
  press('Skip', 4); // Sound, fonts, logo and background.
  expect(preferences()).toEqual([
    { id: 'hero', name: 'Hero', review: 'want' },
    { id: 'hum', name: 'Hum', review: 'avoid', note: 'Too sharp' },
    { id: 'category:visual/trees', name: 'Trees', review: 'avoid', categoryPath: ['visual', 'trees'] },
  ]);
  press('Finish');
  await waitFor(() => expect(calls.dislikes).toHaveBeenCalledTimes(1));
  expect(Object.keys(calls.dislikes.mock.calls[0]![1] as object)).toEqual(['hum']);
  await waitFor(() => expect(calls.save).toHaveBeenCalledTimes(1));
  expect(calls.save.mock.calls[0]![1]).toEqual(expect.objectContaining({ asset: { hero: 'want', hum: 'avoid' } }));
});

it('starts the visual choices afresh for another look, and keeps the sound ones', () => {
  start('family');
  press('Look set');
  press('Next', 3); // World, players, then assets.
  press('Select hero');
  press('Dislike trees');
  press('Next');
  press('Like hum');

  // Choosing the same look again changes nothing.
  press('Back', 4);
  press('Look set');
  press('Next', 5);
  press('Skip', 3);
  expect(preferences()).toHaveLength(3);

  press('Back', 7);
  press('Look other-set');
  press('Next', 3);
  press('Skip'); // No assets are left to continue with.
  press('Next');
  press('Skip', 3);
  expect(preferences()).toEqual([{ id: 'hum', name: 'Hum', review: 'want' }]);
});
