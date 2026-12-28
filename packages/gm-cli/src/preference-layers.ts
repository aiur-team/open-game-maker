import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import { CommandError, type GmContext } from './command.js';
import { enclosingGame, sharedFolder, type Layer } from './layers.js';
import { readPreferences, validatePreferences, type Preference } from './preferences.js';

/** A core entry has no `layer`, as before there were layers. */
export type LayeredPreference = Preference & { layer?: Exclude<Layer, 'core'> };

const OWNER = { core: "core's", instance: "the instance's", game: "the game's" } as const;
const owner = (entry: LayeredPreference) => OWNER[entry.layer ?? 'core'];
/** One spelling only, so that a topic cannot be answered under a name that merely looks different. */
const TOPIC = /^[a-z0-9]+(?:[-.][a-z0-9]+)*$/u;
/** The same topic, or one inside the other. */
const touches = (a: string, b: string) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
const covers = (later: Preference, earlier: Preference) => later.scope === 'all' || later.scope === earlier.scope;

function folders(ctx: GmContext): [Exclude<Layer, 'core'>, string | null][] {
  const game = enclosingGame(ctx.cwd);
  const own = game && join(game, 'preferences');
  const found = own ? lstatSync(own, { throwIfNoEntry: false }) : undefined;
  if (found && !found.isDirectory()) throw new CommandError(`${own} is not a folder; hold the preferences themselves`);
  return [
    ['instance', sharedFolder(ctx, 'preferences')],
    ['game', own && found ? own : null],
  ];
}

/**
 * The active preferences for `cwd`: core's, then the instance's, then the game's. An id is unique over all three. A
 * later layer answers a topic anew by naming the topic: its entry takes the place of an earlier one whose scope it
 * covers. No later layer may speak on the topic of an entry that is `fixed` or that a check enforces.
 */
export function layeredPreferences(
  ctx: GmContext,
  core: Preference[],
): { active: LayeredPreference[]; errors: string[] } {
  const first = validatePreferences(core);
  const errors = [...first.errors];
  let active: LayeredPreference[] = first.active;
  const known = new Map<string, LayeredPreference>(core.map((entry) => [entry.id, entry]));
  for (const [layer, folder] of folders(ctx)) {
    const entries = folder === null ? [] : readPreferences(folder);
    if (entries.length === 0) continue;
    const own = validatePreferences(entries);
    errors.push(...own.errors.map((error) => `${OWNER[layer]} preferences: ${error}`));
    for (const entry of entries) {
      const other = known.get(entry.id);
      if (other)
        errors.push(`two preferences are named ${entry.id}: ${owner(other)} and ${OWNER[layer]}; rename the later one`);
      known.set(entry.id, { ...entry, layer });
    }
    for (const entry of own.active) {
      const { topic } = entry;
      if (!TOPIC.test(topic))
        errors.push(`${OWNER[layer]} ${entry.id}: write the topic in small letters, numbers, hyphens and dots`);
      const settled = active.filter(({ fixed, check }) => fixed || check.kind === 'rule');
      for (const earlier of settled.filter((other) => touches(other.topic, topic)))
        errors.push(
          `${OWNER[layer]} ${entry.id} cannot speak on the topic of ${owner(earlier)} ${earlier.id}, which ${earlier.fixed ? 'is fixed' : 'a check enforces'}`,
        );
      active = active.filter((earlier) => earlier.topic !== topic || !covers(entry, earlier));
    }
    active = [...active, ...own.active.map((entry) => ({ ...entry, layer }))];
  }
  return { active, errors };
}

/** For a command that only reads them. */
export function activePreferences(ctx: GmContext, core: Preference[]): LayeredPreference[] {
  const { active, errors } = layeredPreferences(ctx, core);
  if (errors.length) throw new CommandError(errors.join('\n'));
  return active;
}
