import { AiurHttpError, type Decision } from '@ogm/aiur-client';
import type { CommandReview, DesignDecision } from '@ogm/contracts';

import type { ChatJob } from '../app/registry.js';
import type { AppDeps } from '../app/types.js';
import { getChatRuntime } from '../build-chat/routes.js';
import {
  getChatRow,
  parseCommand,
  pickedNothing,
  standingOption,
  updateCommand,
  type ChatRow,
  type StoredCommand,
} from '../build-chat/store.js';
import { notifyExecutor } from '../design-decisions/notify.js';
import { isDesignJob, latestForCommand, tryRecordDesignDecision } from '../design-decisions/store.js';
import {
  likedNothing,
  nothingPickedText,
  reviewDecisionFields,
  reviewMessage,
  reviewProblem,
} from '../reviews/review-answer.js';
import { answerOf, rationale, type AnswerSource } from './answer-words.js';
import { answeredOption, answeredVersion, nativeDraftChoicePatch, statusOf } from './correlate.js';
import { isAppOwned } from './app-owned.js';
import { correctAnswer, correctionPatch, linkedFor } from './correction.js';
import { withJobRoundDelivery } from './round-delivery.js';
import { recordReviewOf, writeInbox } from './answer-records.js';

export type AnswerOutcome =
  | { kind: 'not_linked' }
  | { kind: 'invalid_option' }
  | { kind: 'review_invalid'; reason: string }
  | { kind: 'client_unavailable' }
  | { kind: 'answered'; decisionId: string; optionId?: string }
  | { kind: 'superseded'; decisionId: string; optionId?: string; supersedes: string | null }
  // `optionId`: the answer that stands, when another answer came first.
  | { kind: 'conflict'; status: 'open' | 'answered'; optionId?: string };

export type AnswerInput = {
  deps: AppDeps;
  job: ChatJob;
  row: ChatRow;
  // Absent, or ignored, when the review likes nothing: then no option was picked (#4850).
  optionId?: string;
  expectedVersion?: number;
  source: AnswerSource;
  // A review deck's like/dislike map, when the Command's options carry media. Validated against the Command before
  // anything is answered, so a client cannot name a card the Command does not have.
  review?: CommandReview;
  creatorId?: string;
  roundPrincipalId?: string;
  // Where the player gave the answer. A spoken answer from two-way voice takes this same path, so the chat row, the
  // inbox, the decision history and aiur all hold one record whichever way the creator answered.
  channel?: 'chat' | 'voice';
  now?: () => Date;
};

function winnerPatch(decision: Decision, row: ChatRow, command: StoredCommand) {
  const status = statusOf(decision);
  const optionId = answeredOption(decision);
  return {
    ...nativeDraftChoicePatch(decision, row, command),
    version: decision.version,
    status,
    ...(optionId === undefined ? {} : { option_id: optionId }),
  };
}

// Records the design decision behind an answered Command and, when the answer changes an earlier decision or stands
// as a provisional default, tells the Executor so it can re-plan. Non-design Commands record nothing. `late` marks the
// answer as a change to a Command aiur had already answered, which is what the Executor has to hear about — even when
// the earlier answer never reached this history, so `previous` may be null there.
async function recordAnswer(
  input: AnswerInput,
  command: StoredCommand,
  optionId: string | undefined,
  previous: DesignDecision | null,
  late: boolean,
): Promise<void> {
  const { deps, job } = input;
  if (!isDesignJob(job.kind)) return;
  const result = tryRecordDesignDecision(
    deps.db,
    {
      gameId: job.gameId,
      jobId: job.jobId,
      ticket: job.aiur?.ticket ?? null,
      commandId: command.command_id ?? input.row.id,
      decisionId: command.decision_id,
      question: command.question,
      options: command.options.map(({ id, label }) => ({ id, label })),
      recommended: command.recommend ?? null,
      chosen: optionId ?? null,
      origin: input.source === 'default' ? 'default' : 'player',
      skipped: input.source === 'skip',
    },
    deps.log,
  );
  // The Command is already answered. A history write that failed is logged by the recorder and must not undo the answer,
  // and there is no decision id to name to the Executor, so no notification goes out.
  if (result === null || !result.changed) return;
  const { decision } = result;
  if (input.source === 'default') {
    await notifyExecutor(deps, job.aiur?.daemonSlug, job.gameId, {
      kind: 'default',
      decision,
      afterMs: deps.config.designDefaultMs,
    });
    return;
  }
  if (!late) return;
  const said = likedNothing(input.review) ? reviewMessage(command.options, input.review) : undefined;
  await notifyExecutor(deps, job.aiur?.daemonSlug, job.gameId, { kind: 'superseded', decision, previous, said });
}

// Answers one aiur Command through aiur's canonical decision path and records the design decision behind it. A Command
// that aiur already answered keeps that answer: for a design decision a later answer is recorded as a new decision
// that supersedes the earlier one and the Executor re-plans, because an answered aiur decision cannot be re-answered.
// Any other job's ticket is told of the change (correction.ts).
const answerLocks = new Map<string, Promise<void>>();

export async function answerCommand(input: AnswerInput): Promise<AnswerOutcome> {
  const key = input.row.id;
  const previous = answerLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  answerLocks.set(key, current);
  await previous;
  try {
    const row = getChatRow(input.deps.sqlite, key);
    // Older apps send the recommended option beside a review that liked nothing. No like means no option, here and below.
    const optionId = likedNothing(input.review) ? undefined : input.optionId;
    return row ? await withJobRoundDelivery({ ...input, row, optionId }, answerCommandLocked) : { kind: 'not_linked' };
  } finally {
    release();
    if (answerLocks.get(key) === current) answerLocks.delete(key);
  }
}

// Saves an accepted answer: the asking agent's inbox, the chat row, the decision history and the game's feedback.
async function settle(
  input: AnswerInput,
  command: StoredCommand,
  patch: Partial<StoredCommand>,
  previous: ReturnType<typeof latestForCommand>,
) {
  const { deps, job, row, optionId, review } = input;
  // Aiur carries a review's words itself; an app-owned question's agent reads them in its inbox.
  const words = likedNothing(review)
    ? nothingPickedText(command.options, review)
    : review && isAppOwned(command)
      ? reviewMessage(command.options, review)
      : undefined;
  await writeInbox(deps, job, command, row, optionId, 'answered', words);
  updateCommand(deps.sqlite, row.id, {
    ...patch,
    status: 'answered',
    option_id: optionId,
    answer_origin: input.source,
    ...(review === undefined ? {} : { review }),
  });
  getChatRuntime(deps).hub.publish(job.jobId);
  await recordAnswer(input, command, optionId, previous, false);
  recordReviewOf(input, command, optionId);
}

async function answerCommandLocked(input: AnswerInput): Promise<AnswerOutcome> {
  const { deps, job, row, optionId } = input;
  const command = parseCommand(row);
  if (command === null || command.decision_id === '' || command.version === undefined || !linkedFor(job, command)) {
    return { kind: 'not_linked' };
  }
  const draft = job.jobId.startsWith('draft:');
  const answerVersion = draft && command.status === 'answered' ? command.answer_version : undefined;
  if (input.expectedVersion !== undefined && input.expectedVersion !== (answerVersion ?? command.version)) {
    return { kind: 'conflict', status: command.status === 'open' ? 'open' : 'answered' };
  }
  const option = command.options.find(({ id }) => id === optionId);
  const review = input.review;
  if (!option && !likedNothing(review)) return { kind: 'invalid_option' };
  if (review !== undefined) {
    const problem = reviewProblem(command.options, review);
    if (problem !== null) return { kind: 'review_invalid', reason: problem };
  }
  const fields = review === undefined ? undefined : reviewDecisionFields(command.options, review, optionId);

  const design = isDesignJob(job.kind);
  const previous = design ? latestForCommand(deps.db, job.gameId, command.command_id ?? row.id) : null;
  if (command.status === 'answered') {
    // The same answer again — a double click or a retry — is the answer already standing, not a conflict. A corrected
    // answer stands in place of aiur's.
    const standing = standingOption(command);
    if (standing === optionId && (optionId !== undefined || pickedNothing(command)))
      return { kind: 'answered', decisionId: command.decision_id, optionId };
    // An app-owned question's agent already has the first answer; a different one can't follow it (#4919).
    if (isAppOwned(command) || draft || (standing === undefined && !pickedNothing(command)))
      return { kind: 'conflict', status: 'answered', ...(standing === undefined ? {} : { optionId: standing }) };
    if (!design) {
      if (!(await correctAnswer(deps, job, row, command, optionId, review))) return { kind: 'client_unavailable' };
      recordReviewOf(input, command, optionId);
      return { kind: 'superseded', decisionId: command.decision_id, optionId, supersedes: null };
    }
    await recordAnswer(input, command, optionId, previous, true);
    updateCommand(deps.sqlite, row.id, correctionPatch(command, optionId, review));
    getChatRuntime(deps).hub.publish(job.jobId);
    recordReviewOf(input, command, optionId);
    const latest = latestForCommand(deps.db, job.gameId, command.command_id ?? row.id);
    return {
      kind: 'superseded',
      decisionId: command.decision_id,
      optionId,
      supersedes: latest?.supersedes ?? null,
    };
  }

  if (isAppOwned(command)) {
    await settle(input, command, { status: 'answered' as const }, previous);
    return { kind: 'answered', decisionId: command.decision_id, optionId };
  }
  if (!job.aiur) return { kind: 'not_linked' };
  const client = await deps.registry.aiurClientFor?.(job.aiur.daemonSlug);
  if (!client) return { kind: 'client_unavailable' };
  const commandId = command.command_id ?? row.id;

  try {
    let decided: Decision;
    let confirmedDraftRevision = false;
    // Draft choices and verdict reviews use the creator grant so Aiur can accept decisions that require a human.
    if (input.creatorId && job.aiur.ticket) {
      if (!client.answerAsCreator) return { kind: 'client_unavailable' };
      await client.answerAsCreator(command.decision_id, {
        ticket: job.aiur.ticket,
        principal: input.creatorId,
        expected_version: command.version,
        idempotency_key: `ogm:${input.source}:${commandId}:${command.version}`,
        rationale: rationale(input.source, option?.label, fields?.rationale, input.channel),
        ...(fields ? { response: fields.response } : { option: optionId! }),
      });
      decided = await client.decision(command.decision_id);
      const winner = winnerPatch(decided, row, command);
      const acceptedVersion = draft && fields === undefined ? answeredVersion(decided) : undefined;
      confirmedDraftRevision = acceptedVersion === (input.expectedVersion ?? command.version);
      const visibleChoiceChanged =
        input.expectedVersion !== undefined &&
        (decided.question !== command.question ||
          decided.options.find(({ id }) => id === optionId)?.label !== option?.label);
      // The scoped API can return HTTP 200 for stale, withdrawn or already answered commands.
      // A plain choice must match the stored answer. Custom reviews carry their choice in the review payload.
      if (
        fields === undefined &&
        (winner.status !== 'answered' ||
          winner.option_id !== optionId ||
          (acceptedVersion === undefined ? visibleChoiceChanged : !confirmedDraftRevision))
      ) {
        if (winner.status !== 'open') await writeInbox(deps, job, command, row, winner.option_id, winner.status);
        updateCommand(deps.sqlite, row.id, winner);
        getChatRuntime(deps).hub.publish(job.jobId);
        return winner.status === 'open'
          ? { kind: 'conflict', status: 'open' }
          : { kind: 'conflict', status: 'answered', optionId: winner.option_id };
      }
    } else {
      decided = await client.decide(command.decision_id, {
        ...answerOf(optionId, fields?.response),
        expected_version: command.version,
        idempotency_key: `ogm:${input.source}:${commandId}:${command.version}`,
        rationale: rationale(input.source, option?.label, fields?.rationale, input.channel),
        // aiur's "alternatives considered" are the likes left over once the answer's card is taken out; the whole map
        // travels in `response`, so nothing is lost when there are none.
        ...(fields === undefined
          ? {}
          : {
              ...(fields.alternatives_considered === undefined
                ? {}
                : { alternatives_considered: fields.alternatives_considered }),
            }),
      });
    }

    const patch = {
      ...winnerPatch(decided, row, command),
      // A poll may have refreshed the row after submission. Retain the options the creator actually answered.
      ...(confirmedDraftRevision
        ? {
            question: command.question,
            options: command.options,
            recommend: command.recommend,
            choice_kind: command.choice_kind,
          }
        : {}),
      status: 'answered' as const,
      option_id: optionId,
      answer_origin: input.source,
      ...(draft ? { answer_version: command.version } : {}),
    };
    await settle(input, command, patch, previous);
    return { kind: 'answered', decisionId: command.decision_id, optionId };
  } catch (error) {
    if (!(error instanceof AiurHttpError) || error.status !== 409) throw error;
    const winner = await client.decision(command.decision_id);
    const patch = winnerPatch(winner, row, command);
    if (patch.status === 'open') {
      updateCommand(deps.sqlite, row.id, patch);
      getChatRuntime(deps).hub.publish(job.jobId);
      return { kind: 'conflict', status: 'open' };
    }
    await writeInbox(deps, job, command, row, patch.option_id, patch.status);
    updateCommand(deps.sqlite, row.id, patch);
    getChatRuntime(deps).hub.publish(job.jobId);
    // Someone answered first. Their answer stands, unless this is a design decision the player answered after the
    // default already took it: then the player's answer is the later one and the decision history records it.
    const winnerOption = patch.option_id;
    if (design && input.source !== 'default' && winnerOption !== undefined && winnerOption !== optionId) {
      await recordAnswer(input, { ...command, status: 'answered', option_id: winnerOption }, optionId, previous, true);
      updateCommand(deps.sqlite, row.id, correctionPatch(command, optionId, review));
      getChatRuntime(deps).hub.publish(job.jobId);
      recordReviewOf(input, command, optionId);
      const latest = latestForCommand(deps.db, job.gameId, commandId);
      return {
        kind: 'superseded',
        decisionId: command.decision_id,
        optionId,
        supersedes: latest?.supersedes ?? null,
      };
    }
    if (design && winnerOption !== undefined) {
      await recordAnswer(
        { ...input, source: 'player' },
        { ...command, status: 'answered', option_id: winnerOption },
        winnerOption,
        previous,
        false,
      );
    }
    return { kind: 'conflict', status: 'answered', optionId: winnerOption };
  }
}
