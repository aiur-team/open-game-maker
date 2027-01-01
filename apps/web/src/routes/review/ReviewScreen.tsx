import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';

import { gamePath, reviewPath, type GameCommand } from '@ogm/contracts/browser';

import { findCommand, findCommandByNumber } from '../../features/commands-inbox/review-route';
import { withoutLinks } from '../../features/commands-inbox/review';
import { PlayLinkMessage } from '../play/PlayScreen';
import { useCheckStands } from '../admin/last-answer';
import { playLinkDenial, usePlayLink } from '../play/api';
import { queryClient } from '../../app/query';
import { useSession } from '../../lib/api/session';
import { gameCommandsQueryKey, useGameCommands } from '../../features/commands-inbox/commands';
import {
  DecisionVoiceControl,
  useDecisionVoice,
  useDucking,
  type DecisionVoiceTarget,
} from '../../features/commands-inbox/decision-voice';
import {
  reopenDraft,
  useDeckSendStatus,
  useIsSent,
  useSentChoice,
  useServerDrafts,
} from '../../features/commands-inbox/drafts';
import { ReviewDeck } from '../../features/commands-inbox/ReviewDeck';
import { ReportReview, type ReportVerdict } from '../../features/commands-inbox/ReportReview';
import { ReviewRows } from '../../features/commands-inbox/ReviewRows';
import { GlassButton, GlassStatus } from '../../components/glass';
import { useMyJobs } from '../../features/build-chat/jobs';
import { reviewTitle } from './title';
import { PreviewReviews } from './PreviewReviews';
import { usePreviews } from './previews';
import { RoundReviews, useReviewRounds } from './RoundReviews';
import { ReviewChoice } from './ReviewChoice';
import { CloseButton, ReviewFrame, ReviewHead, ReviewNotOpen, StepLink } from './ReviewFrame';
import { TicketConversation } from '../../features/worker-builds/TicketConversation';
import { commandReviewKey } from '../../features/worker-builds/review-row-key';
import { readSessionCommands, scopedAnswerKey } from '../../features/worker-builds/useAnsweredReviews';
import { sameDecision } from '../../features/worker-builds/useHistorySending';
import { roundAsks } from '../../features/worker-builds/ticket-rounds';
import { choiceLabel, choiceTone } from '../../features/worker-builds/decision-choice';
import './review-screen.css';

// The short link the Executor pushes to the creator (#591): `/<slug>/review/<n>`, the game's slug and the Command's
// number inside the game. A slug the game has outgrown is rewritten to the current one so the address heals.
// `/<slug>/review` with no number is the game's inbox: every open question as a row.
export function ShortReviewScreen() {
  const { slug = '', number } = useParams();
  const link = usePlayLink(slug);
  const { data: session } = useSession();
  // A refresh without an answer leaves an open review as it was, with its note, its chat and its call (#3825).
  const visit = JSON.stringify([slug, session?.user.id, session?.session?.id]);
  const known = useCheckStands(visit, link, link.isSuccess);

  if (link.isError && !known) return <PlayLinkMessage denial={playLinkDenial(link.error)} />;
  if (!link.data) {
    return (
      <ReviewFrame head={<h1>Review</h1>}>
        <p className="review-screen-state" role="status">
          Loading the review…
        </p>
      </ReviewFrame>
    );
  }
  const current = link.data.slug || slug;
  if (current !== slug) {
    if (number === undefined) return <Navigate replace to={reviewsPath(current)} />;
    if (/^[1-9]\d*$/.test(number)) return <Navigate replace to={reviewPath(current, Number(number))} />;
  }
  if (number === undefined)
    return (
      <ReviewList key={JSON.stringify([session?.user.id, session?.session?.id])} gameId={link.data.id} slug={current} />
    );
  // Keyed by the review so a deck's local view (its swipe, its open viewer) starts fresh; the votes themselves are
  // drafts kept per question, so moving between reviews never loses them or carries them across.
  return (
    <ReviewScreen
      key={JSON.stringify([link.data.id, number, session?.user.id, session?.session?.id])}
      gameId={link.data.id}
      slug={current}
      number={Number(number)}
      find={(commands) => findCommandByNumber(commands, number)}
    />
  );
}

function reviewsPath(slug: string): string {
  return `${gamePath(slug)}/review`;
}

// The questions the arrows walk: the game's numbered reviews, in number order.
function numbered(commands: readonly GameCommand[]): GameCommand[] {
  return commands
    .filter((command) => command.review_number !== undefined)
    .sort((a, b) => a.review_number! - b.review_number!);
}

// The game's inbox on its own screen: every open question as a row. The X goes back to the game.
function ReviewList({ gameId, slug }: { gameId: string; slug: string }) {
  const navigate = useNavigate();
  const { data: session } = useSession();
  const { commands, isPending, isError, accessDenied, refetch } = useGameCommands(gameId);
  useServerDrafts(gameId);
  const rows = numbered(commands);
  const previews = usePreviews(gameId);
  const rounds = useReviewRounds(gameId);
  return (
    <ReviewFrame
      headClass="review-screen-list-head"
      head={
        <>
          <h1>Reviews</h1>
          <CloseButton onClose={() => navigate(`/all?spotlight=${encodeURIComponent(gameId)}`, { flushSync: true })} />
        </>
      }
    >
      <div className="review-screen-body">
        <PreviewReviews
          gameId={gameId}
          creatorId={session?.user.id}
          readOnly={!session?.user.id}
          previews={previews.data?.previews ?? []}
        />
        <RoundReviews
          gameId={gameId}
          creatorId={session?.user.id}
          readOnly={!session?.user.id}
          rounds={rounds.data?.rounds ?? []}
        />
        {previews.isError || rounds.isError ? (
          <p className="review-screen-state" role="alert">
            Previews could not be loaded.
          </p>
        ) : null}
        {isError && !accessDenied && rows.length === 0 ? (
          <div className="review-screen-state">
            <p role="alert">Reviews could not be loaded.</p>
            <GlassButton onClick={() => void refetch()}>Retry</GlassButton>
          </div>
        ) : null}
        {rows.length > 0 ? (
          <ReviewRows
            canvas
            commands={rows}
            hrefOf={(command) => reviewPath(slug, command.review_number!)}
            actions={(command) =>
              command.report ? null : (
                <ReviewChoice
                  gameId={gameId}
                  command={command}
                  creatorId={session?.user.id}
                  sessionId={session?.session?.id}
                  disabled={!session?.user.id}
                />
              )
            }
          />
        ) : isPending ||
          (isError && !accessDenied) ||
          previews.isPending ||
          previews.isError ||
          rounds.isPending ||
          rounds.isError ? null : (previews.data?.previews.length ?? 0) === 0 &&
          (rounds.data?.rounds?.length ?? 0) === 0 ? (
          <p className="review-screen-state" role="status">
            No reviews right now.
          </p>
        ) : null}
      </div>
    </ReviewFrame>
  );
}

// The link before short links: `/game/<id>/review/<command or decision id>`. It moves to the short form once the
// game's slug and the Command's number are known; a Command that is no longer open shows the deck's closed state here.
export function LegacyReviewScreen() {
  const { gameId = '', commandId = '' } = useParams();
  const game = usePlayLink(gameId);
  const { data: session } = useSession();
  const { commands, isPending } = useGameCommands(gameId);
  const command = findCommand(commands, commandId);

  if (game.isPending || isPending) return null;
  const slug = game.data?.slug;
  if (slug && command?.review_number !== undefined) {
    return <Navigate replace to={reviewPath(slug, command.review_number)} />;
  }
  return (
    <ReviewScreen
      key={JSON.stringify([gameId, commandId, session?.user.id, session?.session?.id])}
      gameId={gameId}
      find={(open) => findCommand(open, commandId)}
    />
  );
}

// The review deck on its own screen (A3). It renders the same deck the game's inbox renders, in the studio's own look
// and chrome, and goes back to the game's inbox once the answer lands. The Command stays in the game's inbox after an
// answer until aiur marks it answered, so a reload of this link shows the deck's ending grid, not a second answer.
function ReviewScreen({
  gameId,
  slug,
  number,
  find,
}: {
  gameId: string;
  slug?: string;
  // The review's number from a short link: the arrows walk from it even once an answered review leaves the list.
  number?: number;
  find(commands: readonly GameCommand[]): GameCommand | undefined;
}) {
  const navigate = useNavigate();
  const { commands, isPending, isFetching, isError, refetch, accessDenied } = useGameCommands(gameId);
  const { data: session } = useSession();
  const command = find(commands);
  // A review sent earlier (moved away from, then back to) stays sent: no second deck to answer it again.
  const sentBefore = useIsSent(command);
  // A short link closes to the game's rows; a legacy link, with no slug to build them from, closes to the game.
  // The screen changes with the address, in the press itself: left on screen, this X would take the next press too.
  const back = () =>
    navigate(slug === undefined ? `/all?spotlight=${encodeURIComponent(gameId)}` : reviewsPath(slug), {
      flushSync: true,
    });
  const here = command?.review_number ?? number;
  const order = slug === undefined || here === undefined ? [] : numbered(commands);
  const before = order.filter((other) => other.review_number! < here!).at(-1);
  const after = order.find((other) => other.review_number! > here!);
  const place = order.findIndex((other) => other.review_number === here) + 1;
  const rounds = useReviewRounds(gameId).data?.rounds ?? [];
  const round =
    command &&
    (rounds.find(({ id }) => id === command.review_round_id) ??
      rounds.find((other) => roundAsks(other, command.decision_id)));
  const stepTo = (target: GameCommand | undefined) =>
    target === undefined || slug === undefined ? undefined : reviewPath(slug, target.review_number!);
  const nav =
    before !== undefined || after !== undefined
      ? {
          prev: <StepLink to={stepTo(before)} label="Previous question" icon="caretLeft" />,
          next: <StepLink to={stepTo(after)} label="Next question" icon="caretRight" />,
        }
      : undefined;

  // The decision as last read while open. A saved answer drops it from the open list, and changing that answer
  // reopens the same deck from here.
  const [seen, setSeen] = useState<GameCommand>();
  useEffect(() => {
    if (command !== undefined) setSeen(command);
  }, [command]);
  const [saved, setSaved] = useState<string>();
  const [savedChoice, setSavedChoice] = useState<{ version: string; choice?: string }>();
  const storedChoice = useSentChoice(command ?? seen);
  const correctionStatus = useDeckSendStatus(command ?? seen);
  const activeVersion = useRef('');
  activeVersion.current = `${(command ?? seen)?.decision_id}:${(command ?? seen)?.version}`;
  const currentChoice = savedChoice?.version === activeVersion.current ? savedChoice.choice : undefined;
  const [correcting, setCorrecting] = useState(0);
  const [voiceUsed, setVoiceUsed] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [reportSending, setReportSending] = useState(false);
  const [reviewSending, setReviewSending] = useState(false);
  /** When the chat was opened from here, while it is open. */
  const [conversation, setConversation] = useState<string>();
  const [reportSaved, setReportSaved] = useState<{ version: string; verdict: ReportVerdict }>();
  const currentReportSaved = reportSaved?.version === activeVersion.current ? reportSaved.verdict : undefined;
  useDucking(speaking);
  const shown = accessDenied
    ? undefined
    : (command ??
      (conversation || correcting > 0 || reportSending || reviewSending || currentReportSaved ? seen : undefined));

  // A spoken choice is saved by the voice agent, not by this screen: once a call has run and the decision is no longer
  // open on a fresh read, the answer landed. Worked out during render, so the screen goes straight to Saved and the
  // voice button stays mounted (an effect would render the "not open" state first and hang up the call).
  const spokenSave =
    !accessDenied &&
    !conversation &&
    voiceUsed &&
    seen !== undefined &&
    command === undefined &&
    !isFetching &&
    correcting === 0;
  // Latched, so a later refetch (each spoken turn asks for one) cannot drop the screen out of Saved mid-call.
  if (spokenSave && saved !== activeVersion.current) setSaved(activeVersion.current);

  // The Command's job is what gives the screen the app's voice support: the same build-chat voice target the composer
  // uses, naming this decision so the agent is briefed on it first. A Command without a job in hand keeps typing only.
  const { jobs } = useMyJobs();
  const voiceTarget = useMemo<Extract<DecisionVoiceTarget, { kind: 'build' }> | undefined>(() => {
    const decision = shown ?? seen;
    const job = decision === undefined ? undefined : jobs.find((candidate) => candidate.id === decision.job_id);
    if (decision === undefined || job === undefined) return undefined;
    return {
      kind: 'build',
      game_id: job.gameId,
      job_id: job.id,
      ticket: job.aiurIssueNumber === null ? '' : String(job.aiurIssueNumber),
      creator_id: job.creatorId,
      command_id: decision.decision_id,
    };
  }, [jobs, seen, shown]);

  const voiceController = useDecisionVoice({
    target: voiceTarget?.ticket ? voiceTarget : undefined,
    onLive: (live) => {
      if (live) setVoiceUsed(true);
    },
    onSpeaking: setSpeaking,
    onHeard: () => void queryClient.invalidateQueries({ queryKey: gameCommandsQueryKey(gameId) }),
  });
  const voice = <DecisionVoiceControl controller={voiceController} />;

  if (shown?.report) {
    return (
      <ReviewFrame>
        <ReportReview
          key={`${shown.decision_id}:${shown.version}`}
          gameId={gameId}
          command={shown}
          creatorId={session?.user.id}
          onClose={back}
          onAnswered={(verdict) => {
            const version = `${shown.decision_id}:${shown.version}`;
            if (activeVersion.current === version) setReportSaved({ version, verdict });
          }}
          onSending={setReportSending}
          saved={currentReportSaved}
          onNext={stepTo(after) ? () => navigate(stepTo(after)!, { replace: true }) : undefined}
        />
      </ReviewFrame>
    );
  }

  const answered = accessDenied ? undefined : (command ?? seen);
  const displayedChoice = currentChoice || storedChoice;
  // While a change is open the earlier answer is still on record, but the deck is what the creator is answering.
  if (
    !conversation &&
    ((saved && saved === activeVersion.current) || spokenSave || (sentBefore && correcting === 0)) &&
    answered !== undefined
  ) {
    return (
      <ReviewFrame
        head={
          <ReviewHead title="Saved" onClose={back}>
            {voice}
          </ReviewHead>
        }
      >
        <div className="review-screen-body review-screen-steps">
          {displayedChoice && (
            <GlassStatus tone={choiceTone(displayedChoice)}>{choiceLabel(displayedChoice)}</GlassStatus>
          )}
          {correctionStatus === 'failed' && <p role="alert">The change did not send. Try again.</p>}
          {nav?.prev}
          {/* A Command with no job answers through its game's own aiur, which cannot take a changed answer. */}
          {answered.job_id === null ? null : (
            <GlassButton
              disabled={correctionStatus === 'pending'}
              onClick={() => {
                // A correction starts from a fresh deck rather than the votes already sent.
                if (!reopenDraft(answered)) return;
                setSaved(undefined);
                setCorrecting((count) => count + 1);
              }}
            >
              Change
            </GlassButton>
          )}
          {nav?.next}
        </div>
      </ReviewFrame>
    );
  }

  if (shown === undefined) {
    return (
      <ReviewNotOpen
        failed={isError && !accessDenied}
        loading={isPending}
        onRetry={() => void refetch()}
        onClose={back}
      />
    );
  }

  const onAnswered = (choice?: string) => {
    if (activeVersion.current !== `${shown.decision_id}:${shown.version}`) return;
    setSavedChoice({ version: `${shown.decision_id}:${shown.version}`, choice });
    setSaved(`${shown.decision_id}:${shown.version}`);
    setCorrecting(0);
  };
  const closeConversation = () => {
    setConversation(undefined);
    const answers = session?.user.id ? readSessionCommands(scopedAnswerKey(session.user.id, session.session?.id)) : [];
    // An answer from before the chat is the one being changed.
    const answer = answers.find(({ command: prior, at = '' }) => sameDecision(prior, shown) && at >= conversation!);
    if (answer) onAnswered(answer.review?.choice);
  };

  return (
    <ReviewFrame
      head={
        <ReviewHead
          title={reviewTitle(withoutLinks(shown.title))}
          place={order.length > 1 && place > 0 ? `${place} of ${order.length}` : undefined}
          onClose={back}
          onChat={shown.ticket ? () => setConversation(new Date().toISOString()) : undefined}
        />
      }
    >
      <div className="review-screen-body review-screen-deck">
        {!conversation && (
          <ReviewDeck
            key={`${shown.version}:${correcting}`}
            gameId={gameId}
            command={shown}
            owner={session?.user.id ? { creatorId: session.user.id, sessionId: session.session?.id } : undefined}
            voice={voice}
            round={round?.round}
            onAnswered={onAnswered}
            onSendingChange={setReviewSending}
            correcting={correcting > 0}
          />
        )}
        {nav && (
          <div className="review-screen-steps">
            {nav.prev}
            {nav.next}
          </div>
        )}
      </div>
      {conversation && shown.ticket && (
        <TicketConversation
          creatorId={session?.user.id}
          ticket={{ gameId, ticket: shown.ticket, title: shown.title, reviewKey: commandReviewKey(shown) }}
          reviewVoice={voiceController.available || voiceController.checkingAvailability ? voice : undefined}
          onClose={closeConversation}
        />
      )}
    </ReviewFrame>
  );
}
