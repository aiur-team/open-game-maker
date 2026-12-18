import { useId, useState } from 'react';

import { GlassPlayButton, GlassRow } from '../../../components/glass';
import { usePreviews } from '../../../routes/review/PreviewReviews';
import { Fold } from './Fold';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** A game's preview builds, playable by whoever may play the game (Kevin 2026-12-17). */
export function PreviewsFold({
  gameId,
  open,
  onToggle,
  onNavigate,
}: {
  gameId: string;
  open: boolean;
  onToggle(): void;
  onNavigate?(): void;
}) {
  const titleId = useId();
  const previews = usePreviews(gameId).data?.previews ?? [];
  if (previews.length === 0) return null;
  const gamePath = `/g/${encodeURIComponent(gameId)}`;
  return (
    <Fold
      open={open}
      onToggle={onToggle}
      icon="eye"
      tint="var(--blue-b)"
      title="Previews"
      sub={String(previews.length)}
    >
      {previews.map((preview) => {
        const query = new URLSearchParams({ build: preview.buildId, preview: preview.ticket });
        return (
          <GlassRow key={preview.buildId} className="mf-act">
            <GlassPlayButton
              to={`${gamePath}/review-play-test?${query}`}
              aria-describedby={`${titleId}-${preview.buildId}`}
              onClick={onNavigate}
            />
            <span className="mf-grow" id={`${titleId}-${preview.buildId}`}>
              {preview.title || 'Preview'}
              <small className="mf-sub">{day(preview.createdAt)}</small>
            </span>
          </GlassRow>
        );
      })}
    </Fold>
  );
}

/** Versions for a player: only the game's previews, open from the start. */
export function PreviewsTool({ gameId, onNavigate }: { gameId: string; onNavigate?(): void }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="mf-rows">
      <PreviewsFold gameId={gameId} open={open} onToggle={() => setOpen((value) => !value)} onNavigate={onNavigate} />
    </div>
  );
}
