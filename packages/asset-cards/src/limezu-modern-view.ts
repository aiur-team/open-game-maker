import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync(new URL('../data/limezu-modern-views.v1.json', import.meta.url), 'utf8')) as {
  packs: string[];
  ambiguousPattern: string;
};
const packs = new Set(data.packs);
const ambiguous = new RegExp(data.ambiguousPattern, 'i');

/** UI, portrait and reference sources do not establish a top-down view. */
export function limezuModernView(pack: string, collectionView?: string, path?: string): string | undefined {
  if (!packs.has(pack)) return collectionView;
  if (!path || ambiguous.test(path)) return collectionView && collectionView !== 'topdown' ? collectionView : 'none';
  return collectionView ?? 'topdown';
}
