import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { useQuery } from '@tanstack/react-query';
import type { CommandAdvance, FidelityPhase, VoiceTarget } from '@ogm/contracts';
import { commandPath, commandSource, ticketStatePath, type ReviewCommand } from './review-command';
import { api, ApiError } from '../../lib/api/client';
import { apiMediaProps } from '../../lib/api/origin';
import { queryClient } from '../../app/query';
import { creatorCommandsQueryKey, gameCommandsQueryKey } from '../commands-inbox/commands';
import { letterOf, withoutLinks } from '../commands-inbox/review';
import { GlassButton, GlassDialog, GlassOrb, GlassPane, GlassSegmented, GlassStatus } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { ReReviewCheckbox, ReviewNoteField } from './ReReviewCheckbox';
import { ReviewOptionMedia } from './ReviewOptionMedia';
import { commandChoice } from './decision-choice';
import { isOriginal, matrixRows } from './review-matrix-rows';
import { ReviewImageZoom } from './ReviewImageZoom';
import { ReviewPhases, RUNG_LABEL } from './ReviewPhases';
import type { ReviewSend, SentReview } from './useAnsweredReviews';
import { ReviewMatrix } from './ReviewMatrix';
import { TicketScenes } from './TicketScenes';
import { AiurComposer } from '../build-chat/AiurComposer';
import './command-review-card.css';
import './review-sheet.css';
const nextRung = (phase: FidelityPhase): CommandAdvance =>
  phase === 'mock' ? 'prototype' : phase === 'prototype' ? 'build' : 'ship';
type CommandReviewCardProps = {
  command: ReviewCommand;
  onAnswered(review: SentReview, advancePending?: boolean): void;
  onLedgerPending?(review: SentReview): void;
  ticketState?: string;
  onSend?: ReviewSend;
  onSendingChange?(sending: boolean): void;
  readOnly?: boolean;
  creatorId?: string;
  initialOptionId?: string;
};
export function CommandReviewCard({
  command,
  onAnswered,
  onLedgerPending,
  ticketState,
  onSend,
  onSendingChange,
  readOnly = false,
  creatorId,
  initialOptionId,
}: CommandReviewCardProps) {
  const [note, setNote] = useState('');
  const draftRef = useRef<ComposerElement | null>(null);
  const [dictationSession] = useState(() => crypto.randomUUID());
  const dictationGame = 'source' in command ? 'core' : command.game_id;
  const dictationTarget = useMemo<VoiceTarget | undefined>(
    () =>
      creatorId && dictationGame
        ? { kind: 'edit', game_id: dictationGame, creator_id: creatorId, session_id: dictationSession }
        : undefined,
    [creatorId, dictationGame, dictationSession],
  );
  const [reReview, setReReview] = useState(false);
  const [votes, setVotes] = useState<Record<string, 'like' | 'dislike'>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [selectedOption, setSelectedOption] = useState(initialOptionId ?? command.options[0]?.id ?? '');
  const [sending, setSending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [savedChoice, setSavedChoice] = useState<string>();
  const mounted = useRef(true);
  const currentVersion = useRef(command.version);
  currentVersion.current = command.version;
  const [error, setError] = useState<string>();
  const [advanceFailed, setAdvanceFailed] = useState(false);
  const [zoom, setZoom] = useState<{ url: string; label: string }>();
  const [picking, setPicking] = useState<{ id: string; label: string; version: number }>();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const drag = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const suppressImageClick = useRef(false);
  useEffect(() => {
    setSaved(false);
    setSavedChoice(undefined);
    setReReview(false);
    setSelectedOption(initialOptionId ?? command.options[0]?.id ?? '');
    setVotes({});
    setReasons({});
    setPicking(undefined);
    setError(undefined);
    setAdvanceFailed(false);
  }, [command.version, initialOptionId]);
  const selected = command.options.find((option) => option.id === selectedOption) ?? command.options[0];
  useEffect(() => {
    onSendingChange?.(sending);
    return () => onSendingChange?.(false);
  }, [onSendingChange, sending]);
  const statePath =
    'source' in command && command.ticket ? ticketStatePath({ ...command, ticket: command.ticket }) : undefined;
  const coreState = useQuery({
    queryKey: ['core-review-state', commandSource(command), command.ticket],
    enabled: saved && statePath !== undefined,
    queryFn: () => api<{ state: string }>(statePath!),
    refetchInterval: 30_000,
    retry: false,
  });
  const send = async (
    optionId: string,
    review: {
      likes: string[];
      dislikes: { option_id: string; reason?: string }[];
      liked_notes?: { option_id: string; reason: string }[];
      notes?: string;
      reReview?: boolean;
    },
    advance?: CommandAdvance,
    throwOnError = false,
    explicitChoice?: string,
  ) => {
    const submittedVersion = command.version;
    const phase = advance ? `Approved → ${RUNG_LABEL[advance]}` : undefined;
    const choice = [commandChoice(command, review.likes, optionId), explicitChoice, phase].filter(Boolean).join(' · ');
    const submittedReview = { ...review, optionId, ...(advance ? { advance } : {}), ...(choice ? { choice } : {}) };
    onSend?.start?.(submittedReview);
    setSending(true);
    setError(undefined);
    try {
      const result = await api<{ advanced?: boolean }>(
        commandPath(command, `/${encodeURIComponent(command.decision_id)}/answer`),
        {
          method: 'POST',
          reauthenticate: true,
          ...(creatorId ? { expectedUserId: creatorId } : {}),
          json: {
            option_id: optionId,
            version: command.version,
            review,
            ...(review.dislikes.length && !review.likes.length ? { change_request: true } : {}),
            ...(advance ? { advance } : {}),
          },
        },
      );
      onSend?.result?.(submittedReview, false, result?.advanced === false);
      if (!mounted.current || currentVersion.current !== submittedVersion) return;
      setAdvanceFailed(result?.advanced === false);
      setSaved(true);
      setSavedChoice(choice || undefined);
      setPicking(undefined);
      onAnswered(submittedReview, ...(result?.advanced === false ? [true] : []));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: creatorCommandsQueryKey }),
        queryClient.invalidateQueries({ queryKey: gameCommandsQueryKey(commandSource(command)) }),
      ]);
    } catch (error) {
      const body = error instanceof ApiError ? error.body : null;
      const ledgerPending =
        error instanceof ApiError &&
        error.status === 503 &&
        body &&
        typeof body === 'object' &&
        'error' in body &&
        body.error === 'review_ledger_pending';
      if (ledgerPending) onSend?.result?.(submittedReview, true);
      if (!mounted.current || currentVersion.current !== submittedVersion) return;
      const held =
        body &&
        typeof body === 'object' &&
        'error' in body &&
        (body.error === 'review_ticket_held' ||
          (body.error &&
            typeof body.error === 'object' &&
            'code' in body.error &&
            body.error.code === 'review_ticket_held'));
      if (ledgerPending) {
        setSaved(true);
        setSavedChoice(choice || undefined);
        setPicking(undefined);
        onLedgerPending?.(submittedReview);
      }
      setError(
        held
          ? 'This ticket is on hold. Its review can advance after the hold is lifted.'
          : ledgerPending
            ? 'Answer saved. The review is still being recorded; you do not need to send it again.'
            : 'That answer did not send. Try again.',
      );
      if (throwOnError) throw error;
    } finally {
      setSending(false);
      onSend?.settled?.();
    }
  };
  const rows = matrixRows(command.options);
  const candidates = command.options.filter((option) => !isOriginal(option));
  const likes = candidates.filter(({ id }) => votes[id] === 'like').map(({ id }) => id);
  const dislikes = candidates.filter(({ id }) => votes[id] === 'dislike');
  const optionId = likes[0] ?? command.recommend ?? candidates[0]?.id ?? command.options[0]?.id ?? '';
  const canSend = likes.length > 0 || dislikes.length > 0 || Boolean(note.trim());
  const advance = command.phase ? nextRung(command.phase) : undefined;
  const sendReview = (none = false, approve?: CommandAdvance) => {
    const review = {
      likes: none ? [] : likes,
      dislikes: (none ? candidates : dislikes).map(({ id }) => ({
        option_id: id,
        ...(!none && reasons[id]?.trim() ? { reason: reasons[id]!.trim() } : {}),
      })),
      ...(!none && likes.some((id) => reasons[id]?.trim())
        ? {
            liked_notes: candidates.flatMap(({ id }) =>
              votes[id] === 'like' && reasons[id]?.trim() ? [{ option_id: id, reason: reasons[id]!.trim() }] : [],
            ),
          }
        : {}),
      ...(note.trim() ? { notes: note.trim() } : {}),
      ...(reReview ||
      note.trim() ||
      likes.some((id) => reasons[id]?.trim()) ||
      (!approve && (none || dislikes.length > 0))
        ? { reReview }
        : {}),
    };
    void send(optionId, review, approve, false, none ? 'None of these' : undefined);
  };
  const startPaging = (event: PointerEvent<HTMLDivElement>) => {
    if (event.isPrimary === false) {
      drag.current = undefined;
      return;
    }
    if (sending || saved) return;
    const target = event.target as HTMLElement;
    if (target.closest('audio, input, textarea, a, button:not(.worker-review-image), .review-deck-playable')) return;
    const video = target.closest('video');
    if (video && event.clientY >= video.getBoundingClientRect().bottom - 48) return;
    suppressImageClick.current = false;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };
  const movePaging = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is optional in embedded browsers.
    }
  };
  const endPaging = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    drag.current = undefined;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) <= Math.abs(dy)) return;
    suppressImageClick.current = true;
    window.setTimeout(() => {
      suppressImageClick.current = false;
    }, 0);
    const index = command.options.findIndex((option) => option.id === selected?.id);
    const next = command.options[Math.max(0, Math.min(command.options.length - 1, index + (dx < 0 ? 1 : -1)))];
    if (next) setSelectedOption(next.id);
  };
  return (
    <section
      className="review-deck"
      aria-label={command.summary ?? command.title}
      data-decision-pending={!saved && !readOnly ? '' : undefined}
    >
      {command.phase && <ReviewPhases phase={command.phase} />}
      <p>{withoutLinks(command.question)}</p>
      {!('source' in command) && command.ticket && <TicketScenes gameId={command.game_id} ticket={command.ticket} />}
      {command.recommend ? (
        <p className="worker-review-recommendation">
          Recommended: {letterOf(command.options, command.recommend)}:{' '}
          {withoutLinks(command.options.find(({ id }) => id === command.recommend)?.label ?? '')}
        </p>
      ) : null}
      {!readOnly && (
        <ReviewNoteField value={note} disabled={sending || saved || readOnly} maxLength={2000} onChange={setNote}>
          <ReReviewCheckbox checked={reReview} disabled={sending || saved || readOnly} onChange={setReReview} />
        </ReviewNoteField>
      )}
      {rows ? (
        <ReviewMatrix
          key={command.version}
          rows={rows}
          disabled={sending || saved || readOnly}
          votes={Object.fromEntries(
            candidates.map(({ id }) => [
              id,
              { ...(votes[id] ? { verdict: votes[id] } : {}), ...(reasons[id] ? { note: reasons[id] } : {}) },
            ]),
          )}
          onVote={(id, vote) => {
            setVotes((current) => {
              const next = { ...current };
              if (vote.verdict) next[id] = vote.verdict;
              else delete next[id];
              return next;
            });
            setReasons((current) => ({ ...current, [id]: vote.note ?? '' }));
          }}
        />
      ) : (
        <>
          <GlassSegmented
            label="Review options"
            value={selected?.id ?? ''}
            disabled={sending || saved}
            options={command.options.map((option, index) => ({
              value: option.id,
              label: String.fromCharCode(65 + index),
              ariaLabel: `View option ${String.fromCharCode(65 + index)}`,
            }))}
            onValueChange={setSelectedOption}
          />
          <div
            className="worker-review-options"
            aria-label="Current option"
            onPointerDown={startPaging}
            onPointerMove={movePaging}
            onPointerUp={endPaging}
            onPointerCancel={() => {
              drag.current = undefined;
            }}
          >
            {[...command.options]
              .sort((left, right) => Number(right.id === selected?.id) - Number(left.id === selected?.id))
              .map((option) => (
                <GlassPane className="worker-review-option" key={option.id} hidden={option.id !== selected?.id}>
                  <ReviewOptionMedia
                    option={option}
                    options={command.options}
                    gameId={commandSource(command)}
                    image={
                      option.media && (
                        <button
                          type="button"
                          className="worker-review-image"
                          onClick={() => {
                            if (suppressImageClick.current) suppressImageClick.current = false;
                            else if (option.media) setZoom({ url: option.media.url, label: option.label });
                          }}
                        >
                          <img {...apiMediaProps(option.media.url)} alt={option.label} className="review-deck-media" />
                        </button>
                      )
                    }
                  />
                  {isOriginal(option) || readOnly ? null : (
                    <>
                      <div
                        className="worker-review-votes"
                        aria-label={`Rate ${letterOf(command.options, option.id)}: ${withoutLinks(option.label)}`}
                      >
                        <GlassOrb
                          size="sm"
                          tone={votes[option.id] === 'like' ? 'go' : 'glass'}
                          aria-label="Like"
                          aria-pressed={votes[option.id] === 'like'}
                          disabled={sending || saved}
                          onClick={() =>
                            setVotes((current) => {
                              const next = { ...current };
                              if (next[option.id] === 'like') delete next[option.id];
                              else next[option.id] = 'like';
                              return next;
                            })
                          }
                        >
                          <Icon name="thumbsUp" />
                        </GlassOrb>
                        <GlassOrb
                          size="sm"
                          tone={votes[option.id] === 'dislike' ? 'danger' : 'glass'}
                          aria-label="Dislike"
                          aria-pressed={votes[option.id] === 'dislike'}
                          disabled={sending || saved}
                          onClick={() =>
                            setVotes((current) => {
                              const next = { ...current };
                              if (next[option.id] === 'dislike') delete next[option.id];
                              else next[option.id] = 'dislike';
                              return next;
                            })
                          }
                        >
                          <Icon name="thumbsDown" />
                        </GlassOrb>
                      </div>
                      {votes[option.id] || reasons[option.id] ? (
                        <ReviewNoteField
                          label={`Note for ${letterOf(command.options, option.id)} (optional)`}
                          value={reasons[option.id] ?? ''}
                          disabled={sending || saved}
                          maxLength={1000}
                          onChange={(text) => setReasons((current) => ({ ...current, [option.id]: text }))}
                        />
                      ) : null}
                      <GlassButton
                        disabled={sending || saved}
                        onClick={() => {
                          setError(undefined);
                          setPicking({
                            id: option.id,
                            label: `Pick ${letterOf(command.options, option.id)}: ${withoutLinks(option.label)}`,
                            version: command.version,
                          });
                        }}
                      >
                        Pick {letterOf(command.options, option.id)}: {withoutLinks(option.label)}
                      </GlassButton>
                    </>
                  )}
                </GlassPane>
              ))}
          </div>
        </>
      )}
      {!readOnly && (
        <div className="worker-review-submit">
          <GlassButton disabled={sending || saved || !canSend} onClick={() => sendReview()}>
            Send
          </GlassButton>
          <GlassButton disabled={sending || saved} onClick={() => sendReview(true)}>
            None of these
          </GlassButton>
          {advance && (
            <GlassButton
              className="worker-review-advance"
              disabled={
                sending ||
                saved ||
                reReview ||
                Boolean(note.trim()) ||
                dislikes.length > 0 ||
                likes.some((id) => reasons[id]?.trim())
              }
              onClick={() => sendReview(false, advance)}
            >
              Approve → {RUNG_LABEL[advance]}
            </GlassButton>
          )}
        </div>
      )}
      {saved && (
        <p role="status">
          {savedChoice && <GlassStatus tone="done">{savedChoice}</GlassStatus>} Saved · sent to agent · Ticket state:{' '}
          {('source' in command ? coreState.data?.state : ticketState) ?? 'updating'}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {advanceFailed && <p role="alert">Answer saved. The phase advance is pending and will retry automatically.</p>}
      {!readOnly && picking && picking.version === command.version && (
        <div onKeyDown={(event) => event.stopPropagation()}>
          <GlassDialog
            title={picking.label}
            onClose={() => {
              if (!sending) setPicking(undefined);
            }}
          >
            <div className="worker-review-sheet">
              <div className="review-note-row">
                <AiurComposer
                  jobId={command.ticket ?? command.decision_id}
                  dictationTarget={dictationTarget}
                  draftRef={draftRef}
                  draftOnly
                  placeholder="Note (optional)"
                  initialDraft={note}
                  postText={async (_job, text) => {
                    if (text.length > 2000) throw new Error('Note is too long');
                    await send(
                      picking.id,
                      { likes: [picking.id], dislikes: [], notes: text.trim(), reReview },
                      undefined,
                      true,
                    );
                  }}
                />
                <ReReviewCheckbox checked={reReview} disabled={sending} onChange={setReReview} />
              </div>
              {error && <p role="alert">{error}</p>}
              <div className="worker-review-sheet-actions">
                <GlassButton
                  disabled={sending}
                  onClick={() => {
                    if (picking.version !== command.version) return;
                    const draft = draftRef.current;
                    const input = draft?.shadowRoot?.querySelector('textarea');
                    if (input?.readOnly && !draft?.hasAttribute('data-recording')) return;
                    if (draft && (draft.value.trim() || draft.hasAttribute('data-recording'))) {
                      void draft.send();
                    } else {
                      void send(picking.id, {
                        likes: [picking.id],
                        dislikes: [],
                        reReview,
                      });
                    }
                  }}
                >
                  Send choice
                </GlassButton>
                <GlassButton disabled={sending} onClick={() => setPicking(undefined)}>
                  Cancel
                </GlassButton>
              </div>
            </div>
          </GlassDialog>
        </div>
      )}
      {zoom && <ReviewImageZoom image={zoom} onClose={() => setZoom(undefined)} />}
    </section>
  );
}
