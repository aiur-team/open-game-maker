import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameCommand } from '@ogm/contracts/browser';

import { GlassButton, GlassChoice, GlassNoteField, GlassOrb } from '../../components/glass';
import { activateGlassOnEnter } from '../../components/glass/activation';
import { answerCommand } from '../../features/commands-inbox/commands';
import {
  markSent,
  saveDraft,
  useDeckDraft,
  usePictureChoiceDraft,
  useServerDrafts,
} from '../../features/commands-inbox/drafts';
import { letterOf, mediaKindOf, reviewOf, withoutLinks } from '../../features/commands-inbox/review';
import { ReReviewCheckbox } from '../../features/worker-builds/ReReviewCheckbox';
import { commandChoice } from '../../features/worker-builds/decision-choice';
import { TicketConversation } from '../../features/worker-builds/TicketConversation';
import { TicketScenes } from '../../features/worker-builds/TicketScenes';
import { apiMediaProps } from '../../lib/api/origin';
import { useSession } from '../../lib/api/session';
import { rememberScopedAnswer } from '../../features/worker-builds/useAnsweredReviews';
import { reviewTitle } from './title';
import { useReviewDictation } from './useReviewDictation';
import './picture-review.css';

type PictureCommand = Omit<GameCommand, 'options'> & {
  options: (GameCommand['options'][number] & { media: NonNullable<GameCommand['options'][number]['media']> })[];
};

export function isPictureReview(command: GameCommand): command is PictureCommand {
  return (
    command.pick !== 'many' &&
    !command.play_url &&
    command.options.every(
      ({ media, audio, audioClips, playable }) =>
        media !== undefined && mediaKindOf(media) === 'image' && !audio && !audioClips?.length && !playable,
    )
  );
}

// Review.dc.html, canvas 1797062506-120d. The choice and its notes use the same answer route as the review deck.
export function PictureReview({
  gameId,
  command,
  position,
  total,
  voice,
  onClose,
  onSkip,
  onAnswered,
  onCloseConversation,
  onSendingChange,
}: {
  gameId: string;
  command: PictureCommand;
  position: number;
  total: number;
  voice: ReactNode;
  onClose(): void;
  onSkip(): void;
  onAnswered(choice?: string): void;
  onCloseConversation(): void;
  onSendingChange?(sending: boolean): void;
}) {
  const { data: session } = useSession();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const creatorId = session?.user.id;
  const draftLoading = useServerDrafts(gameId);
  const [conversation, setConversation] = useState(false);
  const [picture, select] = usePictureChoiceDraft(command);
  const [draft, dispatch] = useDeckDraft(command);
  const { note, reReview } = draft;
  const previous = reviewOf(draft);
  const chosen = command.options.find(({ id }) => id === (picture ?? previous.likes[0]));
  const title = reviewTitle(withoutLinks(command.title));
  const setNote = (text: string) => dispatch({ type: 'set-note', text });
  const dictation = useReviewDictation(gameId, creatorId, (text) =>
    setNote([note.trimEnd(), text].filter(Boolean).join(' ').slice(0, 1000)),
  );
  const answer = useMutation({
    mutationFn: (optionId: string) =>
      answerCommand(
        gameId,
        command,
        optionId,
        {
          ...previous,
          likes: [optionId],
          dislikes: previous.dislikes.filter(({ option_id }) => option_id !== optionId),
        },
        creatorId,
      ),
    onSuccess: (result, optionId) => {
      if (!mounted.current) return;
      const choice = commandChoice(command, [optionId], optionId);
      if (creatorId && choice && result === 'ledger-pending')
        rememberScopedAnswer(
          creatorId,
          session?.session?.id,
          { ...command, game_id: gameId, game_title: '' },
          {
            ...previous,
            likes: [optionId],
            dislikes: previous.dislikes.filter(({ option_id }) => option_id !== optionId),
            optionId,
            choice,
          },
          true,
        );
      markSent(command, choice);
      onAnswered(choice);
    },
  });
  useEffect(() => {
    onSendingChange?.(answer.isPending);
  }, [answer.isPending, onSendingChange]);

  useEffect(() => {
    if (!draftLoading) saveDraft(gameId, command);
  }, [command, draft, draftLoading, gameId, picture]);
  const editingDisabled = draftLoading || answer.isPending;

  return (
    <div className="picture-review" onKeyDown={activateGlassOnEnter}>
      <header className="picture-review-top">
        <GlassOrb size="sm" aria-label="Close" onClick={onClose}>
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </GlassOrb>
        <div className="picture-review-title">
          <p>{title}</p>
          <span>
            {position} of {total}
          </span>
        </div>
        <GlassOrb
          size="sm"
          aria-label="Open conversation"
          disabled={command.ticket === null || dictation.phase !== 'idle'}
          onClick={() => setConversation(true)}
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
          </svg>
        </GlassOrb>
      </header>
      <div className="picture-review-question" data-decision-pending>
        <h1>{withoutLinks(command.question)}</h1>
        <div className="picture-review-options" role="group" aria-label="Choose an option">
          {command.options.map((option) => {
            const letter = letterOf(command.options, option.id);
            return (
              <GlassChoice
                key={option.id}
                aria-label={`${letter}, ${withoutLinks(option.label)}`}
                letter={letter}
                presentation="review"
                selected={chosen?.id === option.id}
                disabled={editingDisabled}
                onClick={() => select(option.id)}
              >
                <img {...apiMediaProps(option.media.url)} alt="" />
              </GlassChoice>
            );
          })}
        </div>
        {command.ticket && <TicketScenes gameId={gameId} ticket={command.ticket} />}
      </div>
      <footer className="picture-review-footer">
        <GlassNoteField
          label="Note (optional)"
          presentation="review"
          placeholder="Add a note"
          rows={1}
          maxLength={1000}
          value={note}
          disabled={editingDisabled}
          onChange={(event) => setNote(event.target.value)}
        >
          <ReReviewCheckbox
            checked={reReview}
            disabled={editingDisabled}
            onChange={(checked) => dispatch({ type: 'set-re-review', checked })}
          />
          <GlassOrb
            size="sm"
            aria-label={dictation.phase === 'recording' ? 'Stop dictation' : 'Dictate'}
            tone={dictation.phase === 'recording' ? 'danger' : 'glass'}
            disabled={!dictation.available || dictation.phase === 'transcribing' || editingDisabled}
            onClick={dictation.toggle}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
            </svg>
          </GlassOrb>
        </GlassNoteField>
        {dictation.phase === 'transcribing' && <p role="status">Transcribing…</p>}
        {dictation.error && <p role="alert">{dictation.error}</p>}
        {answer.isError && <p role="alert">The review did not send. Try again.</p>}
        <div className="picture-review-actions">
          <GlassButton tone="ghost" labelStyle="body" disabled={answer.isPending} onClick={onSkip}>
            Skip
          </GlassButton>
          <GlassButton
            tone="warn"
            labelStyle="body"
            disabled={!chosen || editingDisabled || dictation.phase !== 'idle'}
            onClick={() => {
              if (chosen) answer.mutate(chosen.id);
            }}
          >
            {answer.isPending ? 'Sending…' : chosen ? `Send ${letterOf(command.options, chosen.id)}` : 'Send'}
          </GlassButton>
        </div>
      </footer>
      {conversation && command.ticket !== null && (
        <TicketConversation
          creatorId={creatorId}
          ticket={{ gameId, ticket: command.ticket, title }}
          reviewVoice={voice}
          onClose={() => {
            onCloseConversation();
            setConversation(false);
          }}
        />
      )}
    </div>
  );
}
