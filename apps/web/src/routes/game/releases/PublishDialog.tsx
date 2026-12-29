import { useEffect, useId, useState, type FormEvent } from 'react';

import { GlassButton, GlassField, GlassInput, GlassTextarea } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { VersioningDialog } from '../versions/VersioningDialog';
import { overrideInputs, publishRelease, refreshReleaseData, usePublishPreview, type PublishPreview } from './api';
import {
  changelogFromText,
  changelogText,
  isInputRefusal,
  isListOutdated,
  mayOverrideInputs,
  musicText,
  releaseErrorMessage,
} from './rules';

export function PublishDialog({
  gameId,
  buildId,
  publicRepo,
  asListed = false,
  onPublished,
  onClose,
}: {
  gameId: string;
  buildId: string;
  publicRepo: boolean;
  /** Publish the design only as the list shows it: a change by somebody else brings a new list first. */
  asListed?: boolean;
  /** `checking`: the version comes by itself, once its release check has passed. */
  onPublished(checking: boolean): void;
  onClose(): void;
}) {
  const preview = usePublishPreview(gameId, buildId);
  const [text, setText] = useState('');
  /* The list on screen. The query may read a newer one meanwhile, which nobody has seen. */
  const [listed, setListed] = useState<PublishPreview>();
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<string>();
  /* Set once the server says that this person may publish without the pass. */
  const [reason, setReason] = useState<string>();
  const changedId = useId();
  const reasonId = useId();

  useEffect(() => {
    if (listed || preview.data === undefined) return;
    setText(changelogText(preview.data.changelog));
    setListed(preview.data);
  }, [listed, preview.data]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (listed === undefined || text.trim() === '') return;
    setBusy(true);
    setWriteError(undefined);
    try {
      if (reason?.trim() && (await overrideInputs(gameId, buildId, reason)).released) {
        await refreshReleaseData(gameId);
        onPublished(false);
        return;
      }
      const changelog = changelogFromText(text, listed.changelog);
      const release = await publishRelease(gameId, buildId, changelog, asListed ? listed : undefined);
      onPublished('state' in release);
    } catch (error) {
      const message = releaseErrorMessage(error);
      if (mayOverrideInputs(error)) setReason((current) => current ?? '');
      if (asListed) {
        if (isListOutdated(error)) {
          await Promise.all([refreshReleaseData(gameId), preview.refetch()]);
          setListed(undefined);
        }
        setWriteError(message);
      } else if (isInputRefusal(error)) {
        setWriteError(message);
      } else if (error instanceof ApiError && error.status === 409) {
        await refreshReleaseData(gameId);
        setWriteError(`${message} Review the current release and try again.`);
      } else {
        setWriteError(message);
      }
      setBusy(false);
    }
  };

  const version = listed?.version;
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
            disabled={listed === undefined || busy}
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
          />
        </GlassField>
        {reason === undefined ? null : (
          <GlassField id={reasonId} label="Publish without the check, because">
            <GlassInput
              id={reasonId}
              value={reason}
              minLength={10}
              maxLength={300}
              disabled={busy}
              onChange={(event) => setReason(event.currentTarget.value)}
            />
          </GlassField>
        )}
        {listed?.music ? <p className="release-public-note">{musicText(listed.music)}</p> : null}
        {publicRepo ? <p className="release-public-note">These words will be public.</p> : null}
        <div className="versioning-dialog-actions">
          <GlassButton disabled={busy} onClick={onClose}>
            Cancel
          </GlassButton>
          <GlassButton tone="go" size="lg" type="submit" disabled={listed === undefined || busy || text.trim() === ''}>
            {busy ? 'Publishing…' : version === undefined ? 'Publish' : `Publish ${version}`}
          </GlassButton>
        </div>
      </form>
    </VersioningDialog>
  );
}
