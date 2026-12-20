import type { PlaytestRun } from '@ogm/gm-verify';

/** The text report of one `gm qa playtest` run: its verdict, then indented detail lines. */
export function playtestRunLines(run: PlaytestRun): string[] {
  const lines = [
    `${run.mode} at ${run.viewport} (${run.bot} bot, seed ${run.seed}): ${run.failures.length ? 'fail' : 'pass'}`,
  ];
  if (run.baselineComparison) {
    lines.push(`  baseline comparison: ${run.baselineComparison.verdict}`);
    for (const line of run.baselineComparison.differences) lines.push(`    ${line}`);
  }
  if (run.played)
    lines.push(
      `  played: ${Object.entries(run.played)
        .map(([name, count]) => `${name} x${count}`)
        .join(', ')}`,
    );
  for (const line of run.failures) lines.push(`  ${line}`);
  for (const line of run.unchecked) lines.push(`  unchecked: ${line}`);
  if (run.feel)
    lines.push(
      `  feel: hit-stop ${run.feel.hitStops.join(', ') || 'none'} ticks; input latency median ${run.feel.medianInputLatencyMs ?? '?'} ms, max ${run.feel.maxInputLatencyMs ?? '?'} ms`,
    );
  if (run.pacing && run.pacing.deathsPerAttempt !== null)
    lines.push(`  pacing: ${run.pacing.deathsPerAttempt} deaths per attempt`);
  if (run.pacing && run.pacing.meanRewardGap !== null)
    lines.push(`  pacing: ${run.pacing.meanRewardGap} s between rewards (longest ${run.pacing.longestRewardGap} s)`);
  return lines;
}
