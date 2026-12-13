import { getEditorScenes } from '../api';

/**
 * Where the editor's scene strip gets its scenes: the game's scene documents (#1207: `scenes/<scene>.scene.json` heads
 * and their revision logs). A review link (`?mode=edit&scenes=fixture`) shows Dusk Helm's scenarios as sample scenes.
 */

/** One card in the strip, read from a scene head and its last revision. */
export type SceneCard = {
  /** The scene document id (`SceneDoc.scene`). */
  id: string;
  title: string;
  /** The creator saved this map under a name independently of the game's scenarios. */
  namedMap?: boolean;
  /** The head revision (`SceneHead.rev`); 0 for a scene nobody has saved yet. */
  rev: number;
  /** Who wrote the head revision (`SceneRevision.author`): a creator slug such as `kevin`, or `agent:<ticket>`. */
  author: string;
  /** The ticket whose agent started the scene (`SceneRevision.author` of rev 1). */
  ticket?: string;
  thumbnail?: string;
  /** An agent is changing this scene right now. */
  live?: boolean;
  /** Until the game loads scene documents, the game scenario that shows this scene. */
  scenario?: string;
  runtimeOnly?: boolean;
};

const FIXTURES: Record<string, readonly Omit<SceneCard, 'title'>[]> = {
  'dusk-helm': [
    { id: 'graveyard-landmark', rev: 7, author: 'kevin', scenario: 'graveyard-landmark' },
    { id: 'lush-fields', rev: 3, author: 'agent:1208', scenario: 'lush-fields' },
    { id: 'goblin-cave', rev: 5, author: 'agent:1208', live: true, scenario: 'goblin-cave' },
    { id: 'miniboss-arena', rev: 2, author: 'agent:1208', scenario: 'miniboss-arena' },
  ],
};

/** `source` is the page's `?scenes=` value. */
export async function loadScenes(gameId: string, source: string | null): Promise<SceneCard[]> {
  if (source === 'fixture') return (FIXTURES[gameId] ?? []).map((scene) => ({ ...scene, title: sceneTitle(scene.id) }));
  try {
    const { scenes } = await getEditorScenes(gameId);
    return scenes.map(({ id, name, rev, author, ticket }) => ({
      id,
      title: name ?? sceneTitle(id),
      ...(name !== undefined ? { namedMap: true } : {}),
      rev,
      author,
      ticket,
    }));
  } catch {
    /* A game with no checkout to read has no scenes to list. */
    return [];
  }
}

/**
 * The scenarios the running build declares (#1281) that no scene shows yet, as cards that start the game there. Agents
 * add a scenario for each slice they build.
 */
export function scenarioCards(scenarios: readonly string[], scenes: readonly SceneCard[]): SceneCard[] {
  const shown = new Set(scenes.flatMap(({ id, namedMap, scenario }) => (namedMap ? [scenario] : [id, scenario])));
  return scenarios
    .filter((name) => !shown.has(name))
    .map((name) => ({
      id: name,
      title: sceneTitle(name.replace('/', ' ')),
      rev: 0,
      author: 'agent:',
      scenario: name,
      runtimeOnly: true,
    }));
}

/** Who changed the scene, its revision and the ticket that started it. */
export function sceneChipLabel(card: SceneCard): string {
  const who = card.live
    ? 'an agent is changing it'
    : card.author.startsWith('agent:')
      ? 'changed by an agent'
      : 'changed by you';
  return [card.title, who, card.rev > 0 && `revision ${card.rev}`, card.ticket && `from ticket ${card.ticket}`]
    .filter(Boolean)
    .join(', ');
}

/**
 * The + action needs a blank-scene adapter for the running game. Save map can already copy an open scene under a
 * different name using the open scene's adapter and assets.
 */
export function canCreateScene(): boolean {
  return false;
}

/** A new, empty scene owned by the creator. */
export function newScene(existing: readonly SceneCard[]): SceneCard {
  const ids = new Set(existing.map((scene) => scene.id));
  let n = existing.length + 1;
  while (ids.has(`scene-${n}`)) n += 1;
  return { id: `scene-${n}`, title: `Scene ${n}`, rev: 0, author: 'kevin' };
}

export function isAgent(author: string): boolean {
  return author.startsWith('agent:');
}

export function sceneSelection(
  documents: readonly SceneCard[],
  scenes: readonly SceneCard[],
  scene: string | null,
  scenario: string | null,
): SceneCard | undefined {
  return (
    documents.find((card) => card.id === scene) ??
    (scenario !== null && (scene === null || scene === scenario)
      ? scenes.find((card) => card.scenario === scenario)
      : undefined)
  );
}

export function sceneSearchParams(params: URLSearchParams, card: SceneCard, preserveRun: boolean): URLSearchParams {
  const next = new URLSearchParams(params);
  if (card.runtimeOnly) next.delete('scene');
  else next.set('scene', card.id);
  next.delete('rev');
  if (card.scenario !== undefined) next.set('scenario', card.scenario);
  else if (!card.namedMap && !preserveRun) next.delete('scenario');
  return next;
}

/** Scene ids are readable slugs (`goblin-cave`); the card shows them as words. */
export function sceneTitle(id: string): string {
  const words = id.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The editor opened on one scene (#1212): what a review card and `gm scene push` link to. */
export function sceneEditorPath(gameId: string, scene: string, rev?: number): string {
  const query = new URLSearchParams({ mode: 'edit', scene });
  if (rev !== undefined) query.set('rev', String(rev));
  return `/g/${encodeURIComponent(gameId)}?${query}`;
}
