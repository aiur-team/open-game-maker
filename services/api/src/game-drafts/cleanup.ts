import type { AppDeps } from '../app/types.js';
import { gameDrafts, type GameDraft } from '../new-game/drafts.js';
import { resumeDraftTurns } from '../new-game/draft-turns.js';
import { updateQaState } from '../qa/state.js';
import { isQaVoiceFixture } from '../qa/voice.js';
import { schema } from '@ogm/db';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { withJobDispatchLock } from '@ogm/builder';
import { clearPendingDispatch, pendingDispatches } from './pending-dispatch.js';

export async function discardGameDraft(deps: AppDeps, draft: GameDraft): Promise<void> {
  return withJobDispatchLock(`draft:${draft.id}`, async () => {
    const current = gameDrafts.get(deps.db, draft.id);
    if (current) await discardLocked(deps, current);
  });
}

async function discardLocked(deps: AppDeps, draft: GameDraft): Promise<void> {
  const qaVoiceFixture = isQaVoiceFixture(draft);
  await closeDraftAssistant(deps, draft);
  const jobId = `draft:${draft.id}`;
  let discarded = false;
  deps.sqlite
    .transaction(() => {
      deps.db
        .update(schema.draftBudget)
        .set({ settledAt: new Date().toISOString() })
        .where(eq(schema.draftBudget.draftId, draft.id))
        .run();
      if (!gameDrafts.deleteUnfinished(deps.db, draft.id)) {
        const latest = gameDrafts.get(deps.db, draft.id);
        if (latest && latest.gameId !== null) gameDrafts.clearTicket(deps.db, draft.id);
        return;
      }
      deps.sqlite.prepare('DELETE FROM build_chat_attachments WHERE job_id = ?').run(jobId);
      deps.sqlite.prepare('DELETE FROM build_chat_messages WHERE job_id = ?').run(jobId);
      deps.sqlite.prepare('DELETE FROM build_chat_workspaces WHERE job_id = ?').run(jobId);
      discarded = true;
    })
    .immediate();
  if (qaVoiceFixture && discarded) {
    updateQaState(deps.db, (qa) => {
      if (qa.voiceDraftId === draft.id) {
        delete qa.voiceDraftId;
        delete qa.voiceDraftRun;
      }
    });
  }
}

async function closeDraftAssistant(deps: AppDeps, draft: GameDraft): Promise<void> {
  if (isQaVoiceFixture(draft)) return;
  if (!draft.ticketRepo) return;
  const assistant = deps.registry.draftScopeAssistant;
  if (!assistant) throw new Error('draft_scope_close_unavailable');
  await assistant.close({
    repo: draft.ticketRepo,
    draftId: draft.id,
    ...(draft.ticketNumber === null ? {} : { ticket: String(draft.ticketNumber) }),
  });
}

const monitoring = new WeakMap<AppDeps, Set<string>>();
const lastChecked = new WeakMap<AppDeps, Map<string, number>>();
const MAX_MONITORING = 16;

async function monitorDrafts(deps: AppDeps): Promise<void> {
  const checkUsage = deps.registry.draftScopeAssistant?.usageAvailable;
  if (checkUsage) {
    const active = deps.db
      .select({ draft: schema.gameDrafts })
      .from(schema.gameDrafts)
      .innerJoin(schema.draftBudget, eq(schema.gameDrafts.id, schema.draftBudget.draftId))
      .where(
        and(
          isNotNull(schema.gameDrafts.ticketRepo),
          isNotNull(schema.gameDrafts.ticketNumber),
          isNull(schema.draftBudget.settledAt),
        ),
      )
      .all();
    let pending = monitoring.get(deps);
    if (!pending) {
      pending = new Set();
      monitoring.set(deps, pending);
    }
    let checked = lastChecked.get(deps);
    if (!checked) {
      checked = new Map();
      lastChecked.set(deps, checked);
    }
    const activeIds = new Set(active.map(({ draft }) => draft.id));
    for (const id of checked.keys()) if (!activeIds.has(id)) checked.delete(id);
    const candidates = active
      .filter(({ draft }) => !pending.has(draft.id))
      .sort((a, b) => (checked.get(a.draft.id) ?? 0) - (checked.get(b.draft.id) ?? 0))
      .slice(0, Math.max(0, MAX_MONITORING - pending.size));
    await Promise.all(
      candidates.map(async ({ draft }) => {
        pending.add(draft.id);
        checked.set(draft.id, Date.now());
        try {
          const available = await Promise.race([
            checkUsage({ repo: draft.ticketRepo!, ticket: String(draft.ticketNumber) }).catch(() => false),
            new Promise<false>((resolve) => setTimeout(() => resolve(false), 5_000)),
          ]);
          if (!available) await discardGameDraft(deps, draft);
        } catch (error) {
          deps.log({ event: 'draft-scope-cleanup-failed', draftId: draft.id, error: (error as Error).name });
        } finally {
          pending.delete(draft.id);
        }
      }),
    );
  }
}

async function cleanupExpired(deps: AppDeps, now: Date): Promise<void> {
  const dispatches = pendingDispatches(deps.db);
  const dispatchIds = new Set(dispatches.map((pending) => pending.draftId));
  for (const pending of dispatches) {
    try {
      await withJobDispatchLock(`draft:${pending.draftId}`, async () => {
        // The creator request may have completed while this cleanup waited for its lock.
        if (!pendingDispatches(deps.db).some((entry) => entry.draftId === pending.draftId)) return;
        const assistant = deps.registry.draftScopeAssistant;
        const draft = gameDrafts.get(deps.db, pending.draftId);
        if (!assistant || !draft) throw new Error('draft_scope_close_unavailable');
        if (pending.dispatching === false) {
          // No enqueue was attempted. Any issue created so far has no dispatch label.
          await assistant.close({ repo: pending.repo, draftId: pending.draftId }).catch(() => undefined);
          deps.sqlite
            .transaction(() => {
              deps.db.delete(schema.draftBudget).where(eq(schema.draftBudget.draftId, pending.draftId)).run();
              gameDrafts.delete(deps.db, pending.draftId);
              clearPendingDispatch(deps.db, pending.draftId);
            })
            .immediate();
          return;
        }
        await assistant.close({
          repo: pending.repo,
          draftId: pending.draftId,
          ...(pending.ticket ? { ticket: pending.ticket } : {}),
        });
        await discardLocked(deps, { ...draft, ticketRepo: null, ticketNumber: null });
        clearPendingDispatch(deps.db, pending.draftId);
      });
    } catch (error) {
      deps.log({ event: 'draft-scope-cleanup-failed', draftId: pending.draftId, error: (error as Error).name });
    }
  }
  // Drafts dispatched before the reservation migration have no verified spend cap.
  // Stop them before admitting new agent work; retries leave the public play API available.
  const legacy = legacyDrafts(deps);
  const legacyIds = new Set(legacy.map((draft) => draft.id));
  for (const draft of legacy) {
    if (dispatchIds.has(draft.id)) continue;
    try {
      await discardGameDraft(deps, draft);
    } catch (error) {
      deps.log({ event: 'draft-scope-cleanup-failed', draftId: draft.id, error: (error as Error).name });
    }
  }
  for (const draft of gameDrafts.expired(deps.db, now)) {
    if (legacyIds.has(draft.id) || dispatchIds.has(draft.id)) continue;
    try {
      if (draft.gameId !== null) {
        await withJobDispatchLock(`draft:${draft.id}`, async () => {
          const current = gameDrafts.get(deps.db, draft.id);
          if (!current) return;
          await closeDraftAssistant(deps, current);
          deps.db
            .update(schema.draftBudget)
            .set({ settledAt: new Date().toISOString() })
            .where(eq(schema.draftBudget.draftId, draft.id))
            .run();
          gameDrafts.clearTicket(deps.db, draft.id, now.toISOString());
        });
      } else {
        await discardGameDraft(deps, draft);
      }
    } catch (error) {
      deps.log({ event: 'draft-scope-cleanup-failed', draftId: draft.id, error: (error as Error).name });
    }
  }
}

export async function sweepExpiredDrafts(deps: AppDeps, now = new Date()): Promise<void> {
  await Promise.all([monitorDrafts(deps), cleanupExpired(deps, now)]);
}

export function legacyDrafts(deps: AppDeps): GameDraft[] {
  return deps.db
    .select({ draft: schema.gameDrafts })
    .from(schema.gameDrafts)
    .leftJoin(schema.draftBudget, eq(schema.gameDrafts.id, schema.draftBudget.draftId))
    .where(and(isNotNull(schema.gameDrafts.ticketRepo), isNull(schema.draftBudget.draftId)))
    .all()
    .map(({ draft }) => draft)
    .filter((draft) => !isQaVoiceFixture(draft));
}

export function startDraftCleanup(deps: AppDeps, intervalMs = 10_000): () => void {
  resumeDraftTurns(deps);
  let cleaning = false;
  const sweep = () => {
    void monitorDrafts(deps);
    if (cleaning) return;
    cleaning = true;
    void cleanupExpired(deps, new Date()).finally(() => {
      cleaning = false;
    });
  };
  const timer = setInterval(() => void sweep(), intervalMs);
  timer.unref();
  void sweep();
  return () => clearInterval(timer);
}
