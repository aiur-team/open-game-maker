import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { AgreedScope, MAX_PLAN_STEPS, ScopeChoices } from '@ogm/contracts';
import type { z } from 'zod';

import { errorOf, requireCredential, userRequest, type Answer } from '../../account/client.js';
import { plain } from '../../account/sign-in.js';
import { CommandError, EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';

const NewPlan = AgreedScope.omit({ session_id: true });

function readInput<T>(ctx: GmContext, file: string, schema: z.ZodType<T>, what: string): T {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolve(ctx.cwd, file), 'utf8'));
  } catch (error) {
    throw new UsageError(`cannot read ${what} ${file}: ${(error as Error).message}`, 'gm help new submit');
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const { path, message } = parsed.error.issues[0]!;
  throw new UsageError(
    `${what} ${file}: ${path.join('.') || 'the file'}: ${message}`,
    'correct it, then run this again',
  );
}

/** The app's answer, or its refusal as one sentence. The app alone decides; this only passes its reason on. */
function accepted(step: string, answer: Answer): Record<string, unknown> {
  if (answer.status < 300) return answer.body as Record<string, unknown>;
  const { message, resetsAt, window } = (answer.body ?? {}) as Record<string, string | undefined>;
  const code = errorOf(answer) ?? `status ${answer.status}`;
  const reason = [
    code,
    ...(message ? [message] : []),
    ...(window ? [`the limit of this ${window} is reached`] : []),
    ...(resetsAt ? [`it resets at ${resetsAt}`] : []),
  ].join('; ');
  throw new CommandError(`the app refused ${step}: ${plain(reason)}`);
}

/** Hands in the plan and returns it as the app now holds it. The file keeps the draft's id, so a repeat goes on. */
async function handIn(ctx: GmContext, file: string, choicesFile: unknown): Promise<AgreedScope> {
  const path = resolve(ctx.cwd, file);
  const text = readInput(ctx, file, AgreedScope.partial({ session_id: true }), 'the plan');
  if (text.session_id !== undefined) {
    const plan = AgreedScope.parse(text);
    accepted(
      'the plan',
      await userRequest(ctx, `/game-drafts/${encodeURIComponent(plan.session_id)}/plan`, { body: plan }),
    );
    return plan;
  }
  if (typeof choicesFile !== 'string')
    throw new UsageError('a new plan needs the choices of New Game', `gm new submit ${file} --choices choices.json`);
  const choices = readInput(ctx, choicesFile, ScopeChoices, 'the choices');
  const { revision, ...plan } = NewPlan.parse(text);
  if (revision !== 1) throw new UsageError('a new plan is revision 1', 'set "revision": 1, or give its session_id');
  const { draftId } = accepted('the plan', await userRequest(ctx, '/game-drafts', { body: { choices, plan } }));
  const held = AgreedScope.parse({ ...plan, revision, session_id: draftId });
  writeFileSync(path, `${JSON.stringify(held, null, 2)}\n`);
  return held;
}

export const command: GmCommand = {
  name: 'new submit',
  summary: `hand in the agreed plan of a new game (1 to ${MAX_PLAN_STEPS} steps), or a revision of it, as the signed-in person`,
  usage: '<plan.json> [--choices <choices.json>]',
  example: 'new submit plan.json --choices choices.json',
  flags: { choices: { type: 'string', help: 'the choices of New Game (genre, look, players); needed the first time' } },
  async run(ctx, args, flags) {
    const [file] = args;
    if (!file || args.length > 1) throw new UsageError('give one plan file', 'gm new submit plan.json');
    const { app } = requireCredential(ctx);
    const plan = await handIn(ctx, file, flags.choices);
    const game = accepted(
      'the game',
      await userRequest(ctx, '/games', {
        body: {
          title: plan.title,
          repoVisibility: 'private',
          draftId: plan.session_id,
          draftRevision: plan.revision,
        },
      }),
    ) as { id: string; slug: string };
    accepted('the build', await userRequest(ctx, `/games/${encodeURIComponent(game.id)}/resume`, { method: 'POST' }));
    if (ctx.json) {
      ctx.out(JSON.stringify({ draftId: plan.session_id, revision: plan.revision, gameId: game.id, slug: game.slug }));
      return EXIT.ok;
    }
    ctx.out(`${plain(plan.title)}: revision ${plan.revision} is handed in; the game is in the app at ${app}`);
    ctx.out('Its tickets are yours: nobody from the studio starts one.');
    ctx.out(`To change the plan, edit ${file}, set "revision": ${plan.revision + 1} and run this again.`);
    return EXIT.ok;
  },
};
