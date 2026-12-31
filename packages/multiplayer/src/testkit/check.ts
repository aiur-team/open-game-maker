import type { MultiplayerManifest } from '../manifest.js';
import type { Seat } from '../seats.js';
import type { Session } from '../session.js';
import type { JoinOptions, Lab, LabPlayer } from './lab.js';

/** One thing that has to be true. Give it to any test runner: `for (const { name, run } of checks) it(name, run)`. */
export interface Check {
  readonly name: string;
  /** Throws when it is not. */
  run(): Promise<void>;
}

export function must(good: boolean, problem: string): asserts good {
  if (!good) throw new Error(problem);
}

export function same(actual: unknown, expected: unknown, what: string): void {
  const [left, right] = [JSON.stringify(actual), JSON.stringify(expected)];
  must(left === right, `${what}: got ${left}, expected ${right}`);
}

/** Long enough for a message to go there and back on every line the checks use. */
export const SETTLE_MS = 1_000;

export async function seated(lab: Lab, name: string, options?: JoinOptions): Promise<LabPlayer> {
  const answer = await lab.join(name, options);
  must(answer.ok, `${name} did not get into the room`);
  return answer.player;
}

export async function fill(lab: Lab, count: number): Promise<LabPlayer[]> {
  const players: LabPlayer[] = [];
  for (let index = 0; index < count; index += 1) players.push(await seated(lab, `player-${index}`));
  return players;
}

export async function startMatch(lab: Lab, players: readonly LabPlayer[]): Promise<void> {
  for (const { session } of players) session.setReady(true);
  await lab.run(SETTLE_MS);
  players[0]!.session.requestStart();
  await lab.run(SETTLE_MS);
  for (const { name, session } of players) must(session.match !== null, `${name} did not hear of the start`);
}

export function statusOf(session: Session, seat: Seat | null): string | undefined {
  return seat === null ? undefined : session.seats[seat]?.status;
}

export function withManifest(
  manifest: MultiplayerManifest,
  change: Partial<Omit<MultiplayerManifest, 'version'>>,
): MultiplayerManifest {
  return { ...manifest, ...change };
}
