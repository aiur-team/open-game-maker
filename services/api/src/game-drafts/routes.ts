import { createHash } from 'node:crypto';

import { Hono } from 'hono';
import { withJobDispatchLock } from '@ogm/builder';
import { z } from 'zod';

import { IsoTime, ScopeChoices } from '@ogm/contracts';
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
import { isCommandOwner } from '../commands/owner.js';
import { gameDrafts } from '../new-game/drafts.js';
import { DraftDispatchUnknown, DraftScopeNotDispatched } from '../new-game/draft-assistant.js';
import { discardGameDraft } from './cleanup.js';
import { clearPendingDispatch, markPendingDispatch } from './pending-dispatch.js';
import { weeklyJobs } from '../budget/weekly-jobs.js';
import { budgetAudience, refusalView } from '../budget/audience.js';
import { AdmissionRefused } from '../jobs/admission.js';
import { isEnergyProbe } from '../qa/energy-probe.js';
import { allowScopeStart } from '../scope/rate-limit.js';
import { sizeClassRow } from '../budget/estimate.js';
import { getBudgetSettings } from '../budget/settings.js';
import { allowanceRemaining, platformRemaining } from '../budget/allowance.js';
import { energySource } from '../energy/source.js';
import { energyBlock } from '../energy/view.js';

export const prefix = '/api/v1/game-drafts';

const attachGameBody = z.object({ gameId: z.string().min(1) }).strict();
type UserPrincipal = Extract<ReturnType<typeof requirePrincipal>, { kind: 'user' }>;

function requireOwner(draft: ReturnType<typeof gameDrafts.get>, principal: UserPrincipal): NonNullable<typeof draft> {
  if (!draft) throw new HttpError(404, 'draft_not_found');
  requireAuthorization(
    authorize(actorFromPrincipal(principal), 'job.create', {
      gameId: draft.id,
      ownerId: draft.creatorId,
    }),
  );
  return draft;
}

const createBody = z.object({ choices: ScopeChoices }).strict();

const routes = new Hono<ApiBindings>()
  .post('/', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    requireAuthorization(authorize(actorFromPrincipal(principal), 'game.create', {}));
    const body = await parseBody(c, createBody);
    const deps = c.get('deps');
    const assistant = deps.registry.draftScopeAssistant;
    if (!assistant) throw new HttpError(503, 'draft_scope_unavailable');
    let draft: ReturnType<typeof gameDrafts.create>;
    let hardCapMicroUsd: number;
    try {
      ({ draft, hardCapMicroUsd } = deps.sqlite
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
          const defaults = {
            dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
            resetZone: deps.config.resetZoneDefault,
          };
          const settings = getBudgetSettings(deps.db, defaults);
          const cap = Math.round(sizeClassRow(deps.db, 'scope', 'small').p80MicroUsd * settings.hardCapMultiplier);
          const allowance = allowanceRemaining({
            db: deps.db,
            userId: principal.userId,
            now,
            defaults,
          });
          const remaining = Math.min(allowance.remainingMicroUsd, platformRemaining(deps.db, now, defaults));
          if (!Number.isSafeInteger(cap) || cap <= 0 || cap > remaining) {
            throw new AdmissionRefused({
              error: 'allowance_exceeded',
              remainingMicroUsd: remaining,
              resetsAt: allowance.resetsAt,
              offers: ['ask_admin'],
            });
          }
          const block = energyBlock(energySource({ db: deps.db, zone: defaults.resetZone }).snapshot(now), cap);
          if (block) {
            throw new AdmissionRefused({
              error: 'energy_limit_reached',
              remainingMicroUsd: 0,
              resetsAt: block.resetsAt,
              offers: ['ask_admin'],
              window: block.window,
            });
          }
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
            })
            .run();
          return { draft: created, hardCapMicroUsd: cap };
        })
        .immediate());
    } catch (error) {
      if (error instanceof AdmissionRefused) return c.json(refusalView(budgetAudience(c), error.body), 402);
      throw error;
    }
    const repo = `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`;
    return withJobDispatchLock(`draft:${draft.id}`, async () => {
      if (!gameDrafts.attachTicket(deps.db, draft.id, repo, null)) throw new HttpError(409, 'draft_not_open');
      markPendingDispatch(deps.db, draft.id, repo);
      try {
        const ticket = await assistant.create({
          draftId: draft.id,
          choices: body.choices,
          hardCapMicroUsd,
          ...(isCommandOwner(deps, principal) ? { offerQuickReplies: true } : {}),
          beforeDispatch: () => markPendingDispatch(deps.db, draft.id, repo, undefined, true),
        });
        if (!gameDrafts.attachTicket(deps.db, draft.id, ticket.repo, Number(ticket.ticket))) {
          throw new DraftDispatchUnknown(ticket.ticket, new Error('draft_scope_attach_failed'));
        }
        clearPendingDispatch(deps.db, draft.id);
        return c.json({ draftId: draft.id, jobId: `draft:${draft.id}`, status: 'open' }, 201);
      } catch (error) {
        if (error instanceof DraftDispatchUnknown) markPendingDispatch(deps.db, draft.id, repo, error.ticket, true);
        let closed = error instanceof DraftScopeNotDispatched;
        try {
          if (!closed) {
            await assistant.close({
              repo,
              draftId: draft.id,
              ...(error instanceof DraftDispatchUnknown ? { ticket: error.ticket } : {}),
            });
            closed = true;
          }
        } catch (closeError) {
          deps.log({ event: 'draft-scope-orphan-close-failed', draftId: draft.id, error: (closeError as Error).name });
        }
        if (closed) {
          clearPendingDispatch(deps.db, draft.id);
          if (error instanceof DraftScopeNotDispatched) {
            deps.db.delete(schema.draftBudget).where(eq(schema.draftBudget.draftId, draft.id)).run();
          } else {
            deps.db
              .update(schema.draftBudget)
              .set({ settledAt: new Date().toISOString() })
              .where(eq(schema.draftBudget.draftId, draft.id))
              .run();
          }
          gameDrafts.delete(deps.db, draft.id);
        }
        const cause = (error as Error).cause;
        deps.log({
          event: 'draft-scope-create-failed',
          draftId: draft.id,
          error: (error as Error).name,
          reason: (error as Error).message.slice(0, 200),
          ...(cause instanceof Error ? { cause: cause.name, causeReason: cause.message.slice(0, 200) } : {}),
        });
        throw new HttpError(503, 'draft_scope_unavailable');
      }
    });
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
      chatJobId: `draft:${latest.id}`,
      choices: JSON.parse(latest.choices) as unknown,
      ...(latest.scope === null ? {} : { scope: JSON.parse(latest.scope) as unknown }),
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
    if (!game || game.ownerId !== draft.creatorId) {
      throw new HttpError(404, 'game_not_found');
    }
    if (draft.status !== 'agreed' || !gameDrafts.attachGame(deps.db, draft.id, gameId)) {
      if (draft.gameId !== gameId) throw new HttpError(409, 'draft_not_ready');
    }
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
