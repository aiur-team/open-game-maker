import type { Decision } from '@ogm/aiur-client';
import { TaskItem, type Principal, type TasksPage } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { AppDeps } from '../app/types.js';
import { listCreatorCommands } from '../commands/list.js';
import { waitsForVoice } from '../commands/voice-wait.js';
import { questionSnapshot } from '../commands/dismissals.js';
import { readsNoDaemon } from '../commands/scope.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { belongsToGame, ticketScope } from '../worker-progress/scope.js';
import { ticketRepo } from '../worker-progress/work-view.js';
import { isTaskRetired, linkObservedReviewCommand } from '../review-rounds/task-links.js';
import { getRound } from '../review-rounds/store.js';
import { readTaskSource } from '../review-rounds/task-provenance.js';
import { coreEntries, listCoreCommands } from './core-commands.js';
import { listCardCommands } from '../card-reviews/commands.js';
import { findRaised } from '../agent-work/raised.js';
import { isAppDecision } from '../job-commands/app-owned.js';

type UserPrincipal = Extract<Principal, { kind: 'user' }>;
type CreatorPage = Awaited<ReturnType<typeof listCreatorCommands>>;

function live(decision: Decision): boolean {
  return (
    ['open', 'pending', 'deferred'].includes(decision.decision_status) && !decision.answer && !decision.active_answer
  );
}

function restoreFinishedLinks(
  deps: AppDeps,
  gameId: string,
  repo: string,
  daemon: string,
  ticket: string,
  commandId: string,
  roundId: string,
  media: string,
) {
  const links = deps.db.select().from(schema.reviewTaskLinks).where(eq(schema.reviewTaskLinks.gameId, gameId)).all();
  let builds: string[];
  try {
    builds = (JSON.parse(media) as { kind?: string; ref?: string }[]).flatMap((item) =>
      item.kind === 'build' && item.ref ? [item.ref] : [],
    );
  } catch {
    return;
  }
  for (const link of links.filter(
    (item) =>
      item.repo === repo &&
      item.daemon === daemon &&
      item.ticket === ticket &&
      item.commandId === commandId &&
      (item.kind === 'round' ? item.itemId === roundId : builds.includes(item.itemId)),
  )) {
    const source = readTaskSource(deps.db, gameId, link.kind, link.itemId);
    if (source && (source.repo !== repo || source.ticket !== ticket || (source.daemon && source.daemon !== daemon)))
      continue;
    if (
      links.some(
        (item) =>
          item.kind === link.kind && item.itemId === link.itemId && (item.repo !== repo || item.ticket !== ticket),
      )
    )
      continue;
    deps.db
      .update(schema.reviewTaskRetirements)
      .set({ restoredAt: new Date().toISOString() })
      .where(
        and(
          eq(schema.reviewTaskRetirements.gameId, gameId),
          eq(schema.reviewTaskRetirements.kind, link.kind),
          eq(schema.reviewTaskRetirements.itemId, link.itemId),
          eq(schema.reviewTaskRetirements.repo, repo),
          eq(schema.reviewTaskRetirements.ticket, ticket),
          eq(schema.reviewTaskRetirements.reason, 'command_finished'),
          isNull(schema.reviewTaskRetirements.restoredAt),
        ),
      )
      .run();
  }
}

async function gameTasks(
  deps: AppDeps,
  gameId: string,
  commands: CreatorPage['commands'],
  sessions: NonNullable<CreatorPage['question_sessions']>,
): Promise<TaskItem[]> {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  /* A build's stored question can be confirmed and answered only through the game's daemon. */
  if (game && readsNoDaemon(deps, game)) return [];
  if (!game?.slug || !game.githubOwner || !game.githubRepo || !deps.registry.trackerTickets)
    throw new Error('task_game_scope_unavailable');
  const daemon = daemonRowForGame(deps.db, gameId);
  if (!daemon) throw new Error('task_game_daemon_unavailable');
  const repo = { owner: game.githubOwner, name: game.githubRepo };
  const [snapshot, decisions] = await Promise.all([
    deps.registry.trackerTickets(repo, 'open'),
    deps.aiurClientForGame(gameId).then((client) => client.decisions({}, AbortSignal.timeout(5000))),
  ]);
  if (snapshot.stale) throw new Error('task_tracker_stale');
  const scope = ticketScope(deps.db, gameId, game.slug, `${repo.owner}/${repo.name}`);
  const tickets = new Set(
    snapshot.tickets
      .filter((ticket) => !ticket.closedAt && belongsToGame(ticket, scope))
      .map((ticket) => ticket.ticket),
  );
  const verified = new Set(
    decisions
      .filter(live)
      .map((decision) => JSON.stringify([decision.decision_id, decision.ticket.identifier, decision.version])),
  );
  const eligible = commands.filter(
    (command) =>
      command.ticket &&
      tickets.has(command.ticket) &&
      verified.has(JSON.stringify([command.decision_id, command.ticket, command.version])),
  );
  const questions = eligible.filter((command) => command.text_only === true);
  const session = sessions.find((item) => item.game_id === gameId && item.snapshot === questionSnapshot(questions));
  const result: TaskItem[] = [];
  for (const command of eligible) {
    const repoName = `${repo.owner}/${repo.name}`.toLowerCase();
    const round = command.review_round_id ? getRound(deps.db, gameId, command.review_round_id) : undefined;
    if (round && round.ticket === command.ticket) {
      const source = readTaskSource(deps.db, gameId, 'round', round.id);
      if (
        source &&
        (source.repo !== repoName ||
          source.ticket !== command.ticket ||
          (source.daemon && source.daemon !== daemon.slug))
      )
        continue;
    }
    linkObservedReviewCommand(deps.db, gameId, repoName, daemon.slug, command);
    if (round && command.ticket === round.ticket)
      restoreFinishedLinks(
        deps,
        gameId,
        repoName,
        daemon.slug,
        command.ticket,
        command.decision_id,
        round.id,
        round.media,
      );
    if (command.review_round_id && isTaskRetired(deps.db, gameId, 'round', command.review_round_id)) continue;
    const parsed = TaskItem.safeParse({
      identity: {
        source: 'game',
        daemon: daemon.slug,
        repo: repoName,
        ticket: command.ticket,
        command_id: command.decision_id,
        game_id: gameId,
        ...(command.job_id
          ? {
              action: {
                job_id: command.job_id,
                ...(command.command_id !== command.decision_id ? { local_alias: command.command_id } : {}),
              },
            }
          : {}),
      },
      command,
      game_title: command.game_title,
      ...(command.text_only && session ? { question_session: session } : {}),
    });
    if (parsed.success) result.push(parsed.data);
  }
  return result;
}

/** What an agent from outside raised (#4697), or asked where the app owns questions (#4919): OGM keeps it itself, so
 * no daemon has to confirm it. */
function raisedTask(
  deps: AppDeps,
  command: CreatorPage['commands'][number],
  sessions: CreatorPage['question_sessions'],
): TaskItem | undefined {
  const { game_id: gameId, ticket, decision_id: id, game_title: title } = command;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  const place = game && ticketRepo(deps, game);
  if (!place) return undefined;
  const repo = `${place.owner}/${place.name}`.toLowerCase();
  const identity = { source: 'game', daemon: 'outside', repo, ticket, command_id: id, game_id: gameId };
  // A product question that waits for a voice talk opens that game's talk, as Aiur's do (#4919).
  const session = waitsForVoice(deps, command) ? sessions?.find((item) => item.game_id === gameId) : undefined;
  return TaskItem.safeParse({ identity, command, game_title: title, ...(session ? { question_session: session } : {}) })
    .data;
}

export async function listTasks(deps: AppDeps, user: UserPrincipal, origin?: string): Promise<TasksPage> {
  const page = await listCreatorCommands(deps, user, true, false, origin, true);
  let incomplete = page.unavailable === true;
  const byGame = new Map<string, CreatorPage['commands']>();
  const tasks: TaskItem[] = [];
  for (const command of page.commands) {
    if (command.decision_id.startsWith('report:')) continue;
    // The app keeps an agent's question itself where no Aiur link answers its job (#4919): no daemon confirms it either.
    if (isAppDecision(command.decision_id) || findRaised(deps.db, command.game_id, command.decision_id)) {
      const raised = raisedTask(deps, command, page.question_sessions);
      if (raised) tasks.push(raised);
      continue;
    }
    const group = byGame.get(command.game_id) ?? [];
    group.push(command);
    byGame.set(command.game_id, group);
  }
  const results = await Promise.allSettled(
    [...byGame].map(([gameId, commands]) => gameTasks(deps, gameId, commands, page.question_sessions ?? [])),
  );
  for (const result of results) {
    if (result.status === 'fulfilled') tasks.push(...result.value);
    else incomplete = true;
  }
  const entries = coreEntries(deps);
  try {
    const core = await listCoreCommands(deps, entries, user, origin, true);
    incomplete ||= core.unavailable;
    for (const command of core.commands) {
      const repo = entries.find((entry) => entry.id === command.daemon)?.repo;
      const parsed = TaskItem.safeParse({
        identity: {
          source: 'core',
          daemon: command.daemon,
          repo: repo ? `${repo.owner}/${repo.name}`.toLowerCase() : '',
          ticket: command.ticket,
          command_id: command.decision_id,
        },
        command,
      });
      if (parsed.success) tasks.push(parsed.data);
    }
  } catch {
    incomplete = true;
  }
  // The relay's review cards (#3441); `/me/tasks` is the instance owner's alone, like the core daemon's Commands.
  const cards = await listCardCommands(deps, origin);
  incomplete ||= cards.incomplete;
  for (const { repo, ...command } of cards.commands) {
    const parsed = TaskItem.safeParse({
      identity: { source: 'core', daemon: 'core', repo, ticket: command.ticket, command_id: command.decision_id },
      command,
    });
    if (parsed.success) tasks.push(parsed.data);
  }
  const seen = new Set<string>();
  return {
    tasks: tasks.filter(({ identity }) => {
      const key = JSON.stringify([
        identity.source,
        identity.daemon,
        identity.repo,
        identity.ticket,
        identity.command_id,
        identity.source === 'game' ? identity.game_id : null,
      ]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
    incomplete,
  };
}
