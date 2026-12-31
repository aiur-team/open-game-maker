import { useEffect, useRef, useState } from 'react';

import { GlassButton } from '../../../components/glass';
import { pushToast } from '../../../lib/notify/slice';
import { useEditorShell } from '../shell';
import { sceneName, type ListedScene } from './scene-api';
import { useSceneTry } from './scene-try';

/**
 * Plays a floor that is sure to hold the open scene, as it is drawn and set now (V2SceneTry.dc.html). Edit goes back to
 * the scene. Only a build that says it can do this (`tryScene`) has the button.
 */
export function TryScene({ scene, tone }: { scene: ListedScene; tone: 'info' | 'ghost' }) {
  const shell = useEditorShell();
  const sceneTry = useSceneTry(shell, scene.id);
  const [starting, setStarting] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  if (!sceneTry) return null;

  async function start({ start }: NonNullable<typeof sceneTry>) {
    setStarting(true);
    const refused = await start();
    if (!mounted.current) return;
    setStarting(false);
    if (refused === undefined) return shell.play();
    pushToast(`${sceneName(scene)}: ${refused}`);
  }

  return (
    <GlassButton
      material="canvas"
      tone={tone}
      size="sm"
      disabled={shell.editor.bar.disabled || starting || !sceneTry.doc}
      onClick={() => void start(sceneTry)}
    >
      Try it
    </GlassButton>
  );
}
