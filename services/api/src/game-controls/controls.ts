import { join } from 'node:path';
import { schema } from '@ogm/db';
import {
  hostControlSetSchema,
  hostTouchIconSchema,
  validatePointerControlActions,
  type HostControlSet,
  type Principal,
} from '@ogm/contracts';
import { buildDir, isComplete } from '@ogm/games-host/layout';
import { z } from 'zod';
import type { AppDeps } from '../app/types.js';
import { canAccessDraft } from '../artifacts/grants.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { gameMediaBuilds, readDisplayFile } from '../games/media.js';
import { storedCards } from '../games/published-card.js';

const actionsSchema = z.record(z.string().min(1).max(32), z.enum(['button', 'axis', 'stick']));
const iconsSchema = z.record(z.string().min(1).max(32), hostTouchIconSchema);
const touchGroupsSchema = z.object({
  left: z.array(z.string().min(1).max(32)).max(2),
  right: z.array(z.string().min(1).max(32)).max(2),
});
/* The gameplay set must also name declared actions for its pointer fields, as the host checks a whole manifest. */
const gameplaySchema = z
  .object({ actions: actionsSchema, controls: z.object({ gameplay: hostControlSetSchema }) })
  .superRefine(validatePointerControlActions);

export type GameControls = {
  actions: Record<string, 'button' | 'axis' | 'stick'>;
  icons?: Record<string, string>;
  touchGroups?: z.infer<typeof touchGroupsSchema>;
  controls?: { gameplay?: HostControlSet };
};

/** The touch inputs of the build this viewer plays: the draft for owners and editors, the release for players. */
export async function gameControls(
  deps: AppDeps,
  game: typeof schema.games.$inferSelect,
  principal: Extract<Principal, { kind: 'user' }>,
): Promise<GameControls | undefined> {
  if (deps.config.production) return storedCards(deps.db, [game.id]).get(game.id)?.controls;
  const buildId = canAccessDraft(deps, game, principal)
    ? gameMediaBuilds(deps, [game.id])[0]?.draftBuildId
    : currentPublishedBuild(deps, game.id);
  if (!buildId) return undefined;
  try {
    return await buildControls(buildDir(deps.config.gamesRoot, game.id, buildId));
  } catch {
    return undefined;
  }
}

/** The touch inputs that a build's manifest declares. */
export async function buildControls(directory: string): Promise<GameControls | undefined> {
  if (!(await isComplete(directory))) return undefined;
  const inputs = (await readDisplayFile(join(directory, 'manifest.json')))?.inputs as
    Record<string, unknown> | null | undefined;
  if (!inputs || typeof inputs !== 'object') return undefined;
  const actions = actionsSchema.safeParse(inputs.actions);
  if (!actions.success) return undefined;
  const icons = iconsSchema.safeParse(inputs.icons);
  const touchGroups = touchGroupsSchema.safeParse(inputs.touchGroups);
  const controls = inputs.controls as Record<string, unknown> | null | undefined;
  const gameplay =
    controls && typeof controls === 'object' && controls.gameplay !== undefined
      ? gameplaySchema.safeParse({ actions: actions.data, controls: { gameplay: controls.gameplay } })
      : undefined;
  return {
    actions: actions.data,
    ...(icons.success ? { icons: icons.data } : {}),
    ...(touchGroups.success ? { touchGroups: touchGroups.data } : {}),
    /* Declared sets without a usable gameplay set draw no gameplay controls; an empty record copies that as nothing. */
    ...(gameplay?.success
      ? { controls: { gameplay: gameplay.data.controls.gameplay } }
      : controls && typeof controls === 'object' && controls.gameplay === undefined
        ? { controls: {} }
        : {}),
  };
}
