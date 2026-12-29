import { useId, useState } from 'react';

import { GlassPlayButton, GlassRow, GlassUserList } from '../../../components/glass';
import { usePreviews } from '../../../routes/review/PreviewReviews';
import { VersionRow } from './VersionRow';
import './versions-tool.css';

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
    <VersionRow name="Previews" detail={String(previews.length)} open={open} onToggle={onToggle}>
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
    </VersionRow>
  );
}

/** Versions for a player: only the game's previews, open from the start. */
export function PreviewsTool({ gameId, onNavigate }: { gameId: string; onNavigate?(): void }) {
  const [open, setOpen] = useState(true);
  return (
    <GlassUserList label="Previews" className="mf-versions-other">
      <PreviewsFold gameId={gameId} open={open} onToggle={() => setOpen((value) => !value)} onNavigate={onNavigate} />
    </GlassUserList>
  );
}
