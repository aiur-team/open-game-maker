import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { GameCommand } from '@ogm/contracts';

import { GlassButton, GlassOrb, GlassPane, GlassTag } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { queryClient } from '../../app/query';
import { ApiError } from '../../lib/api/client';
import { answerCommand, creatorCommandsQueryKey, gameCommandsQueryKey } from './commands';
import { getGame } from '../editor/api';
import { GlowBackdrop } from './GlowBackdrop';
import { ReportShots } from './ReportShots';
import './report-review.css';

export type ReportVerdict = 'approve' | 'archive' | 'already_answered';
type Verdict = Exclude<ReportVerdict, 'already_answered'>;
// Archive sits before Approve, as on the ReportReviewCard board; the words live in each orb's label.
const actions: { id: Verdict; label: string }[] = [
  { id: 'archive', label: 'Archive, no fix' },
  { id: 'approve', label: 'Approve, start a fix' },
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
  const game = useQuery(
    { queryKey: ['game', gameId], queryFn: () => getGame(gameId), enabled: gameId !== '' },
    queryClient,
  );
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
  const answer = saved ?? sent;
  const nextOrb = onNext && (
    <GlassOrb material="canvas" aria-label="Next decision" disabled={sending} onClick={onNext}>
      <Icon name="canvasNext" size={20} />
    </GlassOrb>
  );
  return (
    <div className="report-review">
      <GlowBackdrop presentation="canvas" />
      <header className="report-review-top">
        <GlassOrb size="sm" material="canvas" aria-label="Close" disabled={sending} onClick={onClose}>
          <Icon name="canvasClose" size={18} />
        </GlassOrb>
        {game.data?.logoUrl && !game.data.logoInArt ? (
          <img className="report-review-logo" src={game.data.logoUrl} alt={game.data.title} />
        ) : (
          <h1>{game.data?.title ?? 'Bug report'}</h1>
        )}
        <span aria-hidden="true" />
      </header>
      <div className="report-review-body">
        <GlassPane material="canvas" className="report-review-card" role="region" aria-label="Bug report">
          <p className="report-review-meta">
            {reporter} · {date}
          </p>
          {report.text ? (
            <blockquote className="report-review-quote">“{report.text}”</blockquote>
          ) : (
            <p className="report-review-quote">No description provided</p>
          )}
          <ReportShots
            shots={report.screenshots ?? (report.screenshot ? [{ ...report.screenshot, label: 'now' }] : [])}
          />
          {(report.mode || report.build_label || report.device) && (
            <div className="report-review-moment">
              {report.mode && <GlassTag>{report.mode === 'play' ? 'Play' : 'Edit'}</GlassTag>}
              <GlassTag>{report.build_label}</GlassTag>
              {report.device && <GlassTag>{report.device}</GlassTag>}
            </div>
          )}
          {detailsOpen && (
            <section className="report-review-details" aria-label="Diagnostics">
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
            </section>
          )}
          {answer && (
            <div className="report-review-sent" role="status">
              <h2>
                {answer === 'already_answered' ? 'Already answered' : answer === 'approve' ? 'Approved' : 'Archived'}
              </h2>
              <p>
                {answer === 'already_answered'
                  ? 'This report has already been answered.'
                  : answer === 'approve'
                    ? 'A fix will start.'
                    : 'No fix will start.'}
              </p>
            </div>
          )}
          <div className="report-review-actions" {...(answer ? {} : { 'data-decision-pending': '' })}>
            {report.diagnostics.length > 0 && (
              <GlassOrb
                material="canvas"
                aria-label="Diagnostics"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen(!detailsOpen)}
              >
                <Icon name="canvasDiagnostics" size={20} />
              </GlassOrb>
            )}
            {!answer &&
              actions.map(({ id, label }) => (
                <GlassOrb
                  key={id}
                  material="canvas"
                  tone={id === 'approve' ? 'go' : 'glass'}
                  aria-label={label}
                  disabled={sending}
                  onClick={() => void submit(id)}
                >
                  <Icon name={id === 'approve' ? 'canvasApprove' : 'canvasArchive'} size={id === 'approve' ? 22 : 20} />
                </GlassOrb>
              ))}
            {nextOrb}
          </div>
          {error && <p role="alert">{error}</p>}
        </GlassPane>
      </div>
    </div>
  );
}
