import type { ComponentProps } from 'react';
import { GlassDialog, GlassOrb } from '../../components/glass';
import { GlassReviewDetail } from '../../components/glass/GlassReviewDetail';
import { Icon } from '../../components/Icon';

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

export function ReportUnavailable({ onClose }: { onClose(): void }) {
  return (
    <>
      <GlassOrb size="sm" className="worker-dialog-close" aria-label="Close" onClick={onClose}>
        <Icon name="close" />
      </GlassOrb>
      <p role="alert">This report could not be loaded.</p>
    </>
  );
}
