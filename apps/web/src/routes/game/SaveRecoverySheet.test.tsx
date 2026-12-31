import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RecoveryCopy, RecoverySnapshot, SaveRecoveryApi } from './save-recovery';
import { SaveRecoverySheet } from './SaveRecoverySheet';

const savedAt = '2026-12-14T09:10:00.000Z';
const local: RecoveryCopy = {
  key: 'local-copy',
  createdAt: Date.parse(savedAt),
  saveSchemaVersion: 14,
  status: 'ok',
  conflict: true,
};
const legacy: RecoveryCopy = {
  key: 'legacy-copy',
  createdAt: Date.parse(savedAt),
  saveSchemaVersion: 13,
  status: 'needs_migration',
};

const cloud: RecoverySnapshot['cloud'] = {
  userId: 'player',
  gameId: 'game',
  slotId: 'auto',
  kind: 'auto',
  headRevision: 6,
  savedAt,
  buildId: 'build',
  releaseVersion: '14.0.0',
  status: 'ok',
  earlierRevisions: [
    { revision: 5, buildId: 'older', releaseVersion: '13.0.0', savedAt, status: 'needs_migration' },
    { revision: 4, buildId: 'newer', releaseVersion: '15.0.0', savedAt, status: 'incompatible_after_rollback' },
  ],
};

function setup(snapshot: RecoverySnapshot) {
  const reviewed = { createdAt: Date.parse(savedAt), saveSchemaVersion: 14 };
  const recovery = {
    snapshot: vi.fn(async () => snapshot),
    read: vi.fn(),
    confirmCloud: vi.fn(),
    confirmLocal: vi.fn(),
    exportCopy: vi.fn(async () => new Blob(['save copy'])),
    discard: vi.fn(async () => undefined),
    inspectFile: vi.fn<SaveRecoveryApi['inspectFile']>(async () => reviewed),
    importCopy: vi.fn(async () => undefined),
    attributeLegacy: vi.fn(async () => undefined),
  } satisfies SaveRecoveryApi;
  const onRestore = vi.fn(async () => true);
  const onBack = vi.fn();
  const props = { gameTitle: 'Clockwork Vault', onRestore, onBack, onClose: vi.fn() };
  const view = render(<SaveRecoverySheet {...props} recovery={recovery} accountLabel="player@example.com" />);
  return {
    recovery,
    onRestore,
    reviewed,
    changeAccount: (next: SaveRecoveryApi) => {
      view.rerender(<SaveRecoverySheet {...props} recovery={next} accountLabel="next@example.com" />);
    },
  };
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('drops an in-progress attribution review when the signed-in account changes', async () => {
  const { recovery, changeAccount } = setup({ cloud, local: [], legacy: [legacy] });
  fireEvent.click(await screen.findByRole('button', { name: 'Review older save' }));
  fireEvent.click(button('Add to account'));
  expect(screen.getByText('player@example.com')).toBeVisible();
  changeAccount({ ...recovery, snapshot: async () => ({ local: [], legacy: [] }) });
  expect(screen.queryByText('player@example.com')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add to this account' })).not.toBeInTheDocument();
  await screen.findByRole('dialog', { name: 'History' });
  expect(recovery.attributeLegacy).not.toHaveBeenCalled();
});

describe('SaveRecoverySheet', () => {
  it("shows the picture of this device's copy in the list and on its own page", async () => {
    const thumbnail = 'data:image/webp;base64,UklGRg==';
    const shots = () => [...document.querySelectorAll('.ogm-save-shot')].map((shot) => shot.getAttribute('src'));
    setup({
      cloud,
      local: [
        { ...local, thumbnail },
        { ...local, key: 'plain' },
      ],
      legacy: [{ ...legacy, thumbnail }],
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Review copy 2' }));
    expect(shots()).toEqual([]);
    fireEvent.click(button('Back'));
    expect(shots()).toEqual([thumbnail, thumbnail]);
    fireEvent.click(button('Review copy 1'));
    expect(shots()).toEqual([thumbnail]);
  });

  it('offers separate cloud and local loads without a confirmation screen', async () => {
    const { onRestore, recovery } = setup({ cloud, local: [local], legacy: [] });
    const conflict = await screen.findByRole('dialog', { name: 'Save conflict' });
    expect(conflict).toHaveClass('ogm-save-content');
    expect(screen.getByText('Both copies are kept. Loading replaces unsaved progress.')).toBeVisible();

    fireEvent.click(button('Load cloud revision 6'));
    expect(onRestore).toHaveBeenCalledWith({ kind: 'cloud', revision: 6 });
    await waitFor(() => expect(button('Review')).toBeEnabled());
    fireEvent.click(button('Review'));
    expect(screen.getByRole('dialog', { name: 'This device' })).toBeVisible();
    fireEvent.click(button('Load copy'));
    expect(onRestore).toHaveBeenLastCalledWith({ kind: 'local', key: 'local-copy' });
    await waitFor(() => expect(button('Load copy')).toBeEnabled());
    expect(recovery.discard).not.toHaveBeenCalled();
  });

  it('loads an earlier compatible revision inline and disables a newer incompatible one', async () => {
    const { onRestore } = setup({ cloud, local: [], legacy: [] });
    await screen.findByRole('dialog', { name: 'History' });
    expect(screen.getByText(/updates on load/i)).toBeVisible();
    expect(screen.getByText(/newer version/i)).toBeVisible();
    expect(button('Load cloud revision 4')).toBeDisabled();
    fireEvent.click(button('Load cloud revision 4'));
    expect(onRestore).not.toHaveBeenCalled();
    fireEvent.click(button('Load cloud revision 5'));
    expect(onRestore).toHaveBeenCalledWith({ kind: 'cloud', revision: 5 });
    await waitFor(() => expect(button('Load cloud revision 5')).toBeEnabled());
    expect(screen.getByRole('dialog', { name: 'History' })).toBeVisible();
  });
});

describe('SaveRecoverySheet copy management', () => {
  it('keeps export and discard in the local review and confirms deletions explicitly', async () => {
    const { recovery } = setup({ cloud, local: [local], legacy: [] });
    const url = vi.fn(() => 'blob:save-copy');
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = url;
        static override revokeObjectURL = vi.fn();
      },
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
    fireEvent.click(button('Export copy'));
    expect(screen.getByText(/may contain private game data/i)).toBeVisible();
    expect(recovery.exportCopy).not.toHaveBeenCalled();
    fireEvent.click(button('Download copy'));
    await screen.findByRole('dialog', { name: 'This device' });
    expect(recovery.exportCopy).toHaveBeenCalledWith('local', 'local-copy');
    expect(click.mock.instances[0]).toHaveAttribute('download', 'clockwork-vault-save.ogmsave');

    fireEvent.click(button('Discard copy'));
    expect(screen.getByText(/your cloud save stays/i)).toBeVisible();
    expect(recovery.discard).not.toHaveBeenCalled();
    fireEvent.click(button('Keep copy'));
    expect(screen.getByRole('dialog', { name: 'This device' })).toBeVisible();
    fireEvent.click(button('Discard copy'));
    fireEvent.click(button('Discard copy'));
    await waitFor(() => expect(recovery.discard).toHaveBeenCalledExactlyOnceWith('local-copy'));
    await waitFor(() => expect(recovery.snapshot).toHaveBeenCalledTimes(2));
  });

  it('keeps existing saves after a bad file and asks for account confirmation after a valid one', async () => {
    const { recovery, reviewed } = setup({ cloud, local: [], legacy: [] });
    recovery.inspectFile.mockRejectedValueOnce(new Error('invalid save'));
    fireEvent.click(await screen.findByRole('button', { name: 'Import copy' }));
    fireEvent.change(screen.getByLabelText('Save copy file'), {
      target: { files: [new File(['bad'], 'bad.ogmsave')] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was imported');
    expect(recovery.importCopy).not.toHaveBeenCalled();

    fireEvent.click(button('Choose another file'));
    const valid = new File(['valid'], 'valid.ogmsave');
    fireEvent.change(screen.getByLabelText('Save copy file'), { target: { files: [valid] } });
    expect(await screen.findByText('player@example.com')).toBeVisible();
    expect(screen.getByText('Clockwork Vault')).toBeVisible();
    expect(recovery.inspectFile).toHaveBeenLastCalledWith(valid);
    expect(recovery.importCopy).not.toHaveBeenCalled();
    fireEvent.click(button('Import copy'));
    await waitFor(() => expect(recovery.importCopy).toHaveBeenCalledExactlyOnceWith(reviewed));
    await waitFor(() => expect(recovery.snapshot).toHaveBeenCalledTimes(2));
  });

  it('requires confirmation before assigning an older save to the signed-in account', async () => {
    const { recovery } = setup({ cloud, local: [], legacy: [legacy] });
    fireEvent.click(await screen.findByRole('button', { name: 'Review older save' }));
    expect(screen.getByRole('dialog', { name: 'Older save' })).toBeVisible();
    expect(button('Export copy')).toBeEnabled();
    fireEvent.click(button('Add to account'));
    expect(screen.getByText('player@example.com')).toBeVisible();
    expect(recovery.attributeLegacy).not.toHaveBeenCalled();
    expect(button('Back')).toHaveFocus();
    fireEvent.keyDown(button('Back'), { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Older save' })).toBeVisible();
    fireEvent.click(button('Add to account'));
    fireEvent.click(button('Add to this account'));
    await waitFor(() => expect(recovery.attributeLegacy).toHaveBeenCalledExactlyOnceWith('legacy-copy'));
    await waitFor(() => expect(recovery.snapshot).toHaveBeenCalledTimes(2));
  });
});
