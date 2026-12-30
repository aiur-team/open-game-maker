import { useState } from 'react';

import { GlassUserList } from '../../../components/glass';
import { usePreviews } from '../../../routes/review/PreviewReviews';
import { versionDay } from './version-day';
import { VersionRow } from './VersionRow';
import './versions-tool.css';

/** A game's preview builds, playable by whoever may play the game (Kevin 2026-12-17). */
export function PreviewRows({
  gameId,
  open,
  onToggle,
  onNavigate,
}: {
  gameId: string;
  open: string | undefined;
  onToggle(id: string): void;
  onNavigate?(): void;
}) {
  const previews = usePreviews(gameId).data?.previews ?? [];
  return previews.map((preview) => {
    const id = `preview-${preview.buildId}`;
    const query = new URLSearchParams({ build: preview.buildId, preview: preview.ticket });
    return (
      <VersionRow
        key={id}
        name={preview.title || `Ticket ${preview.ticket}`}
        detail={versionDay(preview.createdAt)}
        status={{ tone: 'work', label: 'Preview' }}
        play={`/g/${encodeURIComponent(gameId)}/review-play-test?${query}`}
        open={open === id}
        onToggle={() => onToggle(id)}
        onNavigate={onNavigate}
      >
        <div className="mf-changelog">
          <p>{preview.pendingMessage || preview.question || 'No changes recorded.'}</p>
        </div>
      </VersionRow>
    );
  });
}

/** Versions for a player: only the game's previews. */
export function PreviewsTool({ gameId, onNavigate }: { gameId: string; onNavigate?(): void }) {
  const [open, setOpen] = useState<string>();
  return (
    <div className="mf-versions">
      <GlassUserList label="Previews" material="canvas" className="mf-versions-list">
        <PreviewRows
          gameId={gameId}
          open={open}
          onToggle={(id) => setOpen((current) => (current === id ? undefined : id))}
          onNavigate={onNavigate}
        />
      </GlassUserList>
    </div>
  );
}
