import type { ScopeChoices } from '@ogm/contracts';

/** Keep issue summaries useful without exposing private catalogue ids, names or notes. */
export function assetPreferenceLines(choices: ScopeChoices['assetPreferences']): string[] {
  if (!choices?.length) return [];
  const liked = choices.filter(({ review }) => review === 'want').length;
  const disliked = choices.filter(({ review }) => review === 'avoid').length;
  const noted = choices.filter(({ note }) => note !== undefined).length;
  return [
    `- Asset preferences: ${liked} liked, ${disliked} disliked, ${noted} with notes. Full choices are in the saved private creation context.`,
  ];
}
