import type { Ref } from 'react';
import { GlassButton, GlassMenuItem, GlassReviewRow, GlassStatus } from '../../components/glass';
import { Icon } from '../../components/Icon';

export function NeedsYouEntry({
  entryRef,
  count,
  inline,
  thumbnails,
  onOpen,
}: {
  entryRef: Ref<HTMLButtonElement>;
  count: number;
  inline: boolean;
  thumbnails: readonly string[];
  onOpen(): void;
}) {
  const label = `Tasks, ${count} open`;
  if (inline) {
    const reviewTitle = `${count} ${count === 1 ? 'needs' : 'need'} review`;
    return (
      <>
        <h3 className="game-menu-sh">
          {count ? (
            <>
              Needs you <span className="game-menu-cnt">{count}</span>
            </>
          ) : (
            <GlassButton
              ref={entryRef}
              tone="ghost"
              className="ogm-edit-menu-section-action"
              data-needs-you
              aria-label={`Needs you ${count}, open Tasks`}
              onClick={onOpen}
            >
              Needs you <span className="game-menu-cnt">{count}</span>
            </GlassButton>
          )}
        </h3>
        {count ? (
          <GlassReviewRow
            ref={entryRef}
            aria-label={`${reviewTitle}, open Tasks`}
            title={reviewTitle}
            media={
              thumbnails.length > 0
                ? thumbnails.map((url, index) => <img key={`${url}:${index}`} src={url} alt="" />)
                : undefined
            }
            onClick={onOpen}
          />
        ) : null}
      </>
    );
  }
  return (
    <GlassMenuItem ref={entryRef} className="studio-reviews-entry" aria-label={label} onClick={onOpen}>
      <span className="studio-reviews-entry-icon">
        <Icon name="reviews" />
      </span>
      <strong>Tasks</strong>
      <GlassStatus tone="you">{count}</GlassStatus>
      <Icon name="caretRight" />
    </GlassMenuItem>
  );
}
