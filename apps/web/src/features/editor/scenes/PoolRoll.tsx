import { useEffect, useRef, useState } from 'react';

import type { PoolRoll } from '@ogm/contracts/browser';

import { GlassBoardButton, GlassEditorPlan, planColour } from '../../../components/glass';
import { pushToast } from '../../../lib/notify/slice';
import type { FrameControls } from '../frame-controls';
import { EditorIcon } from '../shell';
import { sceneName, type ListedScene } from './scene-api';

/**
 * One draw from the game's pool, to see where its scenes turn up: a button for it, the picture, and the colour each
 * scene has on it. A build that can't draw, and an empty pool, have no button. A picture of another pool goes away.
 */
export function usePoolRoll(
  frame: FrameControls | undefined,
  inPool: readonly ListedScene[],
  onOpen: (scene: string) => void,
) {
  const [rolled, setRolled] = useState<{ roll: PoolRoll; pool: string }>();
  const last = useRef(0);
  const pool = JSON.stringify(inPool.map(({ id, rev, fields }) => [id, rev, fields]));
  const now = useRef(pool);
  useEffect(() => {
    now.current = pool;
  }, [pool]);

  const ask = async () => {
    const turn = ++last.current;
    const asked = pool;
    const roll = await frame?.rollPool?.(Math.floor(Math.random() * 0x7fffffff))?.catch(() => undefined);
    /* An older answer, or one about another pool, is no news. */
    if (turn !== last.current || asked !== now.current) return;
    setRolled(roll && { roll, pool: asked });
    if (!roll) pushToast('The game could not draw from the pool');
  };

  const roll = rolled?.pool === pool ? rolled.roll : undefined;
  /* The pool is what the list shows: a scene the game still has from before is not in it. */
  const parts = (roll?.scenes ?? []).flatMap(({ id, cells }) => {
    const scene = inPool.find((one) => one.id === id);
    return scene ? [{ id, name: sceneName(scene), cells }] : [];
  });
  return {
    colours: new Map(parts.map(({ id }, index) => [id, planColour(index)])),
    button:
      inPool.length > 0 && frame?.supports?.('pool') ? (
        <GlassBoardButton className="gb round" aria-label="Roll" onClick={() => void ask()}>
          <EditorIcon name="dice" size={18} />
        </GlassBoardButton>
      ) : null,
    picture: roll ? (
      <GlassEditorPlan label={roll.label} rows={roll.rows} parts={parts} gaps={roll.gaps} onPick={onOpen} />
    ) : null,
  };
}
