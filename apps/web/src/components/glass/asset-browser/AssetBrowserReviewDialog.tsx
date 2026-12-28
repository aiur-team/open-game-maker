import { useLayoutEffect, useRef, useState } from 'react';

import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb } from '../Glass';
import { GlassDialog } from '../GlassDialog';
import { GlassNoteField } from '../GlassForms';
import { AssetBrowserPicture } from './AssetBrowserPicture';
import { AssetBrowserVoteButtons } from './AssetBrowserVoteButtons';
import './asset-browser-review-previews.css';
import type { AssetBrowserReview, AssetBrowserVote } from './types';
import { useAnchoredDialog } from './use-anchored-dialog';

export function AssetBrowserReviewDialog({
  review,
  anchor,
  onClose,
}: {
  review: AssetBrowserReview;
  anchor: HTMLElement;
  onClose(): void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [vote, setVote] = useState(review.vote);
  const [note, setNote] = useState(review.note ?? '');
  const [selectionPressed, setSelectionPressed] = useState(review.selection?.pressed);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [focusReturn, setFocusReturn] = useState<{ control: HTMLElement; dialog: HTMLElement }>();
  useLayoutEffect(() => {
    if (focusReturn && document.activeElement === focusReturn.dialog && focusReturn.control.isConnected)
      focusReturn.control.focus({ preventScroll: true });
  }, [focusReturn]);
  useAnchoredDialog(form, anchor, { maxWidth: review.media ? 440 : 280 });
  const takesNote = !review.noteOnDislike || vote === 'avoid';
  const toggle = (next: AssetBrowserVote) => setVote((current) => (current === next ? undefined : next));
  const complete = async (apply: () => void | boolean | Promise<boolean>, onSuccess = onClose) => {
    if (busy) return;
    const dialog = form.current?.closest<HTMLElement>('.asset-browser-review-dialog');
    const control = document.activeElement;
    const returnFocus =
      dialog && control instanceof HTMLElement && form.current?.contains(control) ? { control, dialog } : undefined;
    // A native button can lose focus when it disables during a pending album request.
    returnFocus?.dialog.focus({ preventScroll: true });
    setBusy(true);
    setFailed(false);
    try {
      if ((await apply()) === false) setFailed(true);
      else onSuccess();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      if (returnFocus) setFocusReturn(returnFocus);
    }
  };
  return (
    <GlassDialog
      title={review.title}
      className="asset-browser-review-dialog"
      backdropClassName="asset-browser-review-scrim"
      onClose={() => {
        if (!busy) onClose();
      }}
      closeOnBackdrop={!busy}
    >
      <form
        ref={form}
        className="asset-browser-review-form"
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (review.readOnly) return;
          const nextVote = vote !== review.vote ? (vote ?? null) : undefined;
          const nextNote = takesNote && note.trim() !== (review.note ?? '') ? note.trim() : undefined;
          if (nextVote !== undefined || nextNote !== undefined) void complete(() => review.onApply(nextVote, nextNote));
          else {
            review.onDoneUnchanged?.();
            onClose();
          }
        }}
      >
        {review.media}
        {!review.media && !!review.previews?.length && (
          <div className="asset-browser-review-previews" data-count={review.previews.length > 1 ? 'many' : 'one'}>
            {review.previews.map(({ id, image, icon, artKey }, index, all) => (
              <span key={id}>
                <AssetBrowserPicture
                  title={all.length > 1 ? `${review.title}, ${index + 1} of ${all.length}` : review.title}
                  image={
                    image && { ...image, mode: all.length === 1 && image.mode !== 'pixel' ? 'contain' : image.mode }
                  }
                  icon={icon}
                  artKey={artKey}
                />
              </span>
            ))}
          </div>
        )}
        <div className="asset-browser-review-actions">
          <AssetBrowserVoteButtons
            vote={vote}
            canAllow={review.canAllow}
            disabled={busy || review.readOnly}
            onVote={toggle}
          />
          {review.selection && (
            <GlassOrb
              type="button"
              aria-label={review.selection.label}
              aria-pressed={selectionPressed}
              tone={selectionPressed === true ? 'info' : 'glass'}
              disabled={busy}
              onClick={() => {
                // The review was made when this window opened, so say which way to go instead of toggling.
                const select = selectionPressed !== true;
                void complete(
                  () => review.selection?.onToggle(select),
                  () => setSelectionPressed(select),
                );
              }}
            >
              <CatalogueIcon name={selectionPressed === 'mixed' ? 'minus' : 'check'} />
            </GlassOrb>
          )}
          {review.onDetails && (
            <GlassButton
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => {
                review.onDetails?.();
                onClose();
              }}
            >
              Details
            </GlassButton>
          )}
          {review.readOnly ? (
            <GlassOrb type="button" className="asset-browser-review-done" aria-label="Close" onClick={onClose}>
              <CatalogueIcon name="close" />
            </GlassOrb>
          ) : (
            <GlassOrb type="submit" className="asset-browser-review-done" tone="info" aria-label="Done" disabled={busy}>
              <CatalogueIcon name="check" />
            </GlassOrb>
          )}
        </div>
        <GlassNoteField
          label="Note"
          placeholder="Note"
          className="asset-browser-review-note"
          value={note}
          maxLength={500}
          disabled={!takesNote}
          readOnly={busy || review.readOnly}
          onChange={(event) => setNote(event.target.value)}
        />
        {failed && <p role="alert">Could not update the review. Try again.</p>}
      </form>
    </GlassDialog>
  );
}
