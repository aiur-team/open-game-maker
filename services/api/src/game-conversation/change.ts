import { ChangedValue, MAX_CHANGED, type EditorContext, type OfferedStep } from '@ogm/contracts';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import type { ConversationAnswer, WorkProposal } from './adapter.js';
import { redact } from './headless.js';
import { chatSettings, fitChange, type ChatSetting } from './settings-list.js';
import type { Turn } from './store.js';

/** What the page did with a turn's change, or the creator's press on "Make it a task". */
export const changeReport = z.union([
  z.strictObject({ changed: z.array(ChangedValue).min(1).max(MAX_CHANGED) }),
  z.strictObject({ task: z.literal(true) }),
]);

const offered = ({ changeJson }: Turn) => JSON.parse(changeJson ?? '[]') as OfferedStep[];

/** Whether a page reports on the settings this turn changes, and on nothing else but what they moved along. */
export function reportsOn(turn: Turn, changed: readonly ChangedValue[]): boolean {
  const steps = offered(turn);
  return (
    steps.length > 0 &&
    steps.every(({ control }, index) => changed[index]?.control === control) &&
    changed.slice(steps.length).every(({ tied }) => tied)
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

/** The change that the turn keeps: `[]` for one that fits no setting, nothing where none was asked for. */
export function keptChange(
  deps: AppDeps,
  gameId: string,
  settings: ChatSetting[] | undefined,
  { change, proposal, stop }: z.output<typeof ConversationAnswer>,
): OfferedStep[] | undefined {
  if (!settings || stop) return undefined;
  const isAsked = change !== undefined && change !== null && !(Array.isArray(change) && !change.length);
  const kept = isAsked ? fitChange(settings, change) : undefined;
  // What people ask for that no setting does yet: what a game should declare next.
  if (!kept?.length && (isAsked || proposal))
    deps.log({ event: 'conversation_change_missing', gameId, settings: settings.length, unfit: isAsked });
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
