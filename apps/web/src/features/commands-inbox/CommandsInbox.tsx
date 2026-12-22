import { useEffect, useRef, useState } from 'react';

import type { GameCommand } from '@ogm/contracts';
import { reviewPath } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import { GlassOrb, GlassPane } from '../../components/glass';
import { AiurCommands, gameScope, type AiurCommandAnswer } from '../aiur/embed';
import { CommandOptions } from './CommandOptions';
import { answerCommand, useGameCommands } from './commands';
import { withoutLinks } from './review';
import { isReviewDeck } from './ReviewDeck';
import { ReviewRowLink } from './ReviewRows';
import './commands-inbox.css';

// One game's open Commands (M3): the same list the embeddable `<aiur-commands>` component renders when aiur ships it.
// Answering goes through the job's Command route when a job owns the Command, and through the game's own route when
// it does not; either way the answer lands in aiur's canonical Decision API. A Command whose options carry media (A3)
// is a row: its first sample, a short title and its open, draft or sent state; a tap opens its deck on the review
// screen, where the arrows walk the game's other questions.
export function CommandsInbox({
  gameId,
  slug,
  onOpenJob,
  onInitialSettled,
  initialSelectionKey,
}: {
  gameId: string;
  slug?: string | null;
  onOpenJob(jobId: string): void;
  onInitialSettled?(): void;
  initialSelectionKey?: string;
}) {
  const { commands, isPending, isFetching } = useGameCommands(gameId);
  const notified = useRef<{ gameId: string; key: string | undefined } | null>(null);
  useEffect(() => {
    if (
      isPending ||
      isFetching ||
      (notified.current?.gameId === gameId && notified.current.key === initialSelectionKey)
    )
      return;
    notified.current = { gameId, key: initialSelectionKey };
    onInitialSettled?.();
  }, [gameId, initialSelectionKey, isPending, isFetching, onInitialSettled]);
  const [answering, setAnswering] = useState<string>();

  if (commands.length === 0) return null;

  const answer = async (command: GameCommand, optionId: string, review?: import('@ogm/contracts').CommandReview) => {
    setAnswering(command.command_id);
    try {
      await answerCommand(gameId, command, optionId, review);
    } catch {
      // The Command stays in the inbox; the route's status (409 for a Command another writer answered) is final.
    } finally {
      setAnswering(undefined);
    }
  };
  const fromComponent = (detail: AiurCommandAnswer) => {
    // The Command id is unique across the inbox; a Command with no job carries aiur's decision id as its Command id.
    const command = commands.find((candidate) => candidate.command_id === detail.command_id);
    if (command) void answer(command, detail.option_id, detail.review);
  };

  return (
    <AiurCommands
      scope={gameScope(
        gameId,
        commands.flatMap((command) => (command.ticket === null ? [] : [command.ticket])),
      )}
      commands={commands}
      onAnswer={fromComponent}
    >
      <ul className="commands-inbox" aria-label="Requests">
        {commands.map((command) => {
          const jobId = command.job_id;
          return (
            <li className="commands-inbox-entry" key={command.command_id}>
              <GlassPane className="commands-inbox-item">
                {command.report || isReviewDeck(command) ? (
                  <ReviewRowLink command={command} href={deckHref(gameId, slug, command)} />
                ) : (
                  <>
                    <p className="commands-inbox-question">{withoutLinks(command.question)}</p>
                    <CommandOptions
                      key={`${command.decision_id}:${command.version}`}
                      command={command}
                      disabled={answering !== undefined}
                      onAnswer={(optionId, review) => void answer(command, optionId, review)}
                    />
                  </>
                )}
                {/* A Command read from the game's own aiur instance belongs to no job, so there is no conversation here
                to open; the job's Commands keep the button. */}
                {jobId !== null && (
                  <GlassOrb
                    aria-label={`Open ${command.title}`}
                    className="commands-inbox-open"
                    size="sm"
                    onClick={() => onOpenJob(jobId)}
                  >
                    <Icon name="speak" />
                  </GlassOrb>
                )}
              </GlassPane>
            </li>
          );
        })}
      </ul>
    </AiurCommands>
  );
}

// The deck's own screen: the short link when the game has a slug and the Command a number, the legacy link otherwise.
function deckHref(gameId: string, slug: string | null | undefined, command: GameCommand): string {
  if (slug && command.review_number !== undefined) return reviewPath(slug, command.review_number);
  return `/game/${encodeURIComponent(gameId)}/review/${encodeURIComponent(command.command_id)}`;
}
