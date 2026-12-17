import { apiMediaProps } from '../../lib/api/origin';
import { useState } from 'react';
import type { GameCommand } from '@ogm/contracts';

import { GlassButton, GlassOrb, GlassTag } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { queryClient } from '../../app/query';
import { ApiError } from '../../lib/api/client';
import { answerCommand, creatorCommandsQueryKey, gameCommandsQueryKey } from './commands';
import { GlowBackdrop } from './GlowBackdrop';
import './report-review.css';

export type ReportVerdict = 'approve' | 'decline' | 'needs_info' | 'already_answered';
type Verdict = Exclude<ReportVerdict, 'already_answered'>;
const actions: { id: Verdict; label: string; meaning: string }[] = [
  { id: 'approve', label: 'Approve', meaning: 'Start a fix' },
  { id: 'decline', label: 'Decline', meaning: 'Do not start a fix' },
  { id: 'needs_info', label: 'Needs info', meaning: 'Ask the player for details' },
];

export function ReportReview({
  gameId,
  command,
  onClose,
  onAnswered,
  onNext,
  onSending,
  saved,
  creatorId,
}: {
  gameId: string;
  command: GameCommand;
  onClose(): void;
  onAnswered(verdict: ReportVerdict): void;
  onNext?(): void;
  onSending?(sending: boolean): void;
  saved?: ReportVerdict;
  creatorId?: string;
}) {
  const [sent, setSent] = useState<ReportVerdict>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const report = command.report;
  if (!report) return null;
  const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(
    new Date(report.created_at),
  );
  const reporter = report.reporter.name || (report.reporter.role === 'creator' ? 'An editor' : 'A player');
  const diagnosticText = report.diagnostics.map(({ key, value }) => `${key}: ${value}`).join('\n');
  const submit = async (verdict: Verdict) => {
    setSending(true);
    onSending?.(true);
    setError('');
    try {
      if (creatorId) await answerCommand(gameId, command, verdict, undefined, creatorId);
      else await answerCommand(gameId, command, verdict);
      setSent(verdict);
      onAnswered(verdict);
    } catch (failure) {
      if (
        failure instanceof ApiError &&
        failure.status === 409 &&
        typeof failure.body === 'object' &&
        failure.body !== null &&
        'error' in failure.body &&
        failure.body.error === 'conflict'
      ) {
        setSent('already_answered');
        onAnswered('already_answered');
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: gameCommandsQueryKey(gameId) }),
          queryClient.invalidateQueries({ queryKey: creatorCommandsQueryKey }),
        ]).catch(() => undefined);
      } else setError('The answer did not send. Try again.');
    } finally {
      setSending(false);
      onSending?.(false);
    }
  };
  return (
    <div className="report-review">
      <GlowBackdrop presentation="canvas" />
      <header className="report-review-top">
        <GlassOrb size="sm" material="canvas" aria-label="Close" disabled={sending} onClick={onClose}>
          <Icon name="canvasClose" size={18} />
        </GlassOrb>
        <h1>Bug report</h1>
        {onNext && !sent && !saved ? (
          <GlassOrb size="sm" material="canvas" aria-label="Next decision" disabled={sending} onClick={onNext}>
            <Icon name="canvasNext" size={18} />
          </GlassOrb>
        ) : (
          <span aria-hidden="true" />
        )}
      </header>
      <div className="report-review-body">
        <p className="report-review-meta">
          {reporter} · {date}
        </p>
        {report.text ? (
          <blockquote className="report-review-quote">“{report.text}”</blockquote>
        ) : (
          <p className="report-review-quote">No description provided</p>
        )}
        {sent || saved ? (
          <div className="report-review-sent" role="status">
            <h2>
              {(saved ?? sent) === 'already_answered'
                ? 'Already answered'
                : (saved ?? sent) === 'needs_info'
                  ? 'Needs info sent'
                  : (saved ?? sent) === 'approve'
                    ? 'Approved'
                    : 'Declined'}
            </h2>
            <p>
              {(saved ?? sent) === 'already_answered'
                ? 'This report has already been answered.'
                : (saved ?? sent) === 'needs_info'
                  ? 'The player was asked for more details.'
                  : (saved ?? sent) === 'approve'
                    ? 'A fix will start.'
                    : 'No fix will start.'}
            </p>
            {onNext && <GlassButton onClick={onNext}>Next decision</GlassButton>}
          </div>
        ) : (
          <>
            <div className="report-review-moment">
              {report.mode && <GlassTag>{report.mode === 'play' ? 'Play' : 'Edit'}</GlassTag>}
              <GlassTag>{report.build_label}</GlassTag>
              {report.device && <GlassTag>{report.device}</GlassTag>}
            </div>
            {report.screenshot && (
              <div className="report-review-image-wrap">
                <img
                  className="report-review-image"
                  {...apiMediaProps(report.screenshot.url)}
                  alt="Player screenshot"
                />
                <GlassOrb
                  size="sm"
                  material="canvas"
                  className="report-review-open"
                  aria-label="Open full screenshot"
                  onClick={() => window.open(report.screenshot!.url, '_blank', 'noopener,noreferrer')}
                >
                  <Icon name="canvasOpen" size={18} />
                </GlassOrb>
              </div>
            )}
            {report.diagnostics.length > 0 && (
              <section className="report-review-details">
                <GlassButton
                  tone="ghost"
                  material="canvas"
                  size="sm"
                  aria-expanded={detailsOpen}
                  onClick={() => setDetailsOpen(!detailsOpen)}
                >
                  Diagnostics
                </GlassButton>
                {detailsOpen && (
                  <>
                    <dl>
                      {report.diagnostics.map(({ key, value }, index) => (
                        <div key={`${key}:${index}`}>
                          <dt>{key}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                    <GlassButton
                      size="sm"
                      onClick={() => {
                        if (!navigator.clipboard?.writeText) {
                          setCopyStatus('Copy failed. Select the details to copy them.');
                          return;
                        }
                        void navigator.clipboard.writeText(diagnosticText).then(
                          () => setCopyStatus('Copied'),
                          () => setCopyStatus('Copy failed. Select the details to copy them.'),
                        );
                      }}
                    >
                      Copy diagnostics
                    </GlassButton>
                    <span role="status">{copyStatus}</span>
                  </>
                )}
              </section>
            )}
            <div className="report-review-actions" data-decision-pending="">
              {actions.map(({ id, label, meaning }) => (
                <div className="report-review-action" key={id}>
                  <GlassButton
                    tone={id === 'approve' ? 'warn' : 'glass'}
                    material="canvas"
                    size="sm"
                    disabled={sending}
                    onClick={() => void submit(id)}
                  >
                    {label}
                  </GlassButton>
                  <span>{meaning}</span>
                </div>
              ))}
              {error && <p role="alert">{error}</p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
