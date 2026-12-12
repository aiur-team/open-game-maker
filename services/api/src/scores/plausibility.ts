type ScoreLimits = {
  order: 'asc' | 'desc';
  unit: string;
  max?: number;
  minRunMs?: number;
};

type ScorePlausibilityInput = {
  value: number;
  run?: { durationMs?: number };
};

export function scorePlausibility(
  { value, run }: ScorePlausibilityInput,
  board?: ScoreLimits,
  previousBest?: number,
): ('implausible_value' | 'too_fast')[] {
  const flags: ('implausible_value' | 'too_fast')[] = [];
  if (
    value < 0 ||
    (board?.max !== undefined && value > board.max) ||
    (board?.order === 'desc' && previousBest !== undefined && previousBest >= 100 && value > 10 * previousBest)
  ) {
    flags.push('implausible_value');
  }
  if (
    board?.minRunMs !== undefined &&
    ((run?.durationMs !== undefined && run.durationMs < board.minRunMs) ||
      (board.order === 'asc' && board.unit === 'ms' && value < board.minRunMs))
  ) {
    flags.push('too_fast');
  }
  return flags;
}
