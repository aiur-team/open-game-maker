import { useEffect, useState } from 'react';

import type { Release } from '@ogm/contracts/browser';

import { GlassButton } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { VersioningDialog } from '../versions/VersioningDialog';
import { refreshReleaseData, rollbackRelease, useRollbackPreview } from './api';
import { releaseErrorMessage } from './rules';

/** Longer than a double press: the answer can appear right where "Roll back" was pressed. */
const DOUBLE_PRESS_MS = 600;

export function RollbackDialog({
  gameId,
  release,
  onRolledBack,
  onClose,
}: {
  gameId: string;
  release: Release;
  onRolledBack(): void;
  onClose(): void;
}) {
  const preview = useRollbackPreview(gameId, release.id);
  const [justOpened, setJustOpened] = useState(true);
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<string>();

  useEffect(() => {
    const timer = setTimeout(() => setJustOpened(false), DOUBLE_PRESS_MS);
    return () => clearTimeout(timer);
  }, []);

  const confirm = async () => {
    if (preview.data === undefined) return;
    setBusy(true);
    setWriteError(undefined);
    try {
      await rollbackRelease(gameId, release.id);
      onRolledBack();
    } catch (error) {
      const message = releaseErrorMessage(error, 'Rollback failed');
      if (error instanceof ApiError && error.status === 409) {
        await refreshReleaseData(gameId);
        setWriteError(`${message} Review the current release and try again.`);
      } else {
        setWriteError(message);
      }
      setBusy(false);
    }
  };

  const count = preview.data?.affectedSaves;
  const error = writeError ?? (preview.isError ? releaseErrorMessage(preview.error, 'Preview unavailable') : undefined);
  return (
    <VersioningDialog title={`Restore ${release.version}?`} busy={busy} error={error} onClose={onClose}>
      {preview.isPending ? <p>Checking saves…</p> : null}
      {preview.data && count === null ? <p>Save impact could not be counted.</p> : null}
      {typeof count === 'number' ? (
        <p>
          {count} {count === 1 ? 'save' : 'saves'} will stop loading until you publish again.
        </p>
      ) : null}
      <div className="versioning-dialog-actions">
        <GlassButton disabled={busy} onClick={onClose}>
          Cancel
        </GlassButton>
        <GlassButton
          tone="go"
          size="lg"
          disabled={preview.data === undefined || justOpened || busy}
          onClick={() => void confirm()}
        >
          {busy ? 'Rolling back…' : `Roll back to ${release.version}`}
        </GlassButton>
      </div>
    </VersioningDialog>
  );
}
