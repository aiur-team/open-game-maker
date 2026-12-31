import { useEffect, useId, useState, type FormEvent } from 'react';

import { GlassField, GlassInput, GlassTextarea } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { overrideInputs, publishRelease, refreshReleaseData, usePublishPreview, type PublishPreview } from './api';
import {
  changelogFromText,
  changelogText,
  isInputRefusal,
  isListOutdated,
  mayOverrideInputs,
  missingText,
  musicText,
  releaseErrorMessage,
} from './rules';

/** Publishing a build with the words players will read: the same rules in the Versions window and at a save. */
export function usePublishForm({
  gameId,
  buildId,
  asListed = false,
  onPublished,
}: {
  gameId: string;
  buildId: string;
  /** Publish the design only as the list shows it: a change by somebody else brings a new list first. */
  asListed?: boolean;
  /** `checking`: the version comes by itself, once its release check has passed. */
  onPublished(checking: boolean): void;
}) {
  const preview = usePublishPreview(gameId, buildId);
  const [text, setText] = useState('');
  /* The list on screen. The query may read a newer one meanwhile, which nobody has seen. */
  const [listed, setListed] = useState<PublishPreview>();
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<string>();
  /* Set once the server says that this person may publish without the pass. */
  const [reason, setReason] = useState<string>();

  useEffect(() => {
    if (listed || preview.data === undefined) return;
    setText(changelogText(preview.data.changelog));
    setListed(preview.data);
  }, [listed, preview.data]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (listed === undefined || listed.missing || busy || text.trim() === '') return;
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

  return {
    text,
    setText,
    reason,
    setReason,
    listed,
    busy,
    pending: preview.isPending,
    ready: listed !== undefined && !listed.missing && !busy && text.trim() !== '',
    error:
      writeError ??
      missingText(listed?.missing) ??
      (preview.isError ? releaseErrorMessage(preview.error, 'Preview unavailable') : undefined),
    submit: (event: FormEvent) => void submit(event),
  };
}

export function PublishFields({
  form,
  publicRepo,
}: {
  form: ReturnType<typeof usePublishForm>;
  /** The game's own repository is public, and these words with it. */
  publicRepo: boolean;
}) {
  const changedId = useId();
  const reasonId = useId();
  return (
    <>
      <GlassField id={changedId} label="What changed">
        <GlassTextarea
          id={changedId}
          rows={8}
          placeholder={form.pending ? 'Preparing changelog…' : undefined}
          disabled={form.listed === undefined || form.busy}
          value={form.text}
          onChange={(event) => form.setText(event.currentTarget.value)}
        />
      </GlassField>
      {form.reason === undefined ? null : (
        <GlassField id={reasonId} label="Publish without the check, because">
          <GlassInput
            id={reasonId}
            value={form.reason}
            minLength={10}
            maxLength={300}
            disabled={form.busy}
            onChange={(event) => form.setReason(event.currentTarget.value)}
          />
        </GlassField>
      )}
      {form.listed?.music ? <p className="release-public-note">{musicText(form.listed.music)}</p> : null}
      {publicRepo ? <p className="release-public-note">These words will be public.</p> : null}
    </>
  );
}
