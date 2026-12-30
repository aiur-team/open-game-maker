import { useEffect, useState } from 'react';

import type { Release } from '@ogm/contracts/browser';

import { GlassButton } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { refreshReleaseData, rollbackRelease, useRollbackPreview } from '../../../routes/game/releases/api';
import { releaseErrorMessage } from '../../../routes/game/releases/rules';
import { VersionIcon } from './VersionIcon';
import { useStepHead, type StepProps } from './versions-step';

/** Longer than a double press: the answer can appear right where "Roll back" was pressed. */
const DOUBLE_PRESS_MS = 600;

/** docs/design/ux-canvas/project/VersionsRollback.dc.html */
export function VersionsRollback({ release, ...step }: StepProps & { release: Release }) {
  const { gameId, onDone } = step;
  const preview = useRollbackPreview(gameId, release.id);
  const [justOpened, setJustOpened] = useState(true);
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<string>();
  useStepHead(step, `Back to v${release.version}`, busy);

  useEffect(() => {
    const timer = setTimeout(() => setJustOpened(false), DOUBLE_PRESS_MS);
    return () => clearTimeout(timer);
  }, []);

  const confirm = async () => {
    setBusy(true);
    setWriteError(undefined);
    try {
      await rollbackRelease(gameId, release.id);
      onDone();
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

  const saves = preview.data?.affectedSaves;
  const error = writeError ?? (preview.isError ? releaseErrorMessage(preview.error, 'Preview unavailable') : undefined);
  return (
    <div className="mf-versions-step">
      {preview.isPending ? <p className="mf-versions-lead">Checking saves…</p> : null}
      {saves === null ? <p className="mf-versions-lead">Save impact could not be counted.</p> : null}
      {saves ? (
        <p className="mf-versions-lead">
          {saves === 1 ? '1 save stops' : `${saves} saves stop`} loading until you publish again.
        </p>
      ) : null}
      {error ? (
        <p className="versioning-dialog-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mf-version-acts">
        <GlassButton
          material="canvas"
          tone="go"
          block
          disabled={preview.data === undefined || justOpened || busy}
          onClick={() => void confirm()}
        >
          <VersionIcon name="rollback" />
          {busy ? 'Rolling back…' : 'Roll back'}
        </GlassButton>
      </div>
    </div>
  );
}
