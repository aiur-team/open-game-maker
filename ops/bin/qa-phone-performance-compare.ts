import type { collectPhoneReport, PartialPhonePerformanceMeasurements } from './qa-phone-performance-budget.ts';

type PhoneReport = Awaited<ReturnType<typeof collectPhoneReport>>;
type Version = 'players' | 'next';
type Round = Partial<Record<Version, PhoneReport>>;

/**
 * Slower counts from a quarter more, as two runs of one version differ by up to 17 %. The least difference keeps a small
 * number from failing by chance: half a second for a load, more than one picture at 60 a second for the frame time.
 */
const SLOWER = 1.25;
const METRICS = [
  { metric: 'coldMs', name: 'first load', least: 500 },
  { metric: 'warmMs', name: 'second load', least: 500 },
  { metric: 'frameP95Ms', name: 'frame time', least: 20 },
] as const;
const SURFACES = { shell: 'games list', blobs: 'Blobs' } as const;

/** What got clearly slower, by its name, with both numbers. */
export function slowerThanPlayers(
  next: PartialPhonePerformanceMeasurements,
  players: PartialPhonePerformanceMeasurements,
): Map<string, string> {
  const slower = new Map<string, string>();
  for (const surface of ['shell', 'blobs'] as const) {
    for (const { metric, name, least } of METRICS) {
      const now = next[surface]?.[metric] ?? NaN;
      const before = players[surface]?.[metric] ?? NaN;
      if (now > before * SLOWER && now - before >= least) {
        const key = `${SURFACES[surface]}, ${name}`;
        slower.set(
          key,
          `${key}: ${Math.round(now)} ms, ${Math.round(before)} ms in the version players have (+${Math.round((now / before - 1) * 100)} %)`,
        );
      }
    }
  }
  return slower;
}

/**
 * Measure the version players have and the next one on this machine, one after the other. Single runs differ, so a slower
 * number counts only when a second round, in the other order, shows it again.
 */
export async function comparePhoneVersions(measure: (version: Version) => Promise<PhoneReport>) {
  const rounds: Round[] = [];
  let failures: string[] = [];
  let seen: Set<string> | undefined;
  for (const order of [
    ['players', 'next'],
    ['next', 'players'],
  ] as const) {
    const round: Round = {};
    rounds.push(round);
    for (const version of order) {
      const report = (round[version] = await measure(version));
      // What the first round found stays in the report; without a second one it is no verdict.
      if (report.incomplete) return { rounds, failures, incomplete: true };
    }
    const slower = slowerThanPlayers(round.next!.measurements, round.players!.measurements);
    failures = [...slower].filter(([key]) => !seen || seen.has(key)).map(([, text]) => text);
    if (!failures.length) break;
    seen = new Set(slower.keys());
  }
  return { rounds, failures, incomplete: false };
}
