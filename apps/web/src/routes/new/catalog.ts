import { apiUrl } from '../../lib/api/origin';
import { useQuery } from '@tanstack/react-query';
import type { StyleShowcase } from '@ogm/contracts';
import { canonicalStyleFamily } from '@ogm/contracts/browser';
import { blobUrl } from '../../lib/blob-url';

export type CatalogPack = {
  id: string;
  name: string;
  thumbnailUrl: string | null;
  aiGenerated: boolean;
  compatibleWith?: string[];
  /** Cross-style use tags, e.g. `use:tabletop` (#1540). */
  tags?: string[];
  cameras?: string[];
  settings?: string[];
};

export type CatalogSet = {
  id: string;
  label: string;
  creationChoice?: boolean;
  pickerFamilies: string[];
  vendors: string[];
  traits: Record<string, string | undefined>;
  packs: CatalogPack[];
  showcase?: CatalogShowcase;
  showcasePack?: string;
};

export type CatalogShowcase = StyleShowcase;

export type CatalogFamily = {
  id: string;
  dimension?: '2d' | '3d';
  label: string;
  views: string[];
  creationChoice: boolean;
  thumbnail?: { url: string; aiGenerated: boolean };
  packs: CatalogPack[];
  sets: CatalogSet[];
};

export type StyleChoice = {
  id: string;
  label: string;
  familyId: string;
  views: string[];
  packs: CatalogPack[];
  /** The still shown for its look on the Look step. */
  lookImage?: string;
  showcase?: CatalogShowcase;
  showcasePack?: string;
  perspective?: string;
};

export type PickerFamily = Pick<CatalogFamily, 'id' | 'label' | 'thumbnail'> & {
  suggested: boolean;
  packCount: number;
};

export function initialVisualPath(familyId?: string): string[] {
  if (!familyId || familyId === 'pixel-art' || familyId === 'isometric-2d') return ['visual', 'pixel'];
  if (familyId.endsWith('-low-poly')) return ['visual', 'lowpoly'];
  if (familyId === 'photoreal') return ['visual', 'hd'];
  // Stylized 3D spans both existing low-poly and HD browser buckets.
  if (familyId === 'stylized-3d') return ['visual'];
  if (familyId === 'flat-cartoon' || familyId === 'sketch') return ['visual', 'flat2d'];
  return ['visual'];
}

/** Visual setup uses the selected set's branch, without the editor's animation, map or font catalogue. */
export const NEW_GAME_VISUAL_KINDS = ['sprite', 'sheet', 'texture', 'model', 'tile', 'effect', 'ui-kit'] as const;

export function newGameVisualRoot(look?: StyleChoice): string[] {
  if (!look) return ['visual'];
  // Every Stylized 3D set a new game can start from sits in the HD branch.
  if (look.familyId === 'stylized-3d' && look.id !== look.familyId) return ['visual', 'hd', look.id];
  const path = initialVisualPath(look.familyId);
  return path.length === 2 && look.id !== look.familyId ? [...path, look.id] : path;
}

export function useCatalog(enabled = true) {
  return useQuery({
    queryKey: ['catalog', 'style-families'],
    queryFn: fetchStyleFamilies,
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** The board always shows an asset still: the chosen look's, else the first look that has one. */
export function lookThumbnail(looks: readonly (StyleChoice | undefined)[]): string | null | undefined {
  return looks
    .map((look) => look?.packs.find((pack) => pack.thumbnailUrl)?.thumbnailUrl ?? look?.lookImage)
    .find(Boolean);
}

export function styleChoices(families: CatalogFamily[]): StyleChoice[] {
  return families.filter((family) => family.creationChoice).flatMap(lookChoices);
}

/** Adjust can browse every available set, including families not offered as an initial art choice. */
export function adjustStyleChoices(families: CatalogFamily[]): StyleChoice[] {
  const all = families.flatMap((family) => choicesFor(family, family.sets));
  for (const family of families) {
    if (!family.sets.length) continue;
    const covered = new Set(family.sets.flatMap((set) => set.packs.map((pack) => pack.id)));
    const packs = family.packs.filter((pack) => !covered.has(pack.id));
    if (packs.length) all.push({ ...choiceForFamily(family), id: `family:${family.id}`, packs });
  }
  return [...new Map(all.map((choice) => [choice.id, choice])).values()];
}

export function pickerFamilies(families: CatalogFamily[], suggestedTags: readonly string[] = []): PickerFamily[] {
  const suggested = (id: string) => setsForFamily(families, id, suggestedTags).some(isSuggested(suggestedTags));
  return families
    .filter((family) => family.creationChoice && setsForFamily(families, family.id).length > 0)
    .map((family) => ({
      id: family.id,
      label: familyLabel(family),
      thumbnail: family.thumbnail,
      suggested: suggested(family.id),
      packCount: new Set([...family.packs, ...family.sets.flatMap((set) => set.packs)].map((pack) => pack.id)).size,
    }));
}

/** Resolve an old picker alias against today's set memberships before displaying the selected look. */
export function pickedLook(families: CatalogFamily[], selected?: string, preferred?: string) {
  if (!selected) return undefined;
  const alias =
    preferred && setsForFamily(families, preferred).some((set) => set.id === selected)
      ? families.find((family) => family.id === preferred)
      : undefined;
  const family =
    alias ??
    families.find(
      (candidate) =>
        candidate.creationChoice &&
        (candidate.id === canonicalStyleFamily(selected) || candidate.sets.some((set) => set.id === selected)),
    );
  return family && { id: family.id, label: familyLabel(family) };
}

function familyLabel(family: CatalogFamily): string {
  if (family.id === 'isometric-2d') return 'Isometric';
  if (family.id === 'photoreal') return 'Realistic 3D';
  return family.label;
}

export function setsForFamily(
  families: CatalogFamily[],
  familyId: string,
  suggestedTags: readonly string[] = [],
): StyleChoice[] {
  const family = families.find((candidate) => candidate.id === familyId && candidate.creationChoice);
  if (!family) return [];
  const direct = lookChoices(family);
  const aliased = families.flatMap((owner) =>
    owner.sets
      .filter((set) => set.creationChoice !== false && set.pickerFamilies.includes(familyId))
      .map((set) => choiceFor(owner, set)),
  );
  const choices = [...new Map([...direct, ...aliased].map((choice) => [choice.id, choice])).values()];
  return suggestFirst(choices, suggestedTags);
}

function lookChoices(family: CatalogFamily): StyleChoice[] {
  return choicesFor(
    family,
    family.sets.filter((set) => set.creationChoice !== false),
  );
}

function choicesFor(family: CatalogFamily, sets: CatalogSet[]): StyleChoice[] {
  return sets.length ? sets.map((set) => choiceFor(family, set)) : [choiceForFamily(family)];
}

const packSuggested = (tags: readonly string[]) => (pack: CatalogPack) =>
  pack.tags?.some((tag) => tags.includes(tag)) ?? false;

export const isSuggested = (tags: readonly string[]) => (choice: StyleChoice) => choice.packs.some(packSuggested(tags));

/** The picked genre's suggested packs first (#1540): tagged packs lead each set, and sets holding them lead. */
function suggestFirst(choices: StyleChoice[], tags: readonly string[]): StyleChoice[] {
  if (tags.length === 0) return choices;
  const rank =
    <T>(test: (item: T) => boolean) =>
    (a: T, b: T) =>
      Number(test(b)) - Number(test(a));
  return choices
    .map((choice) => ({ ...choice, packs: [...choice.packs].sort(rank(packSuggested(tags))) }))
    .sort(rank(isSuggested(tags)));
}

function choiceForFamily(family: CatalogFamily): StyleChoice {
  return {
    id: family.id,
    label: family.label,
    familyId: family.id,
    views: family.views,
    packs: family.packs,
    ...(family.thumbnail ? { lookImage: family.thumbnail.url } : {}),
    ...(family.dimension === '3d' ? { perspective: '3d' } : {}),
  };
}

function choiceFor(family: CatalogFamily, set: CatalogSet): StyleChoice {
  return {
    id: set.id,
    label: set.label,
    familyId: family.id,
    views: family.views,
    packs: set.packs,
    ...(family.thumbnail ? { lookImage: family.thumbnail.url } : {}),
    ...(set.showcase
      ? { showcase: set.showcase, ...(set.showcasePack ? { showcasePack: set.showcasePack } : {}) }
      : {}),
    ...(set.traits.perspective ? { perspective: set.traits.perspective } : {}),
  };
}

async function fetchStyleFamilies(): Promise<CatalogFamily[]> {
  const response = await fetch(apiUrl('/api/catalog/style-families'), { credentials: 'include' });
  if (!response.ok) throw new Error(`catalog ${response.status}`);
  type ApiPack = Omit<CatalogPack, 'thumbnailUrl'> & { thumbnailId: string | null };
  type ApiFamily = Omit<CatalogFamily, 'packs' | 'sets'> & {
    packs: ApiPack[];
    sets: (Omit<CatalogSet, 'packs'> & { packs: ApiPack[] })[];
  };
  const toPack = ({ thumbnailId, ...pack }: ApiPack): CatalogPack => ({
    ...pack,
    thumbnailUrl: thumbnailBlobUrl(thumbnailId),
  });
  return ((await response.json()) as ApiFamily[]).map((family) => ({
    ...family,
    packs: family.packs.map(toPack),
    sets: family.sets.map((set) => ({ ...set, packs: set.packs.map(toPack) })),
  }));
}

export function thumbnailBlobUrl(id: string | null): string | null {
  return blobUrl(id) ?? null;
}
