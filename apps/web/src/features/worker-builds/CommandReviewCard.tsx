import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { useQuery } from '@tanstack/react-query';
import type { CommandAdvance, CommandOption, FidelityPhase, VoiceTarget } from '@ogm/contracts';
import { commandPath, commandSource, ticketStatePath, type ReviewCommand } from './review-command';
import { api, ApiError } from '../../lib/api/client';
import { apiMediaProps } from '../../lib/api/origin';
import { queryClient } from '../../app/query';
import { creatorCommandsQueryKey, gameCommandsQueryKey } from '../commands-inbox/commands';
import { letterOf, mediaKindOf, withoutLinks } from '../commands-inbox/review';
import { PlayableCard } from '../commands-inbox/playable';
import { GlassButton, GlassDialog, GlassOrb, GlassPane, GlassSegmented } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { ReReviewCheckbox, ReviewNoteField } from './ReReviewCheckbox';
import { MediaMeta } from './MediaMeta';
import { ReviewMatrix } from './ReviewMatrix';
import { TicketScenes } from './TicketScenes';
import { AiurComposer } from '../build-chat/AiurComposer';
import './command-review-card.css';
import './review-sheet.css';

type Option = CommandOption;
const PIPELINE = ['original', '3d', '2d'] as const;
const isOriginal = (option: Option) => option.layout?.stage === 'original';
// Mirrors `nextRung` in the contracts, which the web bundle does not import at runtime.
const nextRung = (phase: FidelityPhase): CommandAdvance =>
  phase === 'mock' ? 'prototype' : phase === 'prototype' ? 'build' : 'ship';
const RUNG_LABEL = { mock: 'Mock', prototype: 'Prototype', build: 'Build', polish: 'Polish', ship: 'Ship' } as const;

// Options laid out in rows become a matrix. A row whose stages are all original, 3D and 2D is a pipeline row and reads
// in that order; in any other row the original leads. A deck whose options lack a still or clip keeps the paged card,
// which can play or sound them.
function matrixRows(options: readonly Option[]) {
  if (!options.some((option) => option.layout?.row)) return undefined;
  if (
    options.some(
      (option) =>
        !option.media ||
        option.playable ||
        option.audio ||
        option.audioClips?.length ||
        mediaKindOf(option.media) === 'audio',
    )
  )
    return undefined;
  const rows = new Map<string, Option[]>();
  for (const option of options) {
    const row = option.layout?.row ?? option.label;
    rows.set(row, [...(rows.get(row) ?? []), option]);
  }
  return [...rows].map(([row, cells]) => {
    const stage = (option: Option) => PIPELINE.indexOf(option.layout?.stage as (typeof PIPELINE)[number]);
    const pipeline = cells.every((option) => stage(option) >= 0);
    return {
      id: row,
      label: row,
      cells: [...cells]
        .sort((left, right) =>
          pipeline ? stage(left) - stage(right) : Number(isOriginal(right)) - Number(isOriginal(left)),
        )
        .map((option) => ({
          optionId: option.id,
          label: option.label,
          media: { url: option.media!.url, kind: mediaKindOf(option.media!), poster: option.media!.poster },
          original: isOriginal(option),
          meta: option.meta,
        })),
    };
  });
}

export function CommandReviewCard({
  command,
  onAnswered,
  ticketState,
  onSendingChange,
  readOnly = false,
  creatorId,
}: {
  command: ReviewCommand;
  onAnswered(review: {
    likes: string[];
    dislikes: { option_id: string; reason?: string }[];
    notes?: string;
    advance?: CommandAdvance;
  }): void;
  ticketState?: string;
  onSendingChange?(sending: boolean): void;
  readOnly?: boolean;
  creatorId?: string;
}) {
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
  const [selectedOption, setSelectedOption] = useState(command.options[0]?.id ?? '');
  const [sending, setSending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();
  const [advanceFailed, setAdvanceFailed] = useState(false);
  const [zoom, setZoom] = useState<{ url: string; label: string }>();
  const [picking, setPicking] = useState<{ id: string; label: string; version: number }>();
  const drag = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const suppressImageClick = useRef(false);
  useEffect(() => {
    setSaved(false);
    setReReview(false);
    setSelectedOption(command.options[0]?.id ?? '');
    setVotes({});
    setReasons({});
    setPicking(undefined);
    setError(undefined);
  }, [command.version]);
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
  ) => {
    setSending(true);
    setError(undefined);
    try {
      const result = await api<{ advanced?: boolean }>(
        commandPath(command, `/${encodeURIComponent(command.decision_id)}/answer`),
        {
          method: 'POST',
          reauthenticate: true,
          json: {
            option_id: optionId,
            version: command.version,
            review,
            ...(review.dislikes.length && !review.likes.length ? { change_request: true } : {}),
            ...(advance ? { advance } : {}),
          },
        },
      );
      setAdvanceFailed(result?.advanced === false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: creatorCommandsQueryKey }),
        queryClient.invalidateQueries({ queryKey: gameCommandsQueryKey(commandSource(command)) }),
      ]);
      setSaved(true);
      setPicking(undefined);
      onAnswered(advance ? { ...review, advance } : review);
    } catch (error) {
      const body = error instanceof ApiError ? error.body : null;
      const held =
        body &&
        typeof body === 'object' &&
        'error' in body &&
        (body.error === 'review_ticket_held' ||
          (body.error &&
            typeof body.error === 'object' &&
            'code' in body.error &&
            body.error.code === 'review_ticket_held'));
      const ledgerPending =
        body && typeof body === 'object' && 'error' in body && body.error === 'review_ledger_pending';
      if (ledgerPending) {
        setSaved(true);
        setPicking(undefined);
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
    }
  };
  const rows = matrixRows(command.options);
  // An original is shown for comparison, never voted on.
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
    void send(optionId, review, approve);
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
    <section className="review-deck" aria-label={command.summary ?? command.title}>
      {command.phase && (
        <ol className="worker-review-phases" aria-label="Phase">
          {(['mock', 'prototype', 'build', ...(command.phase === 'polish' ? (['polish'] as const) : [])] as const).map(
            (rung) => (
              <li key={rung} aria-current={rung === command.phase ? 'step' : undefined}>
                {RUNG_LABEL[rung]}
              </li>
            ),
          )}
        </ol>
      )}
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
                  {option.playable ? (
                    <PlayableCard gameId={commandSource(command)} card={option} options={command.options} />
                  ) : option.media && mediaKindOf(option.media) === 'audio' ? (
                    <audio controls {...apiMediaProps(option.media.url)} aria-label={option.label} />
                  ) : option.media && mediaKindOf(option.media) === 'video' ? (
                    <>
                      <video
                        controls
                        playsInline
                        autoPlay
                        muted
                        loop
                        {...apiMediaProps(option.media.url)}
                        className="review-deck-media"
                      />
                      {option.meta && <MediaMeta meta={option.meta} />}
                    </>
                  ) : option.media ? (
                    <>
                      <button
                        type="button"
                        className="worker-review-image"
                        onClick={() => {
                          if (suppressImageClick.current) suppressImageClick.current = false;
                          else setZoom({ url: option.media!.url, label: option.label });
                        }}
                      >
                        <img {...apiMediaProps(option.media.url)} alt={option.label} className="review-deck-media" />
                      </button>
                      {option.meta && <MediaMeta meta={option.meta} />}
                    </>
                  ) : null}
                  {option.audio && (
                    <audio controls {...apiMediaProps(option.audio.url)} aria-label={`${option.label} audio`} />
                  )}
                  {option.audioClips?.map((clip, index) => (
                    <audio
                      key={`${clip.url}:${index}`}
                      controls
                      {...apiMediaProps(clip.url)}
                      aria-label={`${option.label} audio ${index + 2}`}
                    />
                  ))}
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
          Saved · sent to agent · Ticket state:{' '}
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
      {zoom && (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.stopPropagation();
          }}
        >
          <GlassDialog title="Review image" onClose={() => setZoom(undefined)}>
            <div className="worker-review-sheet worker-review-zoom">
              <img {...apiMediaProps(zoom.url)} alt={zoom.label} />
              <GlassButton onClick={() => setZoom(undefined)}>Close</GlassButton>
            </div>
          </GlassDialog>
        </div>
      )}
    </section>
  );
}
