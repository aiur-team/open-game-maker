import { useMemo, useState } from 'react';

import type { ReapplyReport } from '@ogm/contracts/browser';
import { GlassButton, GlassPane } from '../../components/glass';
import { editorSfx } from './sfx';

type ReapplyCardProps = {
  report: ReapplyReport;
  onConfirm(choices: Record<string, unknown>): void;
};

export function ReapplyCard({ report, onConfirm }: ReapplyCardProps) {
  const [choices, setChoices] = useState<Record<string, unknown>>({});
  const required = useMemo(
    () => [...report.needsChoice.map(({ key }) => key), ...report.conflicts.map(({ key }) => key)],
    [report],
  );
  const choose = (key: string, value: unknown) => setChoices((current) => ({ ...current, [key]: value }));
  const complete = required.every((key) => Object.hasOwn(choices, key));

  return (
    <GlassPane strong role="region" className="reapply-card" aria-label="Apply the new build">
      <h2>Review your changes</h2>
      <ReportGroup title="Carried" count={report.carried.length}>
        {report.carried.map((key) => (
          <li key={key}>{key}</li>
        ))}
      </ReportGroup>
      <ReportGroup title="Renamed" count={report.renamed.length}>
        {report.renamed.map(({ from, to }) => (
          <li key={from}>{`${from} → ${to}`}</li>
        ))}
      </ReportGroup>
      <ReportGroup title="Needs a choice" count={report.needsChoice.length}>
        {report.needsChoice.map(({ key, mine, allowed }) => (
          <li key={key}>
            <span>{key}</span>
            <GlassButton size="sm" onClick={() => choose(key, mine)}>
              {`Keep my ${key}`}
            </GlassButton>
            <GlassButton size="sm" onClick={() => choose(key, allowed)}>
              {`Use allowed ${key}`}
            </GlassButton>
          </li>
        ))}
      </ReportGroup>
      <ReportGroup title="Conflicts" count={report.conflicts.length}>
        {report.conflicts.map(({ key, mine, builder }) => (
          <li key={key}>
            <span>{key}</span>
            <GlassButton size="sm" onClick={() => choose(key, mine)}>
              {`Keep my ${key}`}
            </GlassButton>
            <GlassButton size="sm" onClick={() => choose(key, builder)}>
              {`Use builder ${key}`}
            </GlassButton>
          </li>
        ))}
      </ReportGroup>
      <ReportGroup title="Dropped" count={report.dropped.length}>
        {report.dropped.map(({ key, reason }) => (
          <li key={key}>{`${key} — ${reason}`}</li>
        ))}
      </ReportGroup>
      <GlassButton
        tone="go"
        disabled={!complete}
        onClick={() => {
          editorSfx('confirm');
          onConfirm(choices);
        }}
      >
        Apply update
      </GlassButton>
    </GlassPane>
  );
}

function ReportGroup({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section>
      <h3>{`${title} ${count}`}</h3>
      {count > 0 ? <ul>{children}</ul> : null}
    </section>
  );
}
