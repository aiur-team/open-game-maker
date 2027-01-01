import { useRef } from 'react';

import '../../../components/glass/glass-editor-canvas.css';
import { framePoint, useFollowed, useThingBox, type PagePoint } from '../canvas-view';
import { useEditorShell } from '../shell';
import { useHand } from '../tools/hand';
import { usePress, type Press } from '../tools/press';
import { useGameRings } from '../tools/rings';
import { narrow, useWords } from '../words/narrowed';

/**
 * While the texts are open, a tap on a thing in the game shows its lines and a tap beside it shows all of them again
 * (issue 4465). Whoever taps nothing has the names over the list. With another list open, taps do what they always did.
 */
export default function WordsOnCanvas() {
  const { editor, playing, tool } = useEditorShell();
  const isOpen = useWords((words) => words.isOpen);
  return isOpen && !playing && tool === 'select' && editor.frame?.supports?.('pick') ? <Taps /> : null;
}

const NOBODY: readonly string[] = [];

function Taps() {
  const { frame, compareRoot } = useEditorShell().editor;
  const surface = useRef<HTMLDivElement>(null);
  const hand = useHand(surface);
  const thing = useWords(({ narrowed }) => (narrowed && 'thing' in narrowed ? narrowed.thing : undefined));
  useFollowed(frame, thing === undefined ? NOBODY : [thing]);
  const box = useThingBox(thing);
  const inGame = useGameRings(thing === undefined ? [] : [{ id: thing, thing: {} }]);
  const last = useRef(0);
  const ask = async (at: PagePoint) => {
    const spot = framePoint(compareRoot, at);
    if (!spot) return;
    last.current += 1;
    const tap = last.current;
    const targets = (await frame?.pickAt(spot.x, spot.y).catch(() => [])) ?? [];
    /* The answer to an earlier tap. */
    if (tap !== last.current) return;
    const found = targets.find(({ lines }) => lines?.length);
    narrow(found && { thing: found.id, name: found.name ?? found.prefab ?? found.id, ids: found.lines! });
  };
  const press = usePress((at): Press => ({ tap: () => void ask(at), drag: hand.press(at).drag }), hand);
  return (
    <div className="ogm-board cat ev-canvas">
      <div className="surface" ref={surface} data-tool="words" {...press} />
      {box && !inGame.has(thing!) ? (
        <div className="ent" style={box}>
          <div className="selring" />
        </div>
      ) : null}
    </div>
  );
}
