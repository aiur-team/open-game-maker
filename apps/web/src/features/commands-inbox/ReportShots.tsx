import type { ReportApproval } from '@ogm/contracts';

import { GlassButton } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';

type Shot = NonNullable<ReportApproval['screenshots']>[number];

const spoken: Record<string, string> = {
  now: 'now',
  '−5 s': '5 seconds before',
  '−10 s': '10 seconds before',
  '−15 s': '15 seconds before',
};

/** The report's recent stills in a 2x2 grid (ReportReviewCard `.rc-shots`); each opens full size. */
export function ReportShots({ shots }: { shots: Shot[] }) {
  if (shots.length === 0) return null;
  return (
    <div className="report-review-shots">
      {shots.slice(0, 4).map((shot, index) => (
        <GlassButton
          key={shot.url}
          shape="screenshot"
          className="report-review-shot"
          aria-label={`Open screenshot from ${shot.label ? (spoken[shot.label] ?? shot.label) : `still ${index + 1}`}`}
          onClick={() => window.open(shot.url, '_blank', 'noopener,noreferrer')}
        >
          <img {...apiMediaProps(shot.url)} alt="" />
          {shot.label && <b>{shot.label}</b>}
        </GlassButton>
      ))}
    </div>
  );
}
