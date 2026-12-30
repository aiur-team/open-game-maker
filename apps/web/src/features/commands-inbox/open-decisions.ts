import { inbox, type CasePage } from '@aiur/attention-inbox/inbox';
import type { CreatorCommand, CreatorCommandsPage } from '@ogm/contracts';

/** Aiur's list of what waits for a person, in place of today's order (#4809). Off unless the build sets it to 1. */
export function aiurOpenDecisionsEnabled(): boolean {
  return import.meta.env.VITE_AIUR_OPEN_DECISIONS === '1';
}

type Page = Pick<CreatorCommandsPage, 'commands'> & { unavailable?: boolean };
type Inbox = Exclude<ReturnType<typeof inbox>, 'denied'>;

/**
 * Which decision this is inside its game. `review_number` and `command_id` are only names for it. The answer names no
 * daemon and no repository; the game stands for both, and is the package's project.
 */
const objectOf = ({ ticket, decision_id }: CreatorCommand) => JSON.stringify([ticket, decision_id]);

/** One game's decisions for the package. */
export function gameCases(gameId: string, { commands, unavailable }: Page): CasePage {
  return {
    // The answer says that some game could not be read, not which: then none counts as complete.
    complete: unavailable !== true,
    items: commands
      .filter((command) => command.game_id === gameId)
      .map((command) => {
        const createdMs = Date.parse(command.opened_at);
        return {
          project: gameId,
          source: 'requests',
          object: objectOf(command),
          revision: command.version,
          open: true,
          createdMs: Number.isFinite(createdMs) ? createdMs : null,
        };
      }),
  };
}

/**
 * The open decisions as the package lists them, oldest first, each once and at its newest version, with the gaps it
 * found. Undefined when it fails or leaves a decision out, so that today's list stays.
 */
export function openDecisions(
  page: Page,
  nowMs: number,
  list: typeof inbox = inbox,
): { commands: CreatorCommand[]; gaps: Inbox['gaps'] } | undefined {
  const { commands } = page;
  const rows: Inbox['rows'] = [];
  const gaps: Inbox['gaps'] = [];
  try {
    // One call for each game: two games may share a repository and so its ticket numbers.
    for (const gameId of new Set(commands.map((command) => command.game_id))) {
      const result = list(
        { projects: [gameId], sources: ['requests'], nowMs, limit: commands.length },
        { requests: () => gameCases(gameId, page) },
      );
      if (result === 'denied') return undefined;
      rows.push(...result.rows);
      gaps.push(...result.gaps);
    }
    const key = (project: string, object: string, revision: number) => JSON.stringify([project, object, revision]);
    const replaced = new Set(
      gaps.flatMap((gap) =>
        gap.kind === 'conflict' ? [key(gap.link.project, gap.link.object, gap.link.revision)] : [],
      ),
    );
    const listed = rows
      .sort((left, right) => (right.ageMs ?? -1) - (left.ageMs ?? -1))
      .map(({ link }) => key(link.project, link.object, link.revision))
      .filter((row) => !replaced.has(row));
    const found = new Map(
      commands.map((command) => [key(command.game_id, objectOf(command), command.version), command]),
    );
    const shown = listed.flatMap((row) => found.get(row) ?? []);
    const decision = (command: CreatorCommand) => JSON.stringify([command.game_id, objectOf(command)]);
    const kept = new Map(shown.map((command) => [decision(command), command.version]));
    const complete = commands.every((command) => {
      const version = kept.get(decision(command));
      return version !== undefined && version >= command.version;
    });
    return complete ? { commands: shown, gaps } : undefined;
  } catch {
    return undefined;
  }
}

/** The decisions the menu, the cards and the agent's chat show. */
export function shownDecisions(page: Page, nowMs = Date.now()): CreatorCommand[] {
  return (aiurOpenDecisionsEnabled() && openDecisions(page, nowMs)?.commands) || page.commands;
}
