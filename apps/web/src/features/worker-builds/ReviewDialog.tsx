import type { ComponentProps } from 'react';
import { GlassDialog } from '../../components/glass';
import { GlassReviewDetail } from '../../components/glass/GlassReviewDetail';

export function ReviewDialog({
  embedded,
  inline,
  ...props
}: ComponentProps<typeof GlassDialog> & { embedded: boolean; inline?: boolean }) {
  if (inline)
    return (
      <section className="review-request-frame" aria-label="Review">
        {props.children}
      </section>
    );
  if (!embedded) return <GlassDialog {...props} className={`conversation-dialog ${props.className ?? ''}`} />;
  return (
    <GlassReviewDetail
      title={props.title}
      className={props.className}
      onClose={props.onClose}
      hideHeading={Boolean(props.renderHeading)}
    >
      {props.children}
    </GlassReviewDetail>
  );
}
