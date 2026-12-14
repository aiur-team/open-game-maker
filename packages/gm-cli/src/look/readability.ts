export type ReadabilityScores = {
  value: number;
  silhouette: number;
  palette: number;
  differences: string[];
};

export function parseReadabilityAnswer(answer: string): ReadabilityScores {
  const json = answer.match(/\{[\s\S]*\}/u)?.[0];
  if (!json) throw new Error('readability broker returned no JSON object');
  let value: unknown;
  try {
    value = JSON.parse(json) as unknown;
  } catch {
    throw new Error('readability broker returned invalid JSON');
  }
  if (!value || typeof value !== 'object') throw new Error('readability broker returned invalid scores');
  const record = value as Record<string, unknown>;
  const scores = [record.value, record.silhouette, record.palette];
  if (
    scores.some((score) => typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 10) ||
    !Array.isArray(record.differences) ||
    record.differences.some((difference) => typeof difference !== 'string')
  )
    throw new Error('readability broker returned invalid scores or differences');
  return {
    value: record.value as number,
    silhouette: record.silhouette as number,
    palette: record.palette as number,
    differences: record.differences as string[],
  };
}

export function readabilityPass(scores: ReadabilityScores): boolean {
  return scores.value >= 7 && scores.silhouette >= 7 && scores.palette >= 7;
}
