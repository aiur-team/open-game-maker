import type { CommandReviewEntry, CreatorCommand, GameCommand } from '@ogm/contracts';
// `daemon: 'pc'` marks a Command held by the PC's core daemon rather than the NUC's.
export type CoreReviewCommand = GameCommand & { source: 'core'; daemon?: 'pc' };
/** `taskRound` is the round this request belongs to; `review_number` only counts the requests of its game. */
export type ReviewCommand = (CreatorCommand | CoreReviewCommand) & { taskRound?: number };
type PlayedCommand = Pick<GameCommand, 'options'> & { source?: 'core'; game_id?: string };
/** The game that a choice plays: a game's own request plays that game, a core request the one its choice names (#5035). */
export function slicePlayedIn(command: PlayedCommand, { playable }: GameCommand['options'][number]) {
  return playable && (command.source === 'core' ? playable.game : command.game_id);
}
export function hasReviewMedia(command: PlayedCommand & Pick<GameCommand, 'text_only'>): boolean {
  const shows = ({ media, audio, audioClips }: GameCommand['options'][number]) =>
    Boolean(media || audio || audioClips?.length);
  /* A choice that can't be played stays usable (#5035), unless there is nothing at all to judge. */
  const judged = command.options.some((option) => shows(option) || slicePlayedIn(command, option) !== undefined);
  return Boolean(
    command.text_only || (judged && command.options.every((option) => shows(option) || option.playable !== undefined)),
  );
}
/** These options are the transport verdicts for the linked round, not its candidate media. */
export function isRoundVerdictCommand(command: Pick<GameCommand, 'options' | 'review_round_id'>): boolean {
  const ids = command.options.map(({ id }) => id);
  return (
    Boolean(command.review_round_id) &&
    ids.includes('approved') &&
    ids.includes('needs_work') &&
    ids.every((id) => ['approved', 'needs_work', 'kill'].includes(id))
  );
}

/** The administrator's review games they may only look at: none, unless their account lost its maker rights. */
export function readOnlyGameIds(
  games: readonly { id: string }[],
  capability: 'creator' | 'player' | undefined,
): string[] {
  return capability === 'player' ? games.map((game) => game.id) : [];
}
export function withoutGameCommands<T extends { decision_id: string }>(
  core: readonly T[],
  games: readonly { decision_id: string }[],
): T[] {
  const ids = new Set(games.map((command) => command.decision_id));
  return core.filter((command) => !ids.has(command.decision_id));
}
export function commandSource(command: ReviewCommand): string {
  if (!('source' in command)) return command.game_id;
  return command.daemon === 'pc' ? 'core:pc' : 'core';
}
export function liveCommandForLedger(commands: readonly ReviewCommand[], gameId: string, review: CommandReviewEntry) {
  return commands.find(
    (item) =>
      commandSource(item) === gameId &&
      item.ticket === review.ticket &&
      item.job_id === review.job_id &&
      item.command_id === review.command_id &&
      item.decision_id === review.decision_id,
  );
}
function daemonQuery(command: ReviewCommand): string {
  return 'source' in command && command.daemon === 'pc' ? '?daemon=pc' : '';
}
export function commandPath(command: ReviewCommand, suffix = ''): string {
  return 'source' in command
    ? `/core/commands${suffix}${daemonQuery(command)}`
    : `/games/${encodeURIComponent(command.game_id)}/commands${suffix}`;
}
export function ticketStatePath(command: CoreReviewCommand & { ticket: string }): string {
  return `/core/tickets/${encodeURIComponent(command.ticket)}/state${daemonQuery(command)}`;
}
export function commandTitle(command: ReviewCommand): string {
  return 'source' in command ? 'Core' : command.game_title;
}

export type ReviewTarget =
  { gameId: string; ticket: string; title: string } | { source: 'core'; ticket: string; title: string };
export function targetSource(target: ReviewTarget): string {
  return 'source' in target ? 'core' : target.gameId;
}
export function targetPath(target: ReviewTarget): string {
  return 'source' in target
    ? `/core/tickets/${encodeURIComponent(target.ticket)}/missing-review`
    : `/games/${encodeURIComponent(target.gameId)}/tickets/${encodeURIComponent(target.ticket)}/missing-review`;
}
