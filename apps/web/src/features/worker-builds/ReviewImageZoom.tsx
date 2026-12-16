import { GlassButton, GlassDialog } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';

export function ReviewImageZoom({ image, onClose }: { image: { url: string; label: string }; onClose(): void }) {
  return (
    <div
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation();
      }}
    >
      <GlassDialog title="Review image" onClose={onClose}>
        <div className="worker-review-sheet worker-review-zoom">
          <img {...apiMediaProps(image.url)} alt={image.label} />
          <GlassButton onClick={onClose}>Close</GlassButton>
        </div>
      </GlassDialog>
    </div>
  );
}
