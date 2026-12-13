import { useCallback, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

export function useMapNavigation(gameId: string) {
  const [params, setParams] = useSearchParams();
  const requestedScene = params.get('scene');
  const [closedScene, setClosedScene] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [revision, setRevision] = useState(0);
  const navigation = useRef({ params, setParams });
  navigation.current = { params, setParams };

  const close = useCallback(() => {
    setChoosing(false);
    // Keep the selected scene available when Map opens again.
    const scene = navigation.current.params.get('scene');
    setClosedScene(scene === null ? null : `${gameId}/${scene}`);
  }, [gameId]);

  const toggleScenes = useCallback(() => setChoosing((value) => !value), []);
  const sceneOpened = useCallback(() => {
    setChoosing(false);
    setClosedScene(null);
  }, []);
  const saved = useCallback((id: string, openScene: boolean) => {
    setRevision((value) => value + 1);
    const { params, setParams } = navigation.current;
    if (!openScene || id === params.get('scene')) return;
    const next = new URLSearchParams(params);
    next.set('scene', id);
    next.delete('rev');
    setParams(next, { replace: true });
  }, []);

  return {
    scene: closedScene === `${gameId}/${requestedScene}` ? null : requestedScene,
    open,
    setOpen,
    choosing,
    setChoosing,
    revision,
    close,
    toggleScenes,
    sceneOpened,
    saved,
  };
}
