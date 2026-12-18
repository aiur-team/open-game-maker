import type { AssetCredit } from '@ogm/contracts/credits';

export function madeForGameCredit(gameId: string): AssetCredit {
  return {
    pack: `${gameId}:made`,
    title: 'Made for this game',
    licenseSource: 'created for this game',
    attribution: 'none required',
    source: { label: 'agent-generated' },
  };
}

export function derivedCredit(gameId: string, sources: readonly AssetCredit[]): AssetCredit {
  if (sources.length === 0) return madeForGameCredit(gameId);
  const unique = (values: string[]) => [...new Set(values)].sort();
  const attributions = unique(sources.map((item) => item.attribution).filter((item) => item !== 'none required'));
  return {
    pack: `${gameId}:derived:${unique(sources.map((item) => item.pack)).join('+')}`,
    title: 'Derived for this game',
    licenseSource: unique(sources.map((item) => item.licenseSource)).join('; '),
    attribution: attributions.length === 0 ? 'none required' : attributions.join('; '),
    source: { label: `derived from ${unique(sources.map((item) => item.pack)).join(', ')}` },
  };
}

/** The licence a derived output takes from its sources: their one licence, or `LicenseRef-derived` for a mix. */
export function derivedLicense(sourceLicenses: readonly string[]): string {
  const unique = [...new Set(sourceLicenses)];
  if (unique.length === 0) return 'LicenseRef-made-by-agent';
  return unique.length === 1 ? unique[0]! : 'LicenseRef-derived';
}
