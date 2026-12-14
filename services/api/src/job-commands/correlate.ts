import type { Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER, CREATOR_TEXT_ONLY_MARKER } from '@ogm/contracts';

import { parseCommand, type ChatRow, type StoredCommand } from '../build-chat/store.js';
import { summaryOf } from '../commands/aiur.js';
import { creatorAudience } from '../commands/audience.js';

// `gm-checkpoint:` is the marker before #571 renamed it; Commands raised then are still open in aiur.
const marker = /gm-(?:command|checkpoint):(cp_[0-7][0-9A-HJKMNP-TV-Z]{25})/;
const openStatuses = new Set(['open', 'pending', 'deferred']);
const answeredStatuses = new Set(['answered', 'decided', 'acknowledged', 'resolved']);
const mootStatuses = new Set(['expired', 'dismissed', 'moot']);
const executorRoutePrefixes = ['dispatch', 'claim', 'tracker', 'budget', 'ci'];

function decisionRoute(decision: Decision): string | undefined {
  const value = decision.route ?? decision.context?.route;
  return typeof value === 'string' ? value.toLowerCase().replace(/[- ]/gu, '_') : undefined;
}

function isExecutorDecision(decision: Decision): boolean {
  const route = decisionRoute(decision);
  const kind = typeof decision.kind === 'string' ? decision.kind.toLowerCase().replace(/[- ]/gu, '_') : '';
  return [route, kind].some(
    (value) => value !== undefined && executorRoutePrefixes.some((prefix) => value.startsWith(prefix)),
  );
}

export function commandMarker(decision: Decision): string | null {
  for (const source of [decision.context?.long_context_markdown, decision.context?.short_summary, decision.question]) {
    if (typeof source !== 'string') continue;
    const match = marker.exec(source);
    if (match) return match[1] as string;
  }
  return null;
}

// Whether the creator sees this Command (#595). Only player-facing questions reach the creator's inbox, menu count and
// review deck: a decision Game Maker marked for the creator, or one opened through `gm command request`. Any other decision
// (an engineering or operations question an agent raised with plain `aiur command request`) stays with the Executor.
// Native creator audience and legacy creator markers identify these decisions; other decisions stay with the Executor.
export function isForCreator(decision: Decision): boolean {
  // Aiur route/kind is authoritative: an ops or engineering Command must not leak into creator surfaces even if a
  // stale/over-broad creator marker is present in its context.
  if (isExecutorDecision(decision)) return false;
  if (decision.audience === 'creator') return true;
  if (commandMarker(decision) !== null) return true;
  return [decision.context?.long_context_markdown, decision.context?.short_summary, decision.question].some(
    (source) => typeof source === 'string' && source.includes(CREATOR_AUDIENCE_MARKER),
  );
}

// A product question (#612): a creator Command `gm ask` marked text-only. It queues for a voice session instead of
// showing in the deck. The marker only counts on a decision that is the creator's.
export function isTextOnly(decision: Decision): boolean {
  return (
    isForCreator(decision) &&
    [decision.context?.long_context_markdown, decision.context?.short_summary, decision.question].some(
      (source) => typeof source === 'string' && source.includes(CREATOR_TEXT_ONLY_MARKER),
    )
  );
}

// aiur marks a decision that takes several answers with `multi_select`; a review deck's answer is the likes and
// dislikes rather than one card. Everything else asks for one pick.
export function pickOf(decision: Decision): 'one' | 'many' {
  return decision.questions?.[0]?.multi_select === true ? 'many' : 'one';
}

export function answeredOption(decision: Decision): string | undefined {
  const answer = decision.active_answer ?? decision.answer;
  if (answer === null || answer === undefined) return undefined;
  return answer.selected_option_id ?? answer.option_id ?? answer.option ?? undefined;
}

export function answeredVersion(decision: Decision): number | undefined {
  return (decision.active_answer ?? decision.answer)?.decision_version;
}

export function statusOf(decision: Decision): 'open' | 'answered' | 'moot' {
  if (decision.active_answer != null || decision.answer != null) return 'answered';
  if (mootStatuses.has(decision.decision_status)) return 'moot';
  if (openStatuses.has(decision.decision_status)) return 'open';
  if (answeredStatuses.has(decision.decision_status)) return 'answered';
  return 'open';
}

export function recommendationOf(decision: Decision): string | undefined {
  return decision.recommendation?.option_id ?? undefined;
}

export function nativeChoiceKind(decision: Decision): 'media' | undefined {
  if (decision.options.some((option) => option.media?.length)) return 'media';
  if (/<!-- gm-choice-kind:media -->/i.test(decision.context?.long_context_markdown ?? '')) return 'media';
  return undefined;
}

export function nativeDraftChoicePatch(
  decision: Decision,
  row: ChatRow,
  command: StoredCommand,
): Partial<StoredCommand> | undefined {
  if (!row.jobId.startsWith('draft:') || command.command_id !== decision.decision_id) return undefined;
  // Keep the displayed answer and choices together when enrichment preserves the recorded answer.
  if (statusOf(decision) === 'answered') {
    const selected = answeredOption(decision);
    if (command.status === 'answered' && selected === command.option_id) return {};
    const acceptedVersion = answeredVersion(decision);
    if (
      acceptedVersion !== undefined &&
      acceptedVersion === command.version &&
      command.options.some(({ id }) => id === selected)
    ) {
      return { answer_version: acceptedVersion };
    }
  }
  const options = isNativeChoice(decision) ? decision.options.map(({ id, label }) => ({ id, label })) : [];
  const optionsChanged =
    options.length !== command.options.length ||
    options.some(({ id, label }, index) => {
      const previous = command.options[index];
      return previous?.id !== id || previous.label !== label;
    });
  return {
    question: decision.question,
    ...(optionsChanged ? { options } : {}),
    recommend: options.length > 0 ? recommendationOf(decision) : undefined,
    choice_kind: nativeChoiceKind(decision),
  };
}

function isNativeChoice(decision: Decision): boolean {
  // Aiur sends an empty questions array when the decision uses top-level options.
  const questionCount = decision.questions?.length ?? 0;
  const multiSelect = decision.questions?.[0]?.multi_select === true;
  return (
    // `gm ask` raises a product question as a plain decision, with no checkpoint, so it is mirrored like a native one.
    (decision.kind === 'native_question' || isTextOnly(decision)) &&
    decision.options.length >= 2 &&
    decision.options.length <= 5 &&
    questionCount <= 1 &&
    !multiSelect
  );
}

export type CorrelationUpdate = {
  row: ChatRow;
  decision?: Decision;
  patch: Partial<StoredCommand>;
};

export type CorrelationPlan = {
  create: Decision[];
  update: CorrelationUpdate[];
};

export function correlate(decisions: Decision[], rows: ChatRow[]): CorrelationPlan {
  const commands = rows.flatMap((row) => {
    const command = parseCommand(row);
    return command === null ? [] : [{ row, command }];
  });
  const seen = new Set<string>();
  const create: Decision[] = [];
  const update: CorrelationUpdate[] = [];

  for (const decision of decisions) {
    const linked = commands.find(({ command }) => command.decision_id === decision.decision_id);
    const commandId = commandMarker(decision);
    const marked = commandId ? commands.find(({ command }) => command.command_id === commandId) : undefined;
    const found = linked ?? marked;
    if (!found) {
      if (commandId === null && statusOf(decision) === 'open' && isNativeChoice(decision) && isForCreator(decision))
        create.push(decision);
      continue;
    }
    seen.add(found.row.id);
    const status = statusOf(decision);
    const optionId = answeredOption(decision);
    const native = found.command.command_id === decision.decision_id;
    update.push({
      row: found.row,
      decision,
      patch: {
        decision_id: decision.decision_id,
        version: decision.version,
        blocking: decision.blocking,
        pick: pickOf(decision),
        status,
        ...(optionId === undefined ? {} : { option_id: optionId }),
        // Who the decision is for and its topic follow aiur on every poll, so a row stored before aiur set them (or
        // before this app read them) catches up instead of staying hidden from the creator or topic-less. A builder's
        // Command keeps its job's title: `gm command request` sends the same placeholder topic for every question.
        audience: creatorAudience(decision),
        text_only: isTextOnly(decision) ? true : undefined,
        summary: native ? summaryOf(decision) : undefined,
        ...(nativeDraftChoicePatch(decision, found.row, found.command) ??
          (native ? { choice_kind: nativeChoiceKind(decision) } : {})),
      },
    });
  }

  for (const { row, command } of commands) {
    if (command.status === 'open' && command.decision_id !== '' && !seen.has(row.id)) {
      update.push({ row, patch: { status: 'moot' } });
    }
  }
  return { create, update };
}
