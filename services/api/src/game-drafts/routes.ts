import { createHash } from 'node:crypto';

import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { AgreedScope, IsoTime, ScopeChoices, withoutOutsideNames } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { eq } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { getChatRuntime } from '../build-chat/routes.js';
import { insertChatRow } from '../build-chat/store.js';
import { recordDraftTurn, requireDraftTurnAllowance } from '../new-game/draft-budget.js';
import { DraftScopeBody } from '../new-game/draft-conversation.js';
import { gameDrafts, readDraftChoices } from '../new-game/drafts.js';
import { draftTurnPending, scheduleDraftTurn } from '../new-game/draft-turns.js';
import { discardGameDraft } from './cleanup.js';
import { requireOwner } from './owner.js';
import { createExternalDraft, reviseExternalDraft } from './external.js';
import { settleDraftReservation } from '../game-creation/steps.js';
import { weeklyJobs } from '../budget/weekly-jobs.js';
import { budgetAudience, refusalView } from '../budget/audience.js';
import { budgetDefaults } from '../budget/accounts.js';
import { AdmissionRefused } from '../jobs/admission.js';
import { isEnergyProbe } from '../qa/energy-probe.js';
import { allowScopeStart } from '../scope/rate-limit.js';
import { sizeClassRow } from '../budget/estimate.js';
import { getBudgetSettings } from '../budget/settings.js';

export const prefix = '/api/v1/game-drafts';
const attachGameBody = z.object({ gameId: z.string().min(1) }).strict();
/** With a `plan` the draft comes from an outside agent, and starts agreed. */
const createBody = z.object({ choices: ScopeChoices, plan: DraftScopeBody.optional() }).strict();
const tooLarge = (c: Context) =>
  c.json({ error: 'invalid_request', message: 'The plan and its choices are too long. Shorten the texts.' }, 413);
const createBodyLimit = bodyLimit({ maxSize: 1_100_000, onError: tooLarge });
const routes = new Hono<ApiBindings>()
  .post('/', createBodyLimit, async (c) => {
    const principal = requirePrincipal(c, ['user']);
    requireAuthorization(authorize(actorFromPrincipal(principal), 'game.create', {}));
    const body = await parseBody(c, createBody);
    const deps = c.get('deps');
    if (!body.plan && !deps.draftConversation) throw new HttpError(503, 'draft_scope_unavailable');
    let opened: { draft: ReturnType<typeof gameDrafts.create>; chargeId?: string };
    try {
      opened = deps.sqlite
        .transaction(() => {
          const now = new Date();
          const weekly = weeklyJobs(deps.db, principal.userId, now, deps.config.resetZoneDefault);
          if (weekly.remaining.newGames === 0) {
            throw new AdmissionRefused({
              error: 'energy_limit_reached',
              reason: 'weekly_user',
              remainingMicroUsd: 0,
              resetsAt: weekly.resetsAt,
              offers: ['ask_admin'],
              window: 'week',
            });
          }
          if (isEnergyProbe(c, principal.userId)) throw new HttpError(409, 'qa_energy_probe_fenced');
          if (!allowScopeStart(deps, principal.userId)) throw new HttpError(429, 'scope_rate_limited');
          if (body.plan) return { draft: createExternalDraft(deps, principal.userId, body.choices, body.plan) };
          const settings = getBudgetSettings(deps.db, budgetDefaults(deps));
          const cap = Math.round(sizeClassRow(deps.db, 'scope', 'small').p80MicroUsd * settings.hardCapMultiplier);
          requireDraftTurnAllowance(deps, principal.userId, now, cap);
          const created = gameDrafts.create(deps.db, {
            creatorId: principal.userId,
            choices: body.choices,
          });
          deps.db
            .insert(schema.draftBudget)
            .values({
              draftId: created.id,
              userId: principal.userId,
              capMicroUsd: cap,
              startedAt: now.toISOString(),
              legacyAccounting: false,
            })
            .run();
          return { draft: created, chargeId: recordDraftTurn(deps, created.id, now) };
        })
        .immediate();
    } catch (error) {
      if (error instanceof AdmissionRefused) return c.json(refusalView(budgetAudience(c), error.body), 402);
      throw error;
    }
    // The talk step is a ticketless conversation (#3435): no aiur, no ticket, no game until Finish.
    const { draft, chargeId } = opened;
    if (chargeId) void scheduleDraftTurn(deps, draft.id, chargeId);
    return c.json({ draftId: draft.id, jobId: `draft:${draft.id}`, status: draft.status }, 201);
  })
  .post('/:id/plan', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const draft = requireOwner(gameDrafts.get(deps.db, c.req.param('id')), principal);
    const revised = await reviseExternalDraft(deps, draft, await parseBody(c, AgreedScope));
    return c.json({ draftId: revised.id, status: revised.status, revision: revised.revision });
  })
  .get('/:id', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const draft = requireOwner(gameDrafts.get(deps.db, c.req.param('id')), principal);
    if (draft.status === 'open' && draft.ticketRepo !== null && draft.ticketNumber !== null) {
      try {
        const transcript = await deps.registry.draftScopeAssistant?.transcript({
          repo: draft.ticketRepo,
          ticket: String(draft.ticketNumber),
        });
        const replies = (transcript ?? []).filter((event) => event.role === 'assistant');
        const jobId = `draft:${draft.id}`;
        let insertedTranscript = false;
        // Aiur returns the newest reply first. Append chat rows in conversation order.
        for (const event of [...replies].reverse()) {
          const hex = createHash('sha256')
            .update(`${draft.id}\0${event.turn_id ?? event.timestamp ?? ''}\0${event.body}`)
            .digest('hex')
            .slice(0, 32);
          const id = `m_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
          const displayText = event.body.replace(/```ogm-scope[\s\S]*?```/u, '').trim();
          if (displayText) {
            const at = IsoTime.safeParse(event.timestamp);
            const { inserted } = insertChatRow(deps.sqlite, {
              id,
              jobId,
              ...(at.success ? { at: at.data } : {}),
              actor: 'agent',
              kind: 'text',
              text: displayText,
              aiur: { ticket: String(draft.ticketNumber) },
            });
            insertedTranscript ||= inserted;
          }
        }
        if (insertedTranscript) getChatRuntime(deps).hub.publish(jobId);
        for (const event of replies) {
          const match = /```ogm-scope\s*([\s\S]*?)```/u.exec(event.body);
          if (!match) continue;
          try {
            gameDrafts.agree(deps.db, draft.id, JSON.parse(match[1]!));
          } catch {
            // A malformed or not-yet-complete scope reply leaves the draft open for another worker turn.
          }
          break;
        }
      } catch (error) {
        deps.log({ event: 'draft-scope-transcript-failed', draftId: draft.id, error: (error as Error).name });
      }
    }
    const latest = requireOwner(gameDrafts.get(deps.db, draft.id), principal);
    return c.json({
      sessionId: latest.id,
      status: latest.status,
      revision: latest.revision,
      thinking: draftTurnPending(deps, latest),
      attached: latest.gameId !== null,
      chatJobId: `draft:${latest.id}`,
      choices: readDraftChoices(latest.choices),
      ...(latest.scope === null ? {} : { scope: withoutOutsideNames(JSON.parse(latest.scope) as AgreedScope) }),
    });
  })
  .post('/:id/abandon', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const draft = requireOwner(gameDrafts.get(deps.db, c.req.param('id')), principal);
    if (draft.status === 'promoted') throw new HttpError(409, 'draft_already_promoted');
    if (draft.gameId !== null) throw new HttpError(409, 'draft_already_finished');
    await discardGameDraft(deps, draft);
    return c.body(null, 204);
  })
  .post('/:id/attach-game', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const draft = requireOwner(gameDrafts.get(deps.db, c.req.param('id')), principal);
    const { gameId } = await parseBody(c, attachGameBody);
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
    if (!game || game.ownerId !== draft.creatorId) throw new HttpError(404, 'game_not_found');
    if (draftTurnPending(deps, draft)) throw new HttpError(409, 'draft_not_ready');
    if (draft.status !== 'agreed' || !gameDrafts.attachGame(deps.db, draft.id, gameId)) {
      if (draft.gameId !== gameId) throw new HttpError(409, 'draft_not_ready');
    }
    // An older ticketed draft's worker runs until expiry, which settles it; a ticketless one settles here.
    settleDraftReservation(deps.db, draft);
    return c.json({ draftId: draft.id, gameId });
  })
  .post('/:id/complete', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const draft = requireOwner(gameDrafts.get(deps.db, c.req.param('id')), principal);
    if (draft.status === 'promoted') return c.body(null, 204);
    if (draft.status !== 'agreed' || draft.gameId === null || !gameDrafts.complete(deps.db, draft.id)) {
      throw new HttpError(409, 'draft_not_ready');
    }
    return c.body(null, 204);
  });

export default routes;
