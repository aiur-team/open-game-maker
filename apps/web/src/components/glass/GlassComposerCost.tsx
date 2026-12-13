import { useEffect, useRef, useState } from 'react';
import './glass-composer-cost.css';

export type ComposerCostQuote = { cost: string; left?: string; inBudgetUnits?: boolean };

export function GlassComposerCost({ quote, refreshing }: { quote?: ComposerCostQuote; refreshing?: boolean }) {
  const unit = quote?.inBudgetUnits ? 'budget units' : 'of your daily build allowance';
  const left = quote?.left;
  const warning =
    quote && left !== undefined
      ? `Over daily allowance. Estimated ${quote.cost}${quote.inBudgetUnits ? ' budget units' : ''}, ${left} left`
      : undefined;
  const lastWarning = useRef<string>(undefined);
  const [announcement, setAnnouncement] = useState<string>();

  useEffect(() => {
    if (refreshing) {
      setAnnouncement(undefined);
    } else if (warning !== lastWarning.current) {
      lastWarning.current = warning;
      setAnnouncement(warning);
    }
  }, [refreshing, warning]);

  return (
    <>
      <span className="glass-composer-cost-status" role="status">
        {!refreshing && announcement === warning ? announcement : undefined}
      </span>
      {quote && !refreshing && (
        <span className="glass-composer-cost-pills">
          {left !== undefined && (
            <span
              className="glass-composer-cost warn"
              role="img"
              aria-label={`Over daily allowance. ${left} of your daily build allowance left`}
            >
              <svg
                viewBox="0 0 24 24"
                width="15"
                height="15"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 4 2.8 19.5h18.4z" />
                <path d="M12 10v4.2M12 17.2v.1" />
              </svg>
              {left} left
            </span>
          )}
          <span className="glass-composer-cost" role="img" aria-label={`Estimated cost ${quote.cost} ${unit}`}>
            {!quote.inBudgetUnits && <img src="/resources/minerals.svg" alt="" />}
            {quote.cost.startsWith('under ') ? '' : '~'}
            {quote.cost}
            {quote.inBudgetUnits ? ' units' : ''}
          </span>
        </span>
      )}
    </>
  );
}
