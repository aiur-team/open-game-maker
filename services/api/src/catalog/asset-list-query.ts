import {
  CATALOG_KINDS,
  CATALOG_RIGHTS,
  type CatalogKind,
  type CatalogQuery,
  type CatalogRightsFilter,
} from '@ogm/asset-cards';
import { PACK_USE_TAGS, useSchema } from '@ogm/contracts';
import type { HonoRequest } from 'hono';

export function parseAssetListQuery(request: HonoRequest) {
  const kinds = request.queries('kind') ?? [];
  if (kinds.some((kind) => !CATALOG_KINDS.includes(kind as CatalogKind))) return { error: 'invalid_kind' } as const;
  const [packs, styles, types, genres] = (['pack', 'style', 'type', 'genre'] as const).map(
    (key) => request.queries(key) ?? [],
  );
  if ([kinds, packs, styles, types, genres].some((values) => values.length > 50))
    return { error: 'invalid_filter' } as const;
  if (genres.some((genre) => !/^[a-z0-9][a-z0-9-]{0,39}$/.test(genre))) return { error: 'invalid_genre' } as const;
  const limitText = request.query('limit') ?? '10';
  const limit = Number(limitText);
  if (!/^\d+$/.test(limitText) || !Number.isInteger(limit) || limit < 1 || limit > 100)
    return { error: 'invalid_limit' } as const;
  const view = request.query('view');
  if (view !== undefined && view !== 'tile') return { error: 'invalid_view' } as const;
  const use = request.query('use');
  if (use !== undefined && use !== 'all' && !useSchema.safeParse(use).success) return { error: 'invalid_use' } as const;
  const tag = request.query('tag');
  if (tag !== undefined && !PACK_USE_TAGS.some(({ id }) => id === tag)) return { error: 'invalid_tag' } as const;
  const rights = request.query('rights');
  if (rights && !CATALOG_RIGHTS.includes(rights as CatalogRightsFilter)) return { error: 'invalid_rights' } as const;
  const words = request.query('q');
  if (words !== undefined && words.length > 200) return { error: 'invalid_query' } as const;
  const editorKind = request.query('editorKind');
  const editorRig = request.query('editorRig');
  const modelRig = request.query('modelRig');
  if (modelRig !== undefined && (!modelRig || modelRig.length > 200)) return { error: 'invalid_model_rig' } as const;
  if (editorKind !== undefined && !['animation', 'music', 'sfx'].includes(editorKind))
    return { error: 'invalid_editor_kind' } as const;
  if (editorRig !== undefined && (!editorKind || editorRig.length > 200))
    return { error: 'invalid_editor_rig' } as const;
  // The game that an agent searches for on another machine: its style family, compatibility sets and packs (#4694).
  const gameFamily = request.query('gameFamily');
  const [gameSets, gamePacks] = (['gameSet', 'gamePack'] as const).map((key) => request.queries(key) ?? []);
  if ([gameSets, gamePacks].some((values) => values.length > 100) || (gameFamily?.length ?? 0) > 100)
    return { error: 'invalid_filter' } as const;
  const query: CatalogQuery = {
    words,
    kinds: kinds.length ? (kinds as CatalogKind[]) : undefined,
    packs: packs.length ? packs : undefined,
    styles: styles.length ? styles : undefined,
    types: types.length ? types : undefined,
    genres: genres.length ? genres : undefined,
    license: request.query('license'),
    rightsFilter: rights as CatalogRightsFilter | undefined,
    use: use === 'all' ? undefined : (use ?? 'in-game'),
    tag,
    editorKind: editorKind as CatalogQuery['editorKind'],
    editorRig: editorRig || undefined,
    modelRig,
    gameFamily: gameFamily || undefined,
    gameSets: gameSets.length ? gameSets : undefined,
    gamePacks: gamePacks.length ? gamePacks : undefined,
  };
  return { query, limit, view, editorKind };
}
