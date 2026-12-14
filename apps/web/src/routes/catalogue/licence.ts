import type { LicenceKind } from '../../components/glass';

export function assetLicence(asset: {
  license: string;
  rights: { uses: string[]; attribution?: string | null };
}): LicenceKind {
  if (!asset.rights.uses.includes('in-game'))
    return asset.rights.uses.some((use) => use === 'style-reference' || use === 'vision-input')
      ? 'Reference'
      : 'Restricted';
  if (!asset.rights.uses.includes('style-reference') && !asset.rights.uses.includes('vision-input')) return 'NoAI';
  if (asset.license.toUpperCase().startsWith('CC0')) return 'CC0';
  if (asset.rights.attribution) return 'Credit';
  return 'In-game';
}
