import { useLayoutEffect, useRef, useState } from 'react';

import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb } from '../Glass';
import { GlassDialog } from '../GlassDialog';
import { GlassNoteField } from '../GlassForms';
import { BrowserImage } from './AssetBrowserCards';
import './asset-browser-review-previews.css';
import type { AssetBrowserReview, AssetBrowserVote } from './types';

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
  useLayoutEffect(() => {
    const dialog = form.current?.closest<HTMLElement>('.asset-browser-review-dialog');
    if (!dialog) return;
    const position = () => {
      const button = anchor.getBoundingClientRect();
      const frame = anchor.closest('.glass-asset-browser')?.getBoundingClientRect();
      const width = Math.min(280, (frame?.width ?? window.innerWidth) - 16);
      const leftEdge = Math.max(0, frame?.left ?? 0) + 8;
      const rightEdge = Math.min(window.innerWidth, frame?.right ?? window.innerWidth) - 8;
      const topEdge = Math.max(8, frame?.top ?? 0);
      const bottomEdge = Math.min(window.innerHeight, frame?.bottom ?? window.innerHeight) - 8;
      dialog.style.maxHeight = `${Math.max(0, bottomEdge - topEdge)}px`;
      const height = dialog.offsetHeight;
      const below = button.bottom + 6;
      const top = below + height <= bottomEdge ? below : button.top - height - 6;
      dialog.style.width = `${Math.max(0, width)}px`;
      dialog.style.left = `${Math.max(leftEdge, Math.min(rightEdge - width, button.right - width))}px`;
      dialog.style.top = `${Math.max(topEdge, Math.min(bottomEdge - height, top))}px`;
    };
    position();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(position);
    observer?.observe(dialog);
    window.addEventListener('resize', position);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [anchor]);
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
          const nextNote = note.trim() !== (review.note ?? '') ? note.trim() : undefined;
          if (nextVote !== undefined || nextNote !== undefined) void complete(() => review.onApply(nextVote, nextNote));
          else {
            review.onDoneUnchanged?.();
            onClose();
          }
        }}
      >
        {!!review.previews?.length && (
          <div className="asset-browser-review-previews" data-count={review.previews.length > 1 ? 'many' : 'one'}>
            {review.previews.map(({ id, image, icon }) => (
              <span key={id}>
                <BrowserImage
                  image={
                    image && {
                      ...image,
                      mode: review.previews?.length === 1 && image.mode !== 'pixel' ? 'contain' : image.mode,
                    }
                  }
                  icon={icon}
                />
              </span>
            ))}
          </div>
        )}
        <div className="asset-browser-review-actions">
          <GlassOrb
            type="button"
            aria-label="Thumbs up"
            aria-pressed={vote === 'want'}
            tone={vote === 'want' ? 'go' : 'glass'}
            disabled={busy || review.readOnly || !review.canAllow}
            onClick={() => toggle('want')}
          >
            <CatalogueIcon name="like" />
          </GlassOrb>
          <GlassOrb
            type="button"
            aria-label="Thumbs down"
            aria-pressed={vote === 'avoid'}
            tone={vote === 'avoid' ? 'danger' : 'glass'}
            disabled={busy || review.readOnly}
            onClick={() => toggle('avoid')}
          >
            <CatalogueIcon name="dislike" />
          </GlassOrb>
          {review.selection && (
            <GlassOrb
              type="button"
              aria-label={review.selection.label}
              aria-pressed={selectionPressed}
              tone={selectionPressed === true ? 'info' : 'glass'}
              disabled={busy}
              onClick={() => {
                void complete(
                  () => review.selection?.onToggle(),
                  () => setSelectionPressed((current) => current !== true),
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
          readOnly={busy || review.readOnly}
          onChange={(event) => setNote(event.target.value)}
        />
        {failed && <p role="alert">Could not update the review. Try again.</p>}
      </form>
    </GlassDialog>
  );
}
