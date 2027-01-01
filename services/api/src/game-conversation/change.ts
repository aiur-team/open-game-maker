import {
  ChangedThings,
  ChangedValue,
  isThingStep,
  MAX_CHANGED,
  ThingStep,
  type EditorContext,
  type OfferedStep,
  type OfferedThingStep,
} from '@ogm/contracts';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import type { ConversationAnswer, WorkProposal } from './adapter.js';
import { redact } from './headless.js';
import { chatSettings, fitChange, withoutBlanks, type ChatSetting } from './settings-list.js';
import type { Turn } from './store.js';

/** What the page did with a turn's change, or the creator's press on "Make it a task". */
export const changeReport = z.union([
  z.strictObject({ changed: z.array(ChangedValue).min(1).max(MAX_CHANGED) }),
  z.strictObject({ changed: z.tuple([ChangedThings]) }),
  z.strictObject({ task: z.literal(true) }),
]);

const offered = ({ changeJson }: Turn) => JSON.parse(changeJson ?? '[]') as (OfferedStep | OfferedThingStep)[];

/**
 * Whether a page reports on the settings this turn changes, and on nothing else but what they moved along. A step for
 * placed things is the only step of its turn and has one report.
 */
export function reportsOn(turn: Turn, changed: readonly (ChangedValue | ChangedThings)[]): boolean {
  const steps = offered(turn);
  if (steps.some(isThingStep)) return steps.length === 1 && changed.length === 1 && 'did' in changed[0]!;
  const values = changed.filter((value): value is ChangedValue => 'control' in value);
  return (
    steps.length > 0 &&
    values.length === changed.length &&
    steps.every((step, index) => 'control' in step && values[index]?.control === step.control) &&
    values.slice(steps.length).every(({ tied }) => tied)
  );
}

/** The settings this message may change. A design that cannot be read leaves the chat as it was: all is work. */
export async function settingsFor(
  deps: AppDeps,
  gameId: string,
  context: EditorContext | undefined,
): Promise<ChatSetting[] | undefined> {
  if (!deps.config.gameConversationChanges || !context) return undefined;
  try {
    const settings = await chatSettings(deps, gameId, context);
    return settings.length ? settings : undefined;
  } catch (error) {
    deps.log({ event: 'conversation_settings_unreadable', gameId, error: (error as Error).name });
    return undefined;
  }
}

/** What this message may change: the game's settings, and placed things where the page can make those (#4482). */
export async function changeInputs(
  deps: AppDeps,
  gameId: string,
  open: EditorContext | undefined,
  canChange: boolean | undefined,
  things: boolean | undefined,
) {
  const settings = canChange ? await settingsFor(deps, gameId, open) : undefined;
  const isThings = canChange && things && deps.config.gameConversationChanges && open?.mode === 'edit';
  return { settings, forThings: isThings ? open : undefined };
}

/**
 * The one step for placed things that the answer asks for, with the ids its marks had when the message was sent and a
 * word for what it is for. Nothing if it is not one such step, or names a mark that was not selected (#4482).
 */
export function fitThings(context: EditorContext, wanted: unknown): OfferedThingStep[] | undefined {
  const [first, ...more] = Array.isArray(wanted) ? wanted : [wanted];
  const parsed = ThingStep.safeParse(withoutBlanks(first));
  if (more.length || !parsed.success) return undefined;
  const step = parsed.data;
  const { names = {} } = context;
  /* What was pointed at carries the numbers where there is any (#4467); a spot or an id-less thing is no thing to change. */
  const selected = (context.pointed ?? context.selected ?? []).flatMap((each) =>
    'id' in each && each.id !== undefined ? [{ ...each, id: each.id }] : [],
  );
  const who = step.who ?? { kind: step.place!.item };
  const nearMark = step.near?.marks[0];
  const nearId = selected.find((each) => each.mark === nearMark)?.id;
  if (nearMark !== undefined && nearId === undefined) return undefined;
  const near = nearId === undefined ? {} : { nearId };
  if ('marks' in who) {
    const marked = who.marks.map((mark) => selected.find((each) => each.mark === mark));
    if (marked.some((each) => !each)) return undefined;
    const ids = marked.map((each) => each!.id);
    const label =
      marked.length === 1 ? (names[ids[0]!] ?? names[marked[0]!.kind] ?? marked[0]!.kind) : `${ids.length} things`;
    return [{ ...step, label, ids, ...near }];
  }
  const kind = 'kind' in who ? who.kind : undefined;
  const label = kind !== undefined ? (names[kind] ?? kind) : 'tag' in who ? who.tag : 'one thing';
  return [{ ...step, label, ...near }];
}

/**
 * The change that the turn keeps: `[]` for one that fits no setting, nothing where none was asked for. `things` is the
 * editor context where the page can also change placed things.
 */
export function keptChange(
  deps: AppDeps,
  gameId: string,
  settings: ChatSetting[] | undefined,
  { change, proposal, stop }: z.output<typeof ConversationAnswer>,
  things?: EditorContext,
): (OfferedStep | OfferedThingStep)[] | undefined {
  if ((!settings && !things) || stop) return undefined;
  const isAsked = change !== undefined && change !== null && !(Array.isArray(change) && !change.length);
  const forThings = isAsked && things && (Array.isArray(change) ? change : [change]).some(isThingStep);
  const kept = !isAsked ? undefined : forThings ? (fitThings(things, change) ?? []) : fitChange(settings ?? [], change);
  // What people ask for that no setting does yet: what a game should declare next.
  if (!kept?.length && (isAsked || proposal))
    deps.log({ event: 'conversation_change_missing', gameId, settings: settings?.length ?? 0, unfit: isAsked });
  return kept;
}

/** The person's own words as work, for a change that was not what they meant. It asks no model. */
export function taskFrom(turn: Turn): z.output<typeof WorkProposal> {
  const words = redact(turn.message).trim();
  // The lines before the words can be the ids of what was attached.
  const title = (words.split('\n').filter(Boolean).at(-1) ?? '').slice(0, 120) || 'Change from the chat';
  const tried = offered(turn).map(({ label }) => label);
  const notThis = tried.length ? ` The chat changed ${tried.join(', ')} for this, which was not what they meant.` : '';
  return {
    kind: 'feature',
    complexity: 2,
    plan: {
      title,
      summary: `${words.slice(0, 3_000)}\n\nThe chat answered: ${turn.reply?.slice(0, 400)}${notThis}`.slice(0, 4_000),
      scope: { included: [title], excluded: [] },
      tickets: [{ key: 'change', skills: [], dependsOn: [], acceptanceCriteria: [title] }],
    },
  };
}
