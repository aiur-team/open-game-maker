import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

import type { GlassEditorStripItem } from '../../../components/glass';
import { loadScenes, scenarioCards, sceneChipLabel, type SceneCard } from './scene-source';

export function useEditorSceneStripItems(
  gameId: string,
  build?: string,
  scenarios?: readonly string[],
  enabled = true,
): GlassEditorStripItem[] {
  const [searchParams, setSearchParams] = useSearchParams();
  const source = searchParams.get('scenes');
  const sceneId = searchParams.get('scene');
  const scenario = searchParams.get('scenario');
  const [loaded, setLoaded] = useState<{ gameId: string; source: string | null; cards: SceneCard[] }>();
  const [declared, setDeclared] = useState<{ gameId: string; build?: string; names: readonly string[] }>();

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void loadScenes(gameId, source).then((cards) => {
      if (current) setLoaded({ gameId, source, cards });
    });
    return () => {
      current = false;
    };
  }, [enabled, gameId, source]);

  // Picking a scenario remounts the game. Keep its choices available until that build runs again.
  useEffect(() => {
    if (scenarios?.length) setDeclared({ gameId, build, names: scenarios });
  }, [gameId, build, scenarios]);

  if (!enabled) return [];
  const documents = loaded?.gameId === gameId && loaded.source === source ? loaded.cards : [];
  const names = declared?.gameId === gameId && declared.build === build ? declared.names : [];
  const scenes = [...documents, ...scenarioCards(names, documents)];

  function openScene(card: SceneCard) {
    const next = new URLSearchParams(searchParams);
    next.set('scene', card.id);
    if (card.scenario === undefined) next.delete('scenario');
    else next.set('scenario', card.scenario);
    setSearchParams(next, { replace: true });
  }

  return scenes.map((scene) => ({
    id: `scene:${scene.id}`,
    label: sceneChipLabel(scene),
    fallback: scene.title,
    pressed: sceneId !== null ? scene.id === sceneId : scenario !== null && scene.scenario === scenario,
    onSelect: () => openScene(scene),
  }));
}
