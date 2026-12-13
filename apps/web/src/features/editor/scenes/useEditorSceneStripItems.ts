import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import type { GlassEditorStripItem } from '../../../components/glass';
import {
  loadScenes,
  scenarioCards,
  sceneChipLabel,
  sceneSearchParams,
  sceneSelection,
  type SceneCard,
} from './scene-source';

export function useEditorSceneStripItems(
  gameId: string,
  build?: string,
  scenarios?: readonly string[],
  enabled = true,
  {
    revision,
    preserveRun = false,
    beforeOpen,
    onOpen,
  }: {
    revision?: number;
    preserveRun?: boolean;
    beforeOpen?(): Promise<boolean>;
    onOpen?(): void;
  } = {},
): GlassEditorStripItem[] {
  const [searchParams, setSearchParams] = useSearchParams();
  const source = searchParams.get('scenes');
  const sceneId = searchParams.get('scene');
  const scenario = searchParams.get('scenario');
  const [loaded, setLoaded] = useState<{ gameId: string; source: string | null; cards: SceneCard[] }>();
  const [declared, setDeclared] = useState<{ gameId: string; build?: string; names: readonly string[] }>();
  const latest = useRef({ gameId, enabled, searchParams });
  latest.current = { gameId, enabled, searchParams };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void loadScenes(gameId, source).then((cards) => {
      if (current) setLoaded({ gameId, source, cards });
    });
    return () => {
      current = false;
    };
  }, [enabled, gameId, source, revision]);

  // Picking a scenario remounts the game. Keep its choices available until that build runs again.
  useEffect(() => {
    if (scenarios?.length) setDeclared({ gameId, build, names: scenarios });
  }, [gameId, build, scenarios]);

  if (!enabled) return [];
  const documents = loaded?.gameId === gameId && loaded.source === source ? loaded.cards : [];
  const names = declared?.gameId === gameId && declared.build === build ? declared.names : [];
  const scenes = [...documents, ...scenarioCards(names, documents)];

  const selected = sceneSelection(documents, scenes, sceneId, scenario);

  async function openScene(card: SceneCard) {
    const next = sceneSearchParams(searchParams, card, preserveRun);
    if (next.toString() !== searchParams.toString()) {
      if (beforeOpen) {
        if (!(await beforeOpen())) return;
        const current = latest.current;
        if (!mounted.current || !current.enabled || current.gameId !== gameId || current.searchParams !== searchParams)
          return;
      }
      setSearchParams(next, { replace: true });
    }
    onOpen?.();
  }

  return scenes.map((scene) => ({
    id: `${scene.runtimeOnly ? 'scenario' : 'scene'}:${scene.id}`,
    label: sceneChipLabel(scene),
    fallback: scene.title,
    thumbnail: scene.thumbnail,
    pressed: scene === selected,
    onSelect: () => void openScene(scene),
  }));
}
