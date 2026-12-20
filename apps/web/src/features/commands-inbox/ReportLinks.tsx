import { useState } from 'react';
import type { ReportApproval } from '@ogm/contracts';

import { GlassButton } from '../../components/glass';
import { Icon } from '../../components/Icon';

/**
 * Where Play goes: the report's own moment when its Snapshot link is this app's link to the same game, otherwise the
 * game. The link comes from text the player's client sent, so any other address is never opened.
 */
export function reportPlayUrl(gameId: string, diagnostics: ReportApproval['diagnostics'], origin: string): string {
  const game = `/g/${encodeURIComponent(gameId)}`;
  const snapshot = diagnostics.find(({ key }) => key === 'Snapshot')?.value.trim();
  if (snapshot) {
    try {
      const url = new URL(snapshot);
      if (url.origin === origin && (url.pathname === game || url.pathname.startsWith(`${game}/`)))
        return `${url.pathname}${url.search}`;
    } catch {
      // Not a URL: play the game instead.
    }
  }
  return `${game}?mode=play`;
}

/** The report's Play and Logs buttons (ReportReviewCard `.rc-links`); Logs opens the logs the report attached. */
export function ReportLinks({ gameId, diagnostics }: { gameId: string; diagnostics: ReportApproval['diagnostics'] }) {
  const [open, setOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const text = diagnostics.map(({ key, value }) => `${key}: ${value}`).join('\n');
  const copy = () => {
    if (!navigator.clipboard?.writeText) {
      setCopyStatus('Copy failed. Select the logs to copy them.');
      return;
    }
    void navigator.clipboard.writeText(text).then(
      () => setCopyStatus('Copied'),
      () => setCopyStatus('Copy failed. Select the logs to copy them.'),
    );
  };
  return (
    <>
      <div className="report-review-links">
        <GlassButton
          material="canvas"
          size="sm"
          aria-label="Play the reported moment"
          onClick={() => window.location.assign(reportPlayUrl(gameId, diagnostics, window.location.origin))}
        >
          <Icon name="canvasPlay" size={18} />
          Play
        </GlassButton>
        {diagnostics.length > 0 && (
          <GlassButton material="canvas" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name="canvasLogs" size={18} />
            Logs
          </GlassButton>
        )}
      </div>
      {open && (
        <section className="report-review-details" aria-label="Logs">
          <dl>
            {diagnostics.map(({ key, value }, index) => (
              <div key={`${key}:${index}`}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <GlassButton size="sm" onClick={copy}>
            Copy logs
          </GlassButton>
          <span role="status">{copyStatus}</span>
        </section>
      )}
    </>
  );
}
