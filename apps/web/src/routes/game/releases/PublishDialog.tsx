import { useEffect, useId, useState, type FormEvent } from 'react';

import { GlassButton, GlassField, GlassTextarea } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { VersioningDialog } from '../versions/VersioningDialog';
import { publishRelease, refreshReleaseData, usePublishPreview } from './api';
import { changelogFromText, changelogText, musicText, releaseErrorMessage } from './rules';

export function PublishDialog({
  gameId,
  buildId,
  publicRepo,
  onPublished,
  onClose,
}: {
  gameId: string;
  buildId: string;
  publicRepo: boolean;
  onPublished(): void;
  onClose(): void;
}) {
  const preview = usePublishPreview(gameId, buildId);
  const [text, setText] = useState('');
  const [initialized, setInitialized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<string>();
  const changedId = useId();

  useEffect(() => {
    if (initialized || preview.data === undefined) return;
    setText(changelogText(preview.data.changelog));
    setInitialized(true);
  }, [initialized, preview.data]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (preview.data === undefined || text.trim() === '') return;
    setBusy(true);
    setWriteError(undefined);
    try {
      await publishRelease(gameId, buildId, changelogFromText(text, preview.data.changelog));
      onPublished();
    } catch (error) {
      const message = releaseErrorMessage(error);
      if (error instanceof ApiError && error.status === 409) {
        await refreshReleaseData(gameId);
        setWriteError(`${message} Review the current release and try again.`);
      } else {
        setWriteError(message);
      }
      setBusy(false);
    }
  };

  const version = preview.data?.version;
  const error = writeError ?? (preview.isError ? releaseErrorMessage(preview.error, 'Preview unavailable') : undefined);
  return (
    <VersioningDialog
      title={version === undefined ? 'Publish' : `Publish ${version}`}
      busy={busy}
      error={error}
      onClose={onClose}
    >
      <form className="versioning-dialog-form" onSubmit={(event) => void submit(event)}>
        {preview.isPending ? <p>Preparing changelog…</p> : null}
        <GlassField id={changedId} label="What changed">
          <GlassTextarea
            id={changedId}
            rows={8}
            disabled={preview.data === undefined || busy}
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
          />
        </GlassField>
        {preview.data?.music ? <p className="release-public-note">{musicText(preview.data.music)}</p> : null}
        {preview.data?.scenesWaiting ? (
          <p className="release-public-note">New scenes reach players with the next build, not this one.</p>
        ) : null}
        {publicRepo ? <p className="release-public-note">These words will be public.</p> : null}
        <div className="versioning-dialog-actions">
          <GlassButton disabled={busy} onClick={onClose}>
            Cancel
          </GlassButton>
          <GlassButton
            tone="go"
            size="lg"
            type="submit"
            disabled={preview.data === undefined || busy || text.trim() === ''}
          >
            {busy ? 'Publishing…' : version === undefined ? 'Publish' : `Publish ${version}`}
          </GlassButton>
        </div>
      </form>
    </VersioningDialog>
  );
}
