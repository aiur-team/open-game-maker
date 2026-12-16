import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { GameCommand } from '@ogm/contracts/browser';

import { ReReviewCheckbox, ReviewNoteField } from '../../features/worker-builds/ReReviewCheckbox';
import { GlassButton } from '../../components/glass';
import { answerCommand } from '../../features/commands-inbox/commands';
import { markSent } from '../../features/commands-inbox/drafts';
import { letterOf, withoutLinks } from '../../features/commands-inbox/review';
import { commandChoice } from '../../features/worker-builds/decision-choice';

export function ReviewChoice({
  gameId,
  command,
  creatorId,
  sessionId,
  disabled = false,
}: {
  gameId: string;
  command: GameCommand;
  creatorId?: string;
  sessionId?: string;
  disabled?: boolean;
}) {
  const identity = JSON.stringify([creatorId, sessionId, gameId, command.decision_id, command.version]);
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [note, setNote] = useState('');
  const [reReview, setReReview] = useState(false);
  const [votes, setVotes] = useState<Record<string, 'like' | 'dislike'>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const answer = useMutation({
    mutationFn: async ({
      optionId,
      review,
      creator,
    }: {
      optionId: string;
      review?: import('@ogm/contracts/browser').CommandReview;
      creator?: string;
      identity: string;
    }) => {
      if (command.pick === 'many') {
        if (creator) await answerCommand(gameId, command, optionId, review, creator);
        else await answerCommand(gameId, command, optionId, review);
        return;
      }
      const actualReview =
        note.trim() || reReview
          ? { likes: [optionId], dislikes: [], ...(note.trim() ? { notes: note.trim() } : {}), reReview }
          : undefined;
      if (creator) await answerCommand(gameId, command, optionId, actualReview, creator);
      else await answerCommand(gameId, command, optionId, actualReview);
    },
    onSuccess: (_data, { optionId, review, identity: submittedIdentity }) => {
      if (mounted.current && currentIdentity.current === submittedIdentity)
        markSent(
          command,
          commandChoice(command, review?.likes ?? [optionId], optionId) ??
            (command.pick === 'many' ? 'None of these' : undefined),
        );
    },
  });
  if (command.pick === 'many') {
    const likes = command.options.filter(({ id }) => votes[id] === 'like').map(({ id }) => id);
    const dislikes = command.options.filter(({ id }) => votes[id] === 'dislike');
    const selected = likes[0] ?? command.recommend ?? command.options[0]!.id;
    return (
      <div className="review-choice">
        {command.options.map((option) => (
          <fieldset className="review-choice-vote" key={option.id}>
            <legend>
              {letterOf(command.options, option.id)}: {withoutLinks(option.label)}
            </legend>
            <GlassButton
              tone={votes[option.id] === 'like' ? 'go' : 'glass'}
              aria-pressed={votes[option.id] === 'like'}
              disabled={answer.isPending || disabled}
              onClick={() =>
                setVotes((current) => {
                  const next = { ...current };
                  if (next[option.id] === 'like') delete next[option.id];
                  else next[option.id] = 'like';
                  return next;
                })
              }
            >
              Like
            </GlassButton>
            <GlassButton
              tone={votes[option.id] === 'dislike' ? 'danger' : 'glass'}
              aria-pressed={votes[option.id] === 'dislike'}
              disabled={answer.isPending || disabled}
              onClick={() =>
                setVotes((current) => {
                  const next = { ...current };
                  if (next[option.id] === 'dislike') delete next[option.id];
                  else next[option.id] = 'dislike';
                  return next;
                })
              }
            >
              Dislike
            </GlassButton>
            {votes[option.id] !== undefined ? (
              <ReviewNoteField
                label={`Note for ${letterOf(command.options, option.id)} (optional)`}
                value={reasons[option.id] ?? ''}
                disabled={answer.isPending}
                maxLength={1000}
                onChange={(text) => setReasons((current) => ({ ...current, [option.id]: text }))}
              />
            ) : null}
          </fieldset>
        ))}
        <ReviewNoteField value={note} disabled={answer.isPending} maxLength={2000} onChange={setNote}>
          <ReReviewCheckbox checked={reReview} disabled={answer.isPending} onChange={setReReview} />
        </ReviewNoteField>
        <GlassButton
          disabled={answer.isPending || disabled}
          onClick={() => {
            const likes = command.options.filter(({ id }) => votes[id] === 'like').map(({ id }) => id);
            const liked_notes = command.options.flatMap(({ id }) =>
              votes[id] === 'like' && reasons[id]?.trim() ? [{ option_id: id, reason: reasons[id] }] : [],
            );
            const dislikes = command.options
              .filter(({ id }) => votes[id] === 'dislike')
              .map(({ id }) => ({ option_id: id, ...(reasons[id]?.trim() ? { reason: reasons[id] } : {}) }));
            const review = {
              likes,
              dislikes,
              ...(liked_notes.length ? { liked_notes } : {}),
              ...(note.trim() ? { notes: note } : {}),
              reReview,
            };
            answer.mutate({ optionId: selected, review, creator: creatorId, identity });
          }}
        >
          {likes.length || dislikes.length ? 'Send review' : 'None'}
        </GlassButton>
        {answer.isError ? <p role="alert">The review did not send. Refresh and try again.</p> : null}
      </div>
    );
  }
  return (
    <div className="review-choice">
      <ReviewNoteField value={note} disabled={answer.isPending} maxLength={2000} onChange={setNote}>
        <ReReviewCheckbox checked={reReview} disabled={answer.isPending} onChange={setReReview} />
      </ReviewNoteField>
      <div className="review-choice-options" aria-label="Choose an option">
        {command.options.map((option) => (
          <GlassButton
            key={option.id}
            disabled={answer.isPending || disabled}
            aria-label={`Choose ${letterOf(command.options, option.id)}: ${withoutLinks(option.label)}`}
            onClick={() => answer.mutate({ optionId: option.id, creator: creatorId, identity })}
          >
            {letterOf(command.options, option.id)}
          </GlassButton>
        ))}
      </div>
      {answer.isError ? <p role="alert">The review did not send. Refresh and try again.</p> : null}
    </div>
  );
}
